import * as THREE from 'three';
import { Enemy } from './Enemy.js';
import { customizeEnemyProjectile } from './EnemyProjectileCustomization.js';
import { BossController } from './BossController.js';
import { CONFIG } from './config.js';
import { getEnemyProjectileType, DEFAULT_ENEMY_PROJECTILE_TYPE } from './EnemyProjectileTypes.js';
import { MICRO_DRONE_TYPE, canSpawnMicroDrone, updateMicroDrone, syncMicroDroneInstances, disposeMicroDroneInstances } from './MicroDroneProjectiles.js';
import { filterEncounterForMode, normalizeGameMode } from './gameModes.js';

export class EnemyManager {
  constructor(scene, stageConfig) {
    this.scene = scene;
    this.stageConfig = stageConfig;
    this.difficulty = 'hard';
    this.spawnMode = 'easy';
    this.engagementEnemies = [];
    this.routeEnemies = [];
    this.enemies = [];
    this.enemyProjectiles = [];
    this.spawnedEncounters = new Set();
    this.spawnedRouteGroups = new Set();
    this.activeRequireClear = false;
    this.encounterIndex = -1;
    this.currentSection = -1;
    this.completedEncounters = new Set();
    this.bossController = new BossController(this);

    // Reusable projectile geometry
    this._projGeo = new THREE.SphereGeometry(0.6, 8, 8);
    this._projMat = new THREE.MeshBasicMaterial({ color: 0xffff00 });
    this.spawnHistory = [];
  }

  hasActiveEnemies() {
    return this.activeRequireClear;
  }

  setStageConfig(stageConfig) {
    this.stageConfig = stageConfig;
  }

  _getHeliSpawnHeight() {
    const { min, max } = CONFIG.enemy.heli.spawnHeight;
    return THREE.MathUtils.randFloat(min, max);
  }

  getNextEncounterProgress(progress) {
    let nextProgress = this.stageConfig.finishProgress;
    for (let index = 0; index < this.stageConfig.engagements.length; index++) {
      const encounter = this.stageConfig.engagements[index];
      if (encounter.difficulties && !encounter.difficulties.includes(this.difficulty)) continue;
      if (this.completedEncounters.has(index) || encounter.t <= progress) continue;
      nextProgress = Math.min(nextProgress, encounter.t);
    }
    return nextProgress;
  }

  checkSpawns(progress, stage, playerPosition = stage.curve.getPointAt(Math.min(1, progress))) {
    const encounters = this.stageConfig.engagements;
    for (let i = 0; i < encounters.length; i++) {
      const enc = encounters[i];
      if (enc.difficulties && !enc.difficulties.includes(this.difficulty)) continue;
      const lead = 35 / this.stageConfig.totalLength;
      if (!this.spawnedEncounters.has(i) && progress >= enc.t - lead) {
        this.spawnedEncounters.add(i);
        if (this.bossController.isBossEncounter(enc)) this._prepareBossEncounter();
        this._spawnEncounter(enc, progress, stage, i, this.engagementEnemies, false, playerPosition);
        if (this.bossController.isBossEncounter(enc)) {
          this.bossController.enemy = this.engagementEnemies.find(enemy => enemy.encounterIndex === i) || null;
        }
      }
      if (progress >= enc.t) {
        this.currentSection = Math.max(this.currentSection, i);
        if (!this.completedEncounters.has(i) && this.encounterIndex !== i) {
          this.encounterIndex = i;
          this.activeRequireClear = true;
          this.encounterTimer = 0;
          // Arriving at a held fight retires incoming shots from route enemies
          // and earlier waves, including shots fired behind the camera.
          for (let shot = this.enemyProjectiles.length - 1; shot >= 0; shot--) {
            const projectile = this.enemyProjectiles[shot];
            if (projectile.ownerEncounter === i) continue;
            this.scene.remove(projectile.mesh);
            projectile.mesh.material.dispose();
            this.enemyProjectiles.splice(shot, 1);
          }
        }
      }
    }
    
    // Clear the block flag if all enemies are dead
    const activeBossMissing = this.bossController.isBossEncounter(encounters[this.encounterIndex]) &&
      !this.bossController.getEnemy();
    if (this.activeRequireClear && !activeBossMissing &&
        !this.engagementEnemies.some(e => e.alive && e.encounterIndex === this.encounterIndex)) {
      this.completedEncounters.add(this.encounterIndex);
      this.activeRequireClear = false;
    }

    const routeGroups = this.stageConfig.routeEnemies;
    for (let i = 0; i < routeGroups.length; i++) {
      const group = routeGroups[i];
      const lead = 35 / this.stageConfig.totalLength;
      if (this.spawnedRouteGroups.has(i) || progress < group.t - lead) continue;
      this.spawnedRouteGroups.add(i);
      this._spawnEncounter(group, progress, stage, i, this.routeEnemies, true, playerPosition);
    }
  }

