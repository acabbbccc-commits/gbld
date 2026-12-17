import * as THREE from 'three';
import { CONFIG } from './config.js';
import { createBossBTankModel } from './BossBTankModel.js';
import { BossDWalkerModel } from './BossDWalkerModel.js';
import { BossDWeaponController } from './BossDWeapons.js';
import { createBossFModel } from './BossFModel.js';
import { createBossEFlyingWingModel } from './BossEFlyingWingModel.js';
import { getEnemyProjectileType } from './EnemyProjectileTypes.js';

const BOSS_A_TYPE = 'bossA';
const BOSS_B_TYPE = 'bossB';
const BOSS_D_TYPE = 'bossD';
const BOSS_B_PLAYER_KEEP_OUT_DISTANCE = 20;
const BOSS_B_TARGET_PLAYER_DISTANCE = BOSS_B_PLAYER_KEEP_OUT_DISTANCE + 4;
const isBossA = type => type === BOSS_A_TYPE || type === 'boss';

// Build a helicopter mesh from primitives
function createHeliMesh(color = 0x444444) {
  const group = new THREE.Group();

  // Body
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, 0.8, 3),
    new THREE.MeshPhongMaterial({ color })
  );
  group.add(body);

  // Cockpit
  const cockpit = new THREE.Mesh(
    new THREE.SphereGeometry(0.6, 8, 8),
    new THREE.MeshPhongMaterial({ color: 0x222266, transparent: true, opacity: 0.7 })
  );
  cockpit.position.set(0, 0.1, 1.2);
  group.add(cockpit);

  // Tail boom
  const tail = new THREE.Mesh(
    new THREE.BoxGeometry(0.3, 0.3, 2.5),
    new THREE.MeshPhongMaterial({ color })
  );
  tail.position.set(0, 0.1, -2.5);
  group.add(tail);

  // Tail fin
  const fin = new THREE.Mesh(
    new THREE.BoxGeometry(0.1, 1, 0.5),
    new THREE.MeshPhongMaterial({ color })
  );
  fin.position.set(0, 0.6, -3.5);
  group.add(fin);

  // Main rotor hub
  const hub = new THREE.Mesh(
    new THREE.CylinderGeometry(0.15, 0.15, 0.3),
    new THREE.MeshPhongMaterial({ color: 0x333333 })
  );
  hub.position.set(0, 0.7, 0);
  group.add(hub);

  // Main rotor blades
  const blade1 = new THREE.Mesh(
    new THREE.BoxGeometry(5, 0.05, 0.3),
    new THREE.MeshPhongMaterial({ color: 0x666666 })
  );
  blade1.position.set(0, 0.85, 0);
  blade1.name = 'rotor';
  group.add(blade1);

  const blade2 = new THREE.Mesh(
    new THREE.BoxGeometry(0.3, 0.05, 5),
    new THREE.MeshPhongMaterial({ color: 0x666666 })
  );
  blade2.position.set(0, 0.85, 0);
  blade2.name = 'rotor2';
  group.add(blade2);

  // Skids
  const skidMat = new THREE.MeshPhongMaterial({ color: 0x222222 });
  const skidGeo = new THREE.BoxGeometry(0.08, 0.08, 2);
  const skidL = new THREE.Mesh(skidGeo, skidMat);
  skidL.position.set(-0.6, -0.6, 0);
  group.add(skidL);
  const skidR = new THREE.Mesh(skidGeo, skidMat);
  skidR.position.set(0.6, -0.6, 0);
  group.add(skidR);

  return group;
}

// Build ground enemy (soldier/turret) from primitives
function createGroundEnemyMesh(variant = 'mobile') {
  const group = new THREE.Group();
  const mobile = variant === 'mobile';
  const uniform = new THREE.MeshPhongMaterial({ color: mobile ? 0x4b7451 : 0x8a6b3e });
  const skin = new THREE.MeshPhongMaterial({ color: 0xc9946c });
  const dark = new THREE.MeshPhongMaterial({ color: 0x262a2b });
  const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); group.add(m); return m; };
  // Four-head-tall articulated silhouette with visible helmet, limbs and rifle.
  add(new THREE.BoxGeometry(.68, .8, .36), uniform, 0, 1.85, 0);
  add(new THREE.SphereGeometry(.24, 12, 10), skin, 0, 2.43, .02);
  add(new THREE.SphereGeometry(.28, 12, 8), uniform, 0, 2.59, -.01);
  const leftLeg = add(new THREE.BoxGeometry(.23, .72, .27), uniform, -.18, 1.05, 0);
  const rightLeg = add(new THREE.BoxGeometry(.23, .72, .27), uniform, .18, 1.05, 0);
  add(new THREE.BoxGeometry(.28, .16, .4), dark, -.18, .68, .05);
  add(new THREE.BoxGeometry(.28, .16, .4), dark, .18, .68, .05);
  const leftArm = add(new THREE.BoxGeometry(.2, .72, .22), uniform, -.48, 1.92, .12);
  const rightArm = add(new THREE.BoxGeometry(.2, .72, .22), uniform, .42, 1.96, .22);
  add(new THREE.SphereGeometry(.11, 8, 6), skin, -.48, 1.57, .25);
  add(new THREE.SphereGeometry(.11, 8, 6), skin, .42, 1.62, .42);
  add(new THREE.BoxGeometry(.13, .13, 1.15), dark, .06, 1.72, .68);
  add(new THREE.BoxGeometry(.16, .25, .22), dark, .05, 1.52, .54);
  group.userData.limbs = [leftLeg, rightLeg, leftArm, rightArm];
  group.userData.variant = variant;
  return group;
}

function createTankMesh() {
  const group = new THREE.Group();
  const armor = new THREE.MeshPhongMaterial({ color: 0x596548 });
  const dark = new THREE.MeshPhongMaterial({ color: 0x292d28 });
  const hull = new THREE.Mesh(new THREE.BoxGeometry(3.6, 1.1, 4.4), armor); hull.position.y = .95; group.add(hull);
  const turret = new THREE.Mesh(new THREE.BoxGeometry(2.1, .85, 2), armor); turret.position.set(0, 1.8, .2); group.add(turret);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(.12, .16, 2.2, 10), dark); barrel.rotation.x = Math.PI / 2; barrel.position.set(0, 1.85, 1.9); group.add(barrel);
  for (const x of [-1.8, 1.8]) {
    const track = new THREE.Mesh(new THREE.BoxGeometry(.45, .72, 4.5), dark); track.position.set(x, .48, 0); group.add(track);
    for (let z = -1.5; z <= 1.5; z += 1) { const wheel = new THREE.Mesh(new THREE.CylinderGeometry(.28, .28, .5, 10), dark); wheel.rotation.z = Math.PI / 2; wheel.position.set(x, .45, z); group.add(wheel); }
  }
  return group;
}

// Build boss enemy
function createBossAMesh() {
  const group = new THREE.Group();

  // Large armored body
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(4, 2.5, 6),
    new THREE.MeshPhongMaterial({ color: 0x660000 })
  );
  group.add(body);

  // Cockpit
  const cockpit = new THREE.Mesh(
    new THREE.SphereGeometry(1.2, 8, 8),
    new THREE.MeshPhongMaterial({ color: 0x220000, transparent: true, opacity: 0.7 })
  );
  cockpit.position.set(0, 0.5, 2.5);
  group.add(cockpit);

  // Wings
  const wingGeo = new THREE.BoxGeometry(6, 0.2, 2);
  const wingMat = new THREE.MeshPhongMaterial({ color: 0x550000 });
  const wing = new THREE.Mesh(wingGeo, wingMat);
  wing.position.set(0, -0.2, -1);
  group.add(wing);

  // Weapon pods
  const podGeo = new THREE.CylinderGeometry(0.3, 0.3, 2);
  const podMat = new THREE.MeshPhongMaterial({ color: 0x333333 });
  const podL = new THREE.Mesh(podGeo, podMat);
  podL.rotation.x = Math.PI / 2;
  podL.position.set(-2.5, -0.5, 1);
  group.add(podL);
  const podR = new THREE.Mesh(podGeo, podMat);
  podR.rotation.x = Math.PI / 2;
  podR.position.set(2.5, -0.5, 1);
  group.add(podR);

  // Rotor
  const blade = new THREE.Mesh(
    new THREE.BoxGeometry(8, 0.05, 0.4),
    new THREE.MeshPhongMaterial({ color: 0x666666 })
  );
  blade.position.set(0, 1.5, 0);
  blade.name = 'rotor';
  group.add(blade);

  return group;
}