  _prepareBossEncounter() {
    // Route enemies have finished their role by the final encounter. Removing
    // them keeps the boss fight from updating and rendering the entire route's
    // accumulated enemies and projectiles at once.
    for (const enemy of this.routeEnemies) {
      enemy.dispose();
      const index = this.enemies.indexOf(enemy);
      if (index >= 0) this.enemies.splice(index, 1);
    }
    this.routeEnemies = [];
    for (const projectile of this.enemyProjectiles) {
      this.scene.remove(projectile.mesh);
      projectile.mesh.material.dispose();
    }
    this.enemyProjectiles = [];
    syncMicroDroneInstances(this);
  }

  _spawnEncounter(encounter, progress, stage, encounterIndex, targetList = this.engagementEnemies, isRouteEnemy = false, playerPosition = null) {
    const filteredEncounter = filterEncounterForMode(encounter, this.spawnMode);
    if (!filteredEncounter) return;
    const composition = filteredEncounter.composition;
    const count = filteredEncounter.count;
    const spawnProgress = Math.min(1, isRouteEnemy ? progress : encounter.t);

    const playerPathPosition = stage.curve.getPointAt(Math.min(1, progress));
    const playerTangent = stage.curve.getTangentAt(Math.min(1, progress));
    const playerYaw = Math.atan2(playerTangent.x, playerTangent.z);

    const hoverPosition = stage.curve.getPointAt(spawnProgress);
    const arrivalPosition = (isRouteEnemy ? (playerPosition || playerPathPosition) : hoverPosition).clone();
    const constrainSpawn = position => {
      const offset = position.clone().sub(arrivalPosition);
      offset.y = THREE.MathUtils.clamp(offset.y, -CONFIG.enemy.maxSpawnDistance, CONFIG.enemy.maxSpawnDistance);
      const horizontalLimit = Math.sqrt(Math.max(0, CONFIG.enemy.maxSpawnDistance ** 2 - offset.y ** 2));
      const horizontal = new THREE.Vector2(offset.x, offset.z).clampLength(0, horizontalLimit);
      position.set(arrivalPosition.x + horizontal.x, arrivalPosition.y + offset.y, arrivalPosition.z + horizontal.y);
      return position;
    };
    const observerTangent = stage.curve.getTangentAt(spawnProgress);
    const observerYaw = Math.atan2(observerTangent.x, observerTangent.z);

    const cameraPosition = (isRouteEnemy ? (playerPosition || playerPathPosition) : hoverPosition).clone().add(
      new THREE.Vector3(0, 5, 12).applyAxisAngle(new THREE.Vector3(0, 1, 0), isRouteEnemy ? playerYaw : observerYaw)
    );

    const lookProgress = Math.min(1, spawnProgress + 0.04);
    const lookPoint = stage.curve.getPointAt(lookProgress);
    const viewDirection = lookPoint.clone().sub(cameraPosition).normalize();
    const viewRight = new THREE.Vector3(viewDirection.z, 0, -viewDirection.x).normalize();
    const sightOrigin = cameraPosition.clone();

    const laneOptions = isRouteEnemy && encounter.infantryPatrol
      ? [0, -3, 3, -6, 6, -10, 10, -14, 14]
      : isRouteEnemy ? [0, -5, 5, -9, 9] : [0, -4, 4, -8, 8, -12, 12];
    const forwardOptions = [24, 34, 46, 58, 70];

    for (let i = 0; i < count; i++) {
      const type = composition[i % composition.length];
      const bossA = type === 'bossA' || type === 'boss' || type === 'bossE' || type === 'bossF';
      const boss = bossA || type === 'bossB' || type === 'bossD';
      const heliSpawnHeight = type === 'heli' ? this._getHeliSpawnHeight() : null;
      let visiblePosition = null;

      // 1. Try standard view slots
      const attemptCount = type === 'ground' ? 25 : boss ? 10 : 40;
      for (let attempt = 0; !visiblePosition && attempt < attemptCount; attempt++) {
        const side = laneOptions[(i + attempt) % laneOptions.length];
        const forward = forwardOptions[Math.floor((i + attempt) / laneOptions.length) % forwardOptions.length];
        const candidate = cameraPosition.clone()
          .addScaledVector(viewDirection, forward)
          .addScaledVector(viewRight, type === 'ground' ? side : side * 0.5);

        if (type === 'heli') {
          candidate.y = (this.stageConfig.groundLevel || 0) + heliSpawnHeight;
        } else if (bossA) {
          candidate.y = type === 'bossF' ? (this.stageConfig.groundLevel || 0) + CONFIG.enemy.bossF.flightHeight : Math.max(candidate.y + 12, 26);
        } else {
          candidate.y = (this.stageConfig.groundLevel || 0) + (type === 'tank' ? 0.2 : 0);
        }

        // Avoid placing ground/tank enemies inside building geometry
        if (candidate.distanceTo(arrivalPosition) > CONFIG.enemy.maxSpawnDistance) continue;
        if (type !== 'heli' && !bossA && stage.isInsideBuilding && stage.isInsideBuilding(candidate.x, candidate.z, 1.2)) {
          continue;
        }

        const target = candidate.clone();
        target.y += (type === 'ground' ? 2.1 : type === 'tank' ? 1.5 : ['bossB', 'bossD'].includes(type) ? 3.2 : 0.5);
        const toTarget = target.clone().sub(sightOrigin);
        const centerDot = toTarget.normalize().dot(viewDirection);
        const centerThreshold = type === 'ground' ? 0.70 : 0.85;

        if (centerDot >= centerThreshold && stage.hasClearSpawnLine(sightOrigin, target)) {
          visiblePosition = candidate;
          break;
        }
      }

      // 2. Fallback search along forward road spline curve if corners block raycast
      if (!visiblePosition && (type === 'ground' || type === 'tank' || boss)) {
        for (let roadStep = 1; roadStep <= 10; roadStep++) {
          const sampleProg = Math.min(0.99, spawnProgress + roadStep * 0.015);
          const roadPt = stage.curve.getPointAt(sampleProg);
          const roadTan = stage.curve.getTangentAt(sampleProg);
          const roadNorm = new THREE.Vector3(-roadTan.z, 0, roadTan.x).normalize();
          for (const s of [0, -3, 3, -6, 6]) {
            const roadCand = roadPt.clone().addScaledVector(roadNorm, s);
            roadCand.y = (this.stageConfig.groundLevel || 0) + (type === 'bossF' ? CONFIG.enemy.bossF.flightHeight : bossA ? 26 : type === 'tank' ? 0.2 : 0);
            if (roadCand.distanceTo(arrivalPosition) > CONFIG.enemy.maxSpawnDistance) continue;

            if (!bossA && stage.isInsideBuilding && stage.isInsideBuilding(roadCand.x, roadCand.z, 1.0)) {
              continue;
            }

            const target = roadCand.clone();
            target.y += (type === 'ground' ? 2.1 : 1.5);
            if (stage.hasClearSpawnLine(sightOrigin, target)) {
              visiblePosition = roadCand;
              break;
            }
          }
          if (visiblePosition) break;
        }
      }

      // 3. Fallback for Bosses (must always spawn)
      if (!visiblePosition && boss) {
        visiblePosition = cameraPosition.clone().addScaledVector(viewDirection, 50);
        visiblePosition.y = type === 'bossF' ? (this.stageConfig.groundLevel || 0) + CONFIG.enemy.bossF.flightHeight : bossA
          ? Math.max(visiblePosition.y, (this.stageConfig.playerHeight || 8) + 10)
          : (this.stageConfig.groundLevel || 0) + 0.2;
        constrainSpawn(visiblePosition);
      }

      // 4. Fallback for Heli (airborne above street)
      if (!visiblePosition && type === 'heli') {
        visiblePosition = cameraPosition.clone().addScaledVector(viewDirection, 45);
        visiblePosition.y = (this.stageConfig.groundLevel || 0) + heliSpawnHeight;
        constrainSpawn(visiblePosition);
      }

      if (!visiblePosition) continue;

      const spawnPosition = constrainSpawn(visiblePosition);

      const enemy = new Enemy(this.scene, type, spawnPosition, this.difficulty, this.stageConfig);
      enemy.stage = stage;
      enemy.onDestroyed = destroyedEnemy => this.recordDestroyed(destroyedEnemy.type);
      enemy.encounterIndex = isRouteEnemy ? -1 : encounterIndex;
      enemy.isRouteEnemy = isRouteEnemy;
      if (isRouteEnemy && type === 'ground') enemy.isPassive = true;

      targetList.push(enemy);
      this.enemies.push(enemy);

      this.spawnHistory.push({
        type,
        position: spawnPosition.clone(),
        spawnProgress,
        encounterIndex: isRouteEnemy ? -1 : encounterIndex,
        isRouteEnemy,
        timestamp: Date.now(),
      });
    }
  }