export class Enemy {
  constructor(scene, type, position, difficulty = 'hard', stageConfig) {
    if (type === 'boss') type = BOSS_A_TYPE;
    this.scene = scene;
    this.type = type;
    this.difficulty = difficulty;
    this.stageConfig = stageConfig;
    this.stage = null;
    this.alive = true;
    this.markedForRemoval = false;
    this.deathState = null;
    this.deathTimer = 0;
    this.deathVelocity = new THREE.Vector3();

    const cfg = CONFIG.enemy[type];
    const hpMultiplier = difficulty === 'hell' ? 2 : 1;
    // Boss A and Boss B always use one shared HP source. Difficulty applies
    // the same multiplier to both, regardless of their individual configs.
    const isBossType = isBossA(type) || type === BOSS_B_TYPE || type === 'bossF' || type === BOSS_D_TYPE || type === 'bossE';
    const baseHp = isBossType ? CONFIG.enemy.bossA.hp : cfg.hp;
    this.hp = baseHp * hpMultiplier;
    this.maxHp = this.hp;
    this.speed = cfg.speed;
    this.attackInterval = cfg.attackInterval;
    this.attackTimer = cfg.attackInterval * (0.5 + Math.random() * 0.5); // stagger first attack
    this.projectileSpeed = cfg.projectileSpeed;
    this.damage = cfg.damage;
    this.scoreValue = cfg.scoreValue;
    this.size = cfg.size;

    // Create mesh
    if (type === 'heli') {
      this.mesh = createHeliMesh(0x446644);
      this.mesh.scale.setScalar(cfg.size / 2.5);
    } else if (isBossA(type)) {
      this.mesh = createBossAMesh();
      this.mesh.scale.setScalar(cfg.size / 4);
    } else if (type === 'bossE') {
      this.flyingWing = createBossEFlyingWingModel();
      this.mesh = this.flyingWing.group;
      this.mesh.scale.setScalar(cfg.size / 4.24);
      this.bossEWeapons = cfg.weapons.map(weapon => ({ ...weapon }));
      this.hatchOpenTimer = 0;this.hatchOpenAmount = 0;
      this.droneBurstRemaining = 0; this.droneBurstTimer = 0; this.droneLaunchIndex = 0;
    } else if (type === 'bossF') {
      this.bossFModel = createBossFModel({ flight: cfg.dragonflyFlight });
      this.mesh = this.bossFModel.group;
      this.mesh.scale.setScalar(cfg.size / 4);
      this.bossFWeapons = cfg.weapons.map(weapon => ({ ...weapon }));
      this.bossFMuzzleIndexes = {};
      this.bossFOpenHold = 0;
    } else if (type === BOSS_B_TYPE) {
      this.mesh = createBossBTankModel();
      this.mesh.scale.setScalar(cfg.size / 7.5);
    } else if (type === BOSS_D_TYPE) {
      this.walker = new BossDWalkerModel();
      this.mesh = this.walker.group;
      this.mesh.scale.setScalar(cfg.size / 6);
    } else if (type === 'tank') {
      this.mesh = createTankMesh();
      this.mesh.scale.setScalar(cfg.size / 3.2);
    } else {
      this.variant = Math.random() < 0.5 ? 'mobile' : 'steady';
      this.mesh = createGroundEnemyMesh(this.variant);
      this.mesh.scale.setScalar(cfg.size / 1.5);
    }
    this.mesh.userData.displayName = cfg.displayName || type;

    if (difficulty === 'tutorial' || difficulty === 'easy') {
      this.attackInterval *= 2;
      this.attackTimer *= 2;
    }

    this.mesh.position.copy(position);
    // Ground enemy geometry is modeled with its feet at local y=0. Keep the
    // spawn and fall baseline at ground level so the mesh never starts below
    // the floor, including when a caller provides a stale rooftop position.
    if (type === 'ground' || type === BOSS_B_TYPE || type === BOSS_D_TYPE) this.mesh.position.y = this.stageConfig.groundLevel;
    this.groundLevel = this.mesh.position.y;
    scene.add(this.mesh);

    // Movement pattern
    this.basePosition = position.clone();
    this.movePhase = Math.random() * Math.PI * 2;
    this.moveAmplitude = type === 'ground' ? 0 : 5 + Math.random() * 5;
    this.bossRoamTarget = null;
    this.bossRoamTimer = 0;
    this.bossRoamRaycaster = type === BOSS_B_TYPE ? new THREE.Raycaster() : null;
    this.bossRoamDirectionIndex = 0;

    // Attack state
    this.isAttacking = false;
    this.attackWarning = false;
    this.isPassive = false;
    // Delay first attack
    const firstShotDelay = type === 'ground' ? (this.variant === 'mobile' ? 0.3 : 0.75) : 0.4 + Math.random() * 0.8;
    this.attackTimer = firstShotDelay;
    if (type === 'ground') {
      this.hp = this.variant === 'mobile' ? 45 : 31;
      this.maxHp = this.hp;
      // Frequency scales inversely with interval: mobile 80%, steady 10% of prior rates.
      this.attackInterval = this.variant === 'mobile' ? 1.15 / 0.8 / 2 : 2.4 / 0.1 / 2;
      this.attackTimer *= 0.5;
      this.speed = this.variant === 'mobile' ? 2.5 : 0;
    }
    // Apply Tutorial's slower fire rate after infantry assigns its variant-specific
    // interval and after every enemy type has received its first-shot delay.
    if (difficulty === 'tutorial') {
      this.attackInterval *= 3;
      this.attackTimer *= 3;
    }

    // Hit flash state
    this.hitFlashTimer = 0;
    this.hitStaggerTimer = 0;
    this.moveTimer = 2 + Math.random() * 3;
    this.bossShotIndex = 0;
    // Remember emissive colors as well as base colors. Infantry meshes share
    // their uniform material, so restoring every part to black can erase an
    // existing material tint and make the soldier look transparent/dim.
    this.originalMaterials = [];
    this.mesh.traverse(child => {
      if (child.isMesh) {
        const materials = Array.isArray(child.material) ? child.material : [child.material];
        this.originalMaterials.push({
          mesh: child,
          color: materials.map(material => material.color?.getHex()),
          emissive: materials.map(material => material.emissive?.getHex()),
        });
      }
    });

    // Bounding sphere for hit detection (larger than visual for better feel)
    this.boundingSphere = new THREE.Sphere(position, cfg.size * 1.5);
    if (this.walker) {
      this.walker.primePosition();
      this.weaponController = new BossDWeaponController(this, this.walker);
      this.mesh.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(this.mesh);
      this.walkerHitCenter = bounds.getCenter(new THREE.Vector3()).sub(this.mesh.position);
      this.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());
    }
  }

  setWeaponProjectileType(weaponId, projectileType) {
    if (this.bossEWeapons || this.bossFWeapons) return this.setWeaponProjectile(weaponId, projectileType);
    if (!this.weaponController) throw new Error('This enemy has no independent weapon loadout');
    this.weaponController.setProjectileType(weaponId, projectileType);
  }

  takeDamage(damage, { destructionEffects = true } = {}) {
    if (!this.alive) return 0;
    this.hp -= damage;
    this.hitFlashTimer = 0.1;
    this.hitStaggerTimer = this.type === 'ground' ? 0.12 : 0.04;

    // Flash white on hit
    this.mesh.traverse(child => {
      if (child.isMesh) {
        const materials = Array.isArray(child.material) ? child.material : [child.material];
        materials.forEach(material => material.emissive?.setHex(0xffffff));
      }
    });

    if (this.type === 'ground' && this.hp > 0) this.pendingInfantryHit = true;

    if (this.hp <= 0) {
      if (this.type === 'bossE') this.droneBurstRemaining = 0;
      this.hp = 0;
      this.alive = false;
      this.onDestroyed?.(this, { destructionEffects });
      if (this.type === 'heli' || isBossA(this.type) || this.type === 'bossF' || this.type === 'bossE') {
        this.deathState = 'crashing';
        this.deathTimer = 1.15;
        this.deathVelocity.set((Math.random() - .5) * 5, -3.5, 6 + Math.random() * 4);
        this.isPassive = true;
      } else if (this.type === 'ground') {
        this.deathState = 'falling';
        this.deathTimer = .65;
        this.isPassive = true;
      } else {
        this.deathState = 'burst';
      }
      return this.scoreValue;
    }
    return 0;
  }

  _isBossBTankPositionVisible(position, camera) {
    camera.updateMatrixWorld(true);
    const bodyHeight = this.groundLevel + this.size * 0.29;
    const bodyRadius = this.size * 0.94;
    const bodyHeights = [this.groundLevel + 0.3, bodyHeight, this.groundLevel + this.size * 0.64];
    for (const height of bodyHeights) {
      for (let index = 0; index < 8; index++) {
        const angle = index * Math.PI / 4;
        const point = new THREE.Vector3(
          position.x + Math.cos(angle) * bodyRadius,
          height,
          position.z + Math.sin(angle) * bodyRadius
        ).project(camera);
        if (point.z < -1 || point.z > 1 || Math.abs(point.x) > 0.94 || Math.abs(point.y) > 0.92) return false;
      }
    }
    return true;
  }

  _findBossBTankRoamTarget(camera, playerPosition) {
    const ground = this.groundLevel;
    const forward = new THREE.Vector3();
    if (camera) {
      camera.updateMatrixWorld(true);
      camera.getWorldDirection(forward);
    }
    else forward.subVectors(this.mesh.position, playerPosition);
    forward.y = 0;
    if (forward.lengthSq() < 0.01) forward.set(0, 0, -1);
    forward.normalize();
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();

    const directions = [
      forward.clone(), forward.clone().negate(),
      right.clone(), right.clone().negate(),
      forward.clone().add(right).normalize(),
      forward.clone().sub(right).normalize(),
      forward.clone().negate().add(right).normalize(),
      forward.clone().negate().sub(right).normalize(),
    ];
    for (let offset = 0; offset < directions.length; offset++) {
      const directionIndex = (this.bossRoamDirectionIndex + offset) % directions.length;
      const direction = directions[directionIndex];
      for (const distanceAlong of [26, 20, 14, 9, 5]) {
        const target = this.mesh.position.clone().addScaledVector(direction, distanceAlong);
        target.y = ground;
        const distanceToPlayer = Math.hypot(target.x - playerPosition.x, target.z - playerPosition.z);
        if (distanceToPlayer < BOSS_B_TARGET_PLAYER_DISTANCE || distanceToPlayer > 90 ||
            (camera && !this._isBossBTankPositionVisible(target, camera))) continue;
        this.bossRoamDirectionIndex = (directionIndex + 1) % directions.length;
        return target;
      }
    }

    if (camera) {
      const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -ground);
      const point = new THREE.Vector3();
      for (let attempt = 0; attempt < 36; attempt++) {
        const screenPoint = new THREE.Vector2(
          (Math.random() - 0.5) * 0.78,
          -0.66 + Math.random() * 0.4
        );
        this.bossRoamRaycaster.setFromCamera(screenPoint, camera);
        if (!this.bossRoamRaycaster.ray.intersectPlane(groundPlane, point)) continue;
        const distance = Math.hypot(point.x - playerPosition.x, point.z - playerPosition.z);
        if (distance < BOSS_B_TARGET_PLAYER_DISTANCE || distance > 90 || !this._isBossBTankPositionVisible(point, camera)) continue;
        return point.clone();
      }
    }

    // Keep a forward, camera-relative fallback for rare frames where the
    // ground does not intersect the sampled part of the viewport.
    for (let attempt = 0; attempt < 16; attempt++) {
      const target = playerPosition.clone()
        .addScaledVector(forward, 28 + Math.random() * 24)
        .addScaledVector(right, (Math.random() - 0.5) * 25);
      target.y = ground;
      if (!camera || this._isBossBTankPositionVisible(target, camera)) return target;
    }
    return null;
  }

  setWeaponProjectile(weaponId, projectileType) {
    if (this.weaponController) return this.weaponController.setProjectileType(weaponId, projectileType);
    const weapon = (this.bossEWeapons ?? this.bossFWeapons)?.find(item => item.id === weaponId);
    if (!weapon) throw new Error(`Unknown ${this.type} weapon: ${weaponId}`);
    getEnemyProjectileType(projectileType);
    weapon.projectileType = projectileType;
  }

  _createBossEWeaponAttack(weapon, playerPosition) {
    const mount = this.flyingWing.weaponMounts[weapon.id];
    const dropping = weapon.projectileType === 'micro-drone';
    const angle = this.droneLaunchIndex++ * 2.3999632297;
    const origin = mount ? mount.localToWorld(dropping
      ? new THREE.Vector3(Math.sin(angle)*0.28,0,Math.cos(angle)*0.50) : new THREE.Vector3()) : this.mesh.position.clone();
    const launchVelocity = dropping ? new THREE.Vector3(Math.sin(angle)*1.7,-4.2,Math.cos(angle)*1.7)
      .applyQuaternion(mount?.getWorldQuaternion(new THREE.Quaternion()) ?? this.mesh.quaternion) : undefined;
    return { origin, target: playerPosition.clone(), speed: weapon.speed ?? this.projectileSpeed,
      damage: weapon.damage ?? this.damage, projectileType: weapon.projectileType,
      weaponId: weapon.id, sourceEnemyType: 'bossE', launchVelocity, stage: this.stage };
  }

  update(dt, playerPosition, camera = null) {
    if (this.type === 'bossF' && !(dt > 0)) return null;
    if (!this.alive) {
      if (this.deathState === 'crashing') {
        this.deathTimer -= dt;
        this.deathVelocity.y -= 3 * dt;
        this.mesh.position.addScaledVector(this.deathVelocity, dt);
        this.mesh.rotation.x += dt * 1.4;
        this.mesh.rotation.z += dt * 1.1;
        this.mesh.traverse(child => { if (child.name === 'rotor' || child.name === 'rotor2') child.rotation.y += dt * 38; });
        if (this.deathTimer <= 0) this.deathState = 'crash-impact';
      } else if (this.deathState === 'falling') {
        this.deathTimer -= dt;
        const fallProgress = THREE.MathUtils.clamp(1 - this.deathTimer / .65, 0, 1);
        this.mesh.rotation.x = fallProgress * .95;
        this.mesh.rotation.z = fallProgress * (this.mesh.position.x >= 0 ? 1 : -1) * 1.25;
        this.mesh.position.y = this.groundLevel - fallProgress * .55;
        if (this.deathTimer <= 0) this.deathState = 'down';
      }
      return null;
    }

    if (this.pendingInfantryHit) {
      this.pendingInfantryHit = false;
      this.lastHitPoint = this.mesh.position.clone().add(new THREE.Vector3((Math.random() - .5) * .5, 1.7 + Math.random() * .5, .25));
    }

    // Hit flash recovery
    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer -= dt;
      if (this.hitFlashTimer <= 0) {
        for (const original of this.originalMaterials) {
          const materials = Array.isArray(original.mesh.material) ? original.mesh.material : [original.mesh.material];
          materials.forEach((material, index) => {
            if (material.emissive && original.emissive[index] !== undefined) {
              material.emissive.setHex(original.emissive[index]);
            }
          });
        }
      }
    }

    // Movement
    if (this.type === 'ground') {
      if (this.hitStaggerTimer > 0) { this.hitStaggerTimer -= dt; this.mesh.position.x += Math.sin(this.movePhase * 19) * dt * 1.8; }
      else if (this.variant === 'mobile') {
        this.moveTimer -= dt;
        if (this.moveTimer <= 0) {
          this.moveTimer = 3 + Math.random() * 4;
          this.moveTarget = this.mesh.position.clone().add(new THREE.Vector3((Math.random() - .5) * 7, 0, (Math.random() - .5) * 7));
          this.moveTarget.y = this.stageConfig.groundLevel + 1;
        }
        if (this.moveTarget) {
          const delta = new THREE.Vector3().subVectors(this.moveTarget, this.mesh.position); delta.y = 0;
          if (delta.length() < .3) this.moveTarget = null;
          else {
            delta.normalize();
            const next = this.mesh.position.clone().addScaledVector(delta, Math.min(delta.length(), dt * 2.5));
            const blocked = this.stage?.buildings.some(building => {
              const box = new THREE.Box3().setFromObject(building);
              return next.x > box.min.x - .8 && next.x < box.max.x + .8 && next.z > box.min.z - .8 && next.z < box.max.z + .8;
            });
            if (!blocked) this.mesh.position.copy(next);
            this.mesh.rotation.y = Math.atan2(delta.x, delta.z);
          }
        }
      }
      if (this.mesh.userData.limbs) {
        const swing = Math.sin(this.movePhase) * (this.variant === 'mobile' ? .22 : .04);
        this.mesh.userData.limbs[0].rotation.x = swing; this.mesh.userData.limbs[1].rotation.x = -swing;
        if (this.hitStaggerTimer > 0) this.mesh.rotation.z = Math.sin(performance.now() * .06) * .12;
        else this.mesh.rotation.z *= .8;
      }
    }
    if (this.type === 'tank' && this.speed > 0) this.mesh.position.z -= dt * this.speed;
    if (this.type === 'heli' || isBossA(this.type) || this.type === 'bossE') {
      this.movePhase += dt * 1.5;
      this.mesh.position.x = this.basePosition.x + Math.sin(this.movePhase) * this.moveAmplitude;
      const nextY = this.basePosition.y + Math.cos(this.movePhase * 0.7) * (this.moveAmplitude * 0.3);
      this.mesh.position.y = nextY;

      // Rotate rotors
      this.mesh.traverse(child => {
        if (child.name === 'rotor' || child.name === 'rotor2') {
          child.rotation.y += dt * 25;
        }
      });

      // Face player somewhat
      if (playerPosition) {
        const lookDir = new THREE.Vector3().subVectors(playerPosition, this.mesh.position);
        const targetRotY = Math.atan2(lookDir.x, lookDir.z);
        this.mesh.rotation.y += (targetRotY - this.mesh.rotation.y) * 0.02;
      }
    }

    if (this.type === BOSS_B_TYPE) {
      this.bossRoamTimer -= dt;
      const currentPosition = this.mesh.position.clone();
      const playerOffset = playerPosition
        ? new THREE.Vector3(currentPosition.x - playerPosition.x, 0, currentPosition.z - playerPosition.z)
        : null;
      const currentPlayerDistance = playerOffset ? playerOffset.length() : Infinity;
      if (!this.bossRoamTarget || this.bossRoamTimer <= 0 ||
          Math.hypot(this.bossRoamTarget.x - currentPosition.x, this.bossRoamTarget.z - currentPosition.z) < 2.2) {
        this.bossRoamTarget = this._findBossBTankRoamTarget(camera, playerPosition);
        this.bossRoamTimer = 6 + Math.random() * 2.5;
      }

      if (this.bossRoamTarget || currentPlayerDistance < BOSS_B_PLAYER_KEEP_OUT_DISTANCE) {
        const recoveringFromCloseRange = currentPlayerDistance < BOSS_B_PLAYER_KEEP_OUT_DISTANCE;
        const travel = recoveringFromCloseRange
          ? playerOffset.clone()
          : new THREE.Vector3().subVectors(this.bossRoamTarget, currentPosition);
        travel.y = 0;
        const distance = travel.length();
        if (distance > 0.01) {
          travel.normalize();
          const nextPosition = currentPosition.addScaledVector(travel, Math.min(distance, this.speed * dt));
          const nextPlayerDistance = playerPosition
            ? Math.hypot(nextPosition.x - playerPosition.x, nextPosition.z - playerPosition.z)
            : Infinity;
          const staysOutsideKeepOut = recoveringFromCloseRange
            ? nextPlayerDistance > currentPlayerDistance
            : nextPlayerDistance >= BOSS_B_PLAYER_KEEP_OUT_DISTANCE;
          const remainsVisible = !camera || this._isBossBTankPositionVisible(nextPosition, camera);
          if (staysOutsideKeepOut && remainsVisible) {
            this.mesh.position.copy(nextPosition);
            const desiredHeading = Math.atan2(travel.x, travel.z);
            let headingChange = desiredHeading - this.mesh.rotation.y;
            headingChange = Math.atan2(Math.sin(headingChange), Math.cos(headingChange));
            this.mesh.rotation.y += headingChange * Math.min(1, dt * 7.2);
            for (const wheel of this.mesh.userData.roadWheels || []) wheel.rotation.y += dt * this.speed * 0.65;
          } else {
            this.bossRoamTarget = null;
            this.bossRoamTimer = 0;
          }
        }
      }
      this.mesh.position.y = this.groundLevel;

      if (playerPosition && this.mesh.userData.turret) {
        const direction = playerPosition.clone().sub(this.mesh.position);
        const targetAngle = Math.atan2(direction.x, direction.z) - this.mesh.rotation.y;
        const turret = this.mesh.userData.turret;
        let difference = targetAngle - turret.rotation.y;
        difference = Math.atan2(Math.sin(difference), Math.cos(difference));
        turret.rotation.y += difference * Math.min(1, dt * 2.8);
      }
    }

    if (this.type === 'bossF') {
      if (!this.routeControlled) {
        this.movePhase += dt * 1.5;
        this.mesh.position.x = this.basePosition.x + Math.sin(this.movePhase) * this.moveAmplitude;
        this.mesh.position.y = this.basePosition.y + Math.cos(this.movePhase * .7) * 1.5;
      }
      if (playerPosition) {
        const direction = playerPosition.clone().sub(this.mesh.position);
        const heading = Math.atan2(direction.x, direction.z) + Math.PI;
        const change = Math.atan2(Math.sin(heading - this.mesh.rotation.y), Math.cos(heading - this.mesh.rotation.y));
        this.mesh.rotation.y += change * (1 - Math.exp(-dt * 3));
      }
      this.bossFOpenHold = Math.max(0, this.bossFOpenHold - dt);
      const weapons = this.bossFWeapons.filter(weapon => weapon.enabled !== false);
      this.bossFNextWeapon = weapons[this.bossShotIndex % weapons.length];
      const preparing = !this.isPassive && playerPosition && this.attackTimer - dt < .7;
      this.bossFModel.update(dt, this.bossFOpenHold > 0 ? this.bossFLastWeapon : preparing ? this.bossFNextWeapon?.id : null);
    }

    if (this.type === BOSS_D_TYPE) {
      this.walker.update(dt, playerPosition);
      this.boundingSphere.center.copy(this.walkerHitCenter)
        .applyAxisAngle(new THREE.Vector3(0, 1, 0), this.mesh.rotation.y).add(this.mesh.position);
      return this.weaponController.update(dt, playerPosition);
    }

    if (this.type === 'bossE') {
      this.flyingWing.airframe.rotors.forEach((rotor,index) => rotor.rotation.y += dt*25*this.flyingWing.airframe.directions[index]);
      this.hatchOpenTimer = Math.max(0,this.hatchOpenTimer-dt);
      const weapons = this.bossEWeapons.filter(weapon => weapon.enabled !== false);
      const next = weapons[this.bossShotIndex % weapons.length];
      const opening = !this.isPassive && playerPosition && next?.id === 'droneBay' && this.attackTimer-dt < 0.6;
      this.hatchOpenAmount = THREE.MathUtils.damp(this.hatchOpenAmount,this.hatchOpenTimer>0||opening||this.droneBurstRemaining>0?1:0,8,dt);
      this.flyingWing.airframe.setHatch(this.hatchOpenAmount);
    }

    // Update bounding sphere
    this.boundingSphere.center.copy(this.mesh.position);

    if (this.isPassive) return null;

    // Attack logic
    if (this.type === 'bossE' && !(dt > 0)) return null;
    this.attackTimer -= dt;
    this.attackWarning = this.attackTimer < 1.0;

    if (this.attackTimer <= 0 && playerPosition) {
      if (this.type === 'bossE') {
        const enabled = this.bossEWeapons.filter(weapon => weapon.enabled !== false);
        const next = enabled[this.bossShotIndex % enabled.length];
        if (next?.id === 'droneBay' && next.projectileType === 'micro-drone' && this.hatchOpenAmount < 0.9) {
          this.attackTimer = 0;return null;
        }
      }
      if (this.type === 'bossF' && this.bossFModel.openings[this.bossFNextWeapon?.id] !== undefined &&
          this.bossFModel.openings[this.bossFNextWeapon.id] < .85) {
        this.attackTimer = 0;
        return null;
      }
      this.attackTimer = this.attackInterval * (0.8 + Math.random() * 0.4);
      this.attackWarning = false;
      if (this.type === 'bossE') {
        const weapons = this.bossEWeapons.filter(weapon => weapon.enabled !== false);
        if (!weapons.length) return null;
        const weapon = weapons[this.bossShotIndex++ % weapons.length];
        if (weapon.id === 'droneBay') this.hatchOpenTimer = 1.2;
        const minCount = weapon.burstCountMin ?? 3;
        const maxCount = weapon.burstCountMax ?? 8;
        const burstCount = minCount + Math.floor(Math.random() * (maxCount - minCount + 1));
        this.droneBurstRemaining = 0;
        return { shots: Array.from({ length: burstCount }, () =>
          this._createBossEWeaponAttack({ ...weapon, projectileType: 'micro-drone' }, playerPosition)) };
      }
      if (this.type === 'bossF') {
        const weapon = this.bossFNextWeapon;
        if (!weapon) return null;
        const muzzleIndex = this.bossFMuzzleIndexes[weapon.id] || 0;
        const muzzles = this.bossFModel.muzzles[weapon.id];
        this.mesh.updateMatrixWorld(true);
        const origin = muzzles[muzzleIndex % muzzles.length].getWorldPosition(new THREE.Vector3());
        this.bossFMuzzleIndexes[weapon.id] = muzzleIndex + 1;
        this.bossShotIndex++;
        this.bossFLastWeapon = weapon.id;this.bossFOpenHold = .35;
        return { origin, target: playerPosition.clone(), speed: weapon.speed ?? this.projectileSpeed,
          damage: weapon.damage ?? this.damage, weaponId: weapon.id, projectileType: weapon.projectileType, sourceEnemyType: 'bossF' };
      }
      if (this.type === BOSS_B_TYPE) {
        const muzzles = this.mesh.userData.muzzles || [];
        const muzzle = muzzles[this.bossShotIndex % muzzles.length];
        this.bossShotIndex += 1;
        const origin = muzzle
          ? muzzle.getWorldPosition(new THREE.Vector3())
          : this.mesh.position.clone().add(new THREE.Vector3(0, 3, 0));
        return {
          origin,
          target: playerPosition.clone(),
          speed: this.projectileSpeed,
          damage: this.damage,
        };
      }
      // Return projectile info
      return {
        origin: this.mesh.position.clone(),
        target: playerPosition.clone(),
        speed: this.projectileSpeed,
        damage: this.damage,
      };
    }

    return null;
  }

  dispose() {
    const geometries = new Set(), materials = new Set();
    this.mesh.traverse(child => {
      if (child.isMesh) {
        geometries.add(child.geometry);
        for (const material of Array.isArray(child.material) ? child.material : [child.material]) materials.add(material);
      }
    });
    geometries.forEach(geometry => geometry?.dispose());
    materials.forEach(material => material?.dispose());
    this.walker = null;
    this.weaponController = null;
    this.scene.remove(this.mesh);
  }
}