  update(dt, playerPosition, camera = null) {
    const activeEncounter = this.stageConfig.engagements[this.encounterIndex];
    const encounterTimeout = this.bossController.getEncounterTimeout(activeEncounter, 18);
    if (this.activeRequireClear && encounterTimeout !== null) {
      this.encounterTimer += dt;
      if (this.encounterTimer >= encounterTimeout) {
        this.completedEncounters.add(this.encounterIndex);
        this.activeRequireClear = false;
      }
    }
    const removeEnemy = (enemy, group, index) => {
      enemy.dispose();
      group.splice(index, 1);
      const allIndex = this.enemies.indexOf(enemy);
      if (allIndex >= 0) this.enemies.splice(allIndex, 1);
    };
    // Update enemies and collect attacks
    for (let i = this.engagementEnemies.length - 1; i >= 0; i--) {
      const enemy = this.engagementEnemies[i];

      if (enemy.markedForRemoval) {
        removeEnemy(enemy, this.engagementEnemies, i);
        continue;
      }

      if (!enemy.alive) {
        if (enemy.deathState === 'crash-impact') {
          enemy.deathState = 'burst';
          enemy.deathTimer = .35;
        } else if (enemy.deathState === 'burst') {
          enemy.deathTimer -= dt;
          if (enemy.deathTimer <= 0) enemy.markedForRemoval = true;
        } else if (enemy.deathState === 'down') {
          enemy.deathTimer -= dt;
          if (enemy.deathTimer <= -.75) enemy.markedForRemoval = true;
        } else if (enemy.deathState === 'falling' || enemy.deathState === 'crashing') {
          enemy.update(dt, playerPosition, camera);
          continue;
        }
        enemy.update(dt, playerPosition, camera);
        continue;
      }

      const attack = enemy.update(dt, playerPosition, camera);
      if (attack && this._canEnemyAttack(enemy, playerPosition, camera)) {
        for (const shot of attack.shots || [attack]) {
          shot.encounterIndex = enemy.encounterIndex;
          shot.sourceEnemyType ??= enemy.type;
          this._createProjectile(shot);
        }
      }
    }

    for (let i = this.routeEnemies.length - 1; i >= 0; i--) {
      const enemy = this.routeEnemies[i];
      if (enemy.markedForRemoval || (!enemy.alive && (enemy.deathState === 'down' && enemy.deathTimer <= -0.75 || enemy.deathState === 'burst' && enemy.deathTimer <= 0))) {
        removeEnemy(enemy, this.routeEnemies, i);
        continue;
      }
      if (!enemy.alive) {
        if (enemy.deathState === 'crash-impact') {
          enemy.deathState = 'burst';
          enemy.deathTimer = .35;
        } else if (enemy.deathState === 'down') {
          enemy.deathTimer -= dt;
          if (enemy.deathTimer <= -0.75) enemy.markedForRemoval = true;
        } else if (enemy.deathState === 'burst') {
          enemy.deathTimer -= dt;
          if (enemy.deathTimer <= 0) enemy.markedForRemoval = true;
        }
        enemy.update(dt, playerPosition, camera);
        continue;
      }
      const attack = enemy.update(dt, playerPosition, camera);
      if (attack && this._canEnemyAttack(enemy, playerPosition, camera)) {
        for (const shot of attack.shots || [attack]) {
          shot.encounterIndex = -1;
          shot.sourceEnemyType ??= enemy.type;
          this._createProjectile(shot);
        }
      }
    }

    // Update projectiles
    for (let i = this.enemyProjectiles.length - 1; i >= 0; i--) {
      const proj = this.enemyProjectiles[i];
      if (proj.microDrone) { proj.previous ??= proj.mesh.position.clone();proj.previous.copy(proj.mesh.position); }
      const impacted = proj.microDrone ? updateMicroDrone(proj,dt,playerPosition,this) : false;
      if (!proj.microDrone) { proj.mesh.position.addScaledVector(proj.velocity, dt);proj.elapsed += dt; }

      // Check if it reached near the player or timed out
      if (impacted || proj.elapsed > (proj.lifetime ?? 5)) {
        this.scene.remove(proj.mesh);
        proj.mesh.material.dispose();
        this.enemyProjectiles.splice(i, 1);
      }
    }
    syncMicroDroneInstances(this);
  }

  _canEnemyAttack(enemy, playerPosition, camera) {
    if (enemy.isRouteEnemy && this.activeRequireClear) return false;
    // Custom endpoint bosses own their chase positions and attack rules.
    if (!enemy.isRouteEnemy && !this.stageConfig.engagements[enemy.encounterIndex]) return true;
    if (!camera) return true;
    const target = enemy.mesh.position.clone();
    target.y += enemy.type === 'ground' ? 1.8 : enemy.type === 'tank' ? 1.5 : ['bossB', 'bossD'].includes(enemy.type) ? 3.2 : 0;
    const offset = target.clone().sub(camera.position);
    if (offset.lengthSq() > CONFIG.weapon.maxRange ** 2 ||
        offset.dot(camera.getWorldDirection(new THREE.Vector3())) <= 0) return false;
    return !enemy.stage?.hasClearSpawnLine ||
      (enemy.stage.hasClearSpawnLine(camera.position, target) &&
       enemy.stage.hasClearSpawnLine(target, playerPosition));
  }

  clearPreviousEncounters(currentProgress) {
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (!e.isRouteEnemy && e.encounterIndex < this.currentSection) {
        e.dispose();
        this.enemies.splice(i, 1);
        const engagementIndex = this.engagementEnemies.indexOf(e);
        if (engagementIndex >= 0) this.engagementEnemies.splice(engagementIndex, 1);
      }
    }
    for (let i = this.enemyProjectiles.length - 1; i >= 0; i--) {
      const p = this.enemyProjectiles[i];
      if (p.ownerEncounter < this.currentSection) { this.scene.remove(p.mesh); p.mesh.material.dispose(); this.enemyProjectiles.splice(i, 1); }
    }
  }

  _createProjectile(attack) {
    if (attack.projectileType === MICRO_DRONE_TYPE && !canSpawnMicroDrone(this.enemyProjectiles)) return null;
    const profile = getEnemyProjectileType(attack.projectileType);
    const mesh = profile.createMesh ? profile.createMesh(attack, this) : new THREE.Mesh(this._projGeo, this._projMat.clone());
    mesh.position.copy(attack.origin);
    this.scene.add(mesh);

    const dir = new THREE.Vector3().subVectors(attack.target, attack.origin).normalize();
    const velocity = dir.multiplyScalar(attack.speed * (profile.speedMultiplier ?? 1));

    const projectile = {
      mesh,
      velocity,
      damage: attack.damage,
      elapsed: 0,
      ownerEncounter: attack.encounterIndex ?? this.currentSection,
      projectileType: attack.projectileType || DEFAULT_ENEMY_PROJECTILE_TYPE, weaponId: attack.weaponId ?? null,
      lifetime: profile.lifetime ?? 5, hitRadius: profile.hitRadius ?? .6,
    };
    customizeEnemyProjectile(this, projectile, attack, profile);
    this.enemyProjectiles.push(projectile);
    return projectile;
  }

  checkPlayerHit(playerPosition, radius = 3) {
    for (let i = this.enemyProjectiles.length - 1; i >= 0; i--) {
      const proj = this.enemyProjectiles[i];
      if (proj.mesh.position.distanceTo(playerPosition) < radius) {
        this.scene.remove(proj.mesh);
        proj.mesh.material.dispose();
        const dmg = proj.damage;
        this.enemyProjectiles.splice(i, 1);
        return dmg;
      }
    }
    return 0;
  }

  raycastEnemy(raycaster) {
    let closest = null;
    let closestDist = Infinity;

    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;

      // Check bounding sphere intersection with ray
      const ray = raycaster.ray;
      const intersect = ray.intersectSphere(enemy.boundingSphere, new THREE.Vector3());
      if (intersect && intersect.distanceTo(raycaster.ray.origin) <= CONFIG.weapon.maxRange) {
        const dist = intersect.distanceTo(ray.origin);
        if (dist < closestDist) {
          closestDist = dist;
          closest = { enemy, point: intersect, distance: dist };
        }
      }
    }
    return closest;
  }

  raycastProjectile(raycaster) {
    for (let i = this.enemyProjectiles.length - 1; i >= 0; i--) {
      const proj = this.enemyProjectiles[i];
      const sphere = new THREE.Sphere(proj.mesh.position, 0.6);
      sphere.radius = proj.hitRadius ?? .6;
      const intersect = raycaster.ray.intersectSphere(sphere, new THREE.Vector3());
      if (intersect && intersect.distanceTo(raycaster.ray.origin) <= CONFIG.weapon.maxRange) {
        this.scene.remove(proj.mesh);
        proj.mesh.material.dispose();
        this.enemyProjectiles.splice(i, 1);
        return { point: intersect };
      }
    }
    return null;
  }

  reset() {
    disposeMicroDroneInstances(this);
    this.enemies.forEach(e => e.dispose());
    this.enemies = [];
    this.engagementEnemies = [];
    this.routeEnemies = [];
    this.enemyProjectiles.forEach(p => {
      this.scene.remove(p.mesh);
      p.mesh.material.dispose();
    });
    this.enemyProjectiles = [];
    this.spawnedEncounters.clear();
    this.spawnedRouteGroups.clear();
    this.activeRequireClear = false;
    this.encounterIndex = -1;
    this.currentSection = -1;
    this.completedEncounters.clear();
    this.bossController.reset();
    this.destroyedCounts = { heli: 0, ground: 0, tank: 0, bossA: 0, bossB: 0, bossC: 0, bossD: 0, bossF: 0, bossE: 0 };
  }

  setDifficulty(difficulty) {
    this.difficulty = ['tutorial', 'easy', 'hell'].includes(difficulty) ? difficulty : 'hard';
  }

  setMode(mode) {
    this.spawnMode = normalizeGameMode(mode);
  }

  recordDestroyed(type) {
    if (!this.destroyedCounts) this.destroyedCounts = { heli: 0, ground: 0, tank: 0, bossA: 0, bossB: 0, bossC: 0, bossD: 0, bossF: 0, bossE: 0 };
    if (Object.hasOwn(this.destroyedCounts, type)) this.destroyedCounts[type]++;
  }

  getDestroyedStats() {
    const counts = this.destroyedCounts || { heli: 0, ground: 0, tank: 0, bossA: 0, bossB: 0, bossC: 0, bossD: 0, bossF: 0, bossE: 0 };
    return { ...counts, total: Object.values(counts).reduce((sum, count) => sum + count, 0) };
  }

  dispose() {
    this.reset();
  }

  simulateSpawns(stage) {
    const results = [];
    const encounters = this.stageConfig.engagements || [];
    for (let i = 0; i < encounters.length; i++) {
      const enc = encounters[i];
      const composition = enc.composition || [enc.type || 'ground'];
      const count = enc.count || composition.length;
      const progress = enc.t;
      const pathPoint = stage.curve.getPointAt(progress);
      const tangent = stage.curve.getTangentAt(progress);
      const yaw = Math.atan2(tangent.x, tangent.z);
      const camPos = pathPoint.clone().add(new THREE.Vector3(0, 5, 12).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw));
      const lookPt = stage.curve.getPointAt(Math.min(1, progress + 0.04));
      const viewDir = lookPt.clone().sub(camPos).normalize();

      let validCount = 0;
      const enemiesDetail = [];

      for (let k = 0; k < count; k++) {
        const type = composition[k % composition.length];
        const isAir = type === 'heli' || type === 'bossA' || type === 'boss' || type === 'bossE' || type === 'bossF';
        // test candidate slot
        const cand = camPos.clone().addScaledVector(viewDir, 28 + (k * 8));
        cand.y = type === 'heli'
          ? (this.stageConfig.groundLevel || 0) + this._getHeliSpawnHeight()
          : type === 'bossF' ? (this.stageConfig.groundLevel || 0) + CONFIG.enemy.bossF.flightHeight : isAir ? 28 : (this.stageConfig.groundLevel || 0);
        const insideBuilding = !isAir && stage.isInsideBuilding && stage.isInsideBuilding(cand.x, cand.z, 1.0);
        const clearLine = stage.hasClearSpawnLine(camPos, cand);
        const withinRange = cand.distanceTo(pathPoint) <= CONFIG.enemy.maxSpawnDistance;

        enemiesDetail.push({
          type,
          isAir,
          candidatePosition: [cand.x.toFixed(1), cand.y.toFixed(1), cand.z.toFixed(1)],
          insideBuilding,
          clearLine,
          valid: !insideBuilding && clearLine && withinRange,
        });

        if (!insideBuilding && clearLine && withinRange) validCount++;
      }

      results.push({
        encounterIndex: i,
        t: enc.t,
        type: enc.type,
        requestedCount: count,
        validSpawnCount: validCount,
        enemies: enemiesDetail,
      });
    }
    return results;
  }
}

