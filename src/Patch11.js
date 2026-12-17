import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Game } from './Game.js';
import { EnemyManager } from './EnemyManager.js';
import { Effects } from './Effects.js';
import { CONFIG } from './config.js';
import { getEnemyProjectileType, DEFAULT_ENEMY_PROJECTILE_TYPE } from './EnemyProjectileTypes.js';
import { customizeEnemyProjectile } from './EnemyProjectileCustomization.js';
import { MICRO_DRONE_TYPE, canSpawnMicroDrone, updateMicroDrone, syncMicroDroneInstances, disposeMicroDroneInstances } from './MicroDroneProjectiles.js';

// Rollback: remove only the Patch11 import in main.js, then rebuild/reload.
// Model, guidance, interception and blast changes are all contained here.
const SPEED_RATIO = 0.6;
const HIT_RADIUS = 1.8; // Original yellow sphere: 0.6. Also the blast radius.
const TURN_RESPONSE = 3;
const BOSS_TURN_RESPONSE = 10;
const LIFETIME = 12; // Allow the slower shots to cross an engagement field.
const FORWARD = new THREE.Vector3(0, 0, 1);
const states = new WeakMap();
const games = new WeakMap();

function stateFor(manager) {
  let state = states.get(manager);
  if (!state) {
    state = { geometry: null, material: null, flightList: null,
      frameRailPosition: null, stationary: false };
    states.set(manager, state);
  }
  return state;
}

function createModelGeometry() {
  const parts = [];
  function add(geometry, color, z, rotationX = 0, rotationZ = 0) {
    geometry.rotateX(rotationX);
    geometry.rotateZ(rotationZ);
    geometry.translate(0, 0, z);
    const tint = new THREE.Color(color);
    const colors = new Float32Array(geometry.attributes.position.count * 3);
    for (let i = 0; i < colors.length; i += 3) tint.toArray(colors, i);
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(geometry);
  }
  // Six-sided body/nose, crossed tail fins and a solid exhaust cap. One mesh,
  // one draw call, no texture, trail, extra light or external model file.
  add(new THREE.CylinderGeometry(0.45, 0.45, 1.8, 6), 0xe2ad35, 0, Math.PI / 2);
  add(new THREE.ConeGeometry(0.45, 0.9, 6), 0xf5efe0, 1.35, Math.PI / 2);
  add(new THREE.BoxGeometry(2.4, 0.12, 0.6), 0x596477, -0.65);
  add(new THREE.BoxGeometry(2.4, 0.12, 0.6), 0x596477, -0.65, 0, Math.PI / 2);
  add(new THREE.ConeGeometry(0.3, 0.5, 6), 0xff792b, -1.15, -Math.PI / 2);
  const geometry = mergeGeometries(parts, false);
  parts.forEach(part => part.dispose());
  geometry.computeBoundingSphere();
  return geometry;
}

EnemyManager.prototype._createProjectile = function (attack) {
  const projectileType = attack.projectileType || DEFAULT_ENEMY_PROJECTILE_TYPE;
  const profile = getEnemyProjectileType(projectileType);
  const state = stateFor(this);
  if (projectileType === MICRO_DRONE_TYPE && !canSpawnMicroDrone(state.flightList || this.enemyProjectiles)) return null;
  if (!state.geometry) {
    state.geometry = createModelGeometry();
    state.material = new THREE.MeshPhongMaterial({ vertexColors: true,
      flatShading: true, shininess: 35, emissive: 0x241500 });
  }
  // Keep the original material-disposal contract for boss cleanup and rockets.
  // Geometry is shared until manager.reset/dispose, materials belong to shots.
  const mesh = profile.createMesh ? profile.createMesh(attack, this)
    : new THREE.Mesh(state.geometry, state.material.clone());
  mesh.name = 'patch11-enemy-projectile';
  mesh.position.copy(attack.origin);
  const direction = new THREE.Vector3().subVectors(attack.target, attack.origin);
  if (direction.lengthSq() === 0) direction.copy(FORWARD);
  direction.normalize();
  mesh.quaternion.setFromUnitVectors(FORWARD, direction);
  this.scene.add(mesh);
  const ownerEncounter = attack.encounterIndex ?? this.currentSection;
  const bossShot = /^boss/i.test(attack.sourceEnemyType ?? '');
  const projectile = { mesh, velocity: direction.multiplyScalar(attack.speed * SPEED_RATIO * (profile.speedMultiplier ?? 1)),
    projectileType, weaponId: attack.weaponId ?? null,
    damage: attack.damage, elapsed: 0, ownerEncounter,
    patch11: { bossShot, seeking: profile.homing !== false && (bossShot || this.activeRequireClear || state.stationary),
      hitRadius: profile.hitRadius ?? HIT_RADIUS, lifetime: profile.lifetime ?? LIFETIME,
      turnResponse: profile.turnResponse ?? (bossShot ? BOSS_TURN_RESPONSE : TURN_RESPONSE),
      heldEncounter: this.activeRequireClear, encounter: this.encounterIndex,
      departed: ownerEncounter >= 0 && this.completedEncounters.has(ownerEncounter),
      previous: attack.origin.clone() } };
  customizeEnemyProjectile(this, projectile, attack, profile);
  (state.flightList || this.enemyProjectiles).push(projectile);
  return projectile;
};

function removeProjectile(manager, projectile) {
  const index = manager.enemyProjectiles.indexOf(projectile);
  if (index < 0) return;
  manager.scene.remove(projectile.mesh);
  projectile.mesh.material.dispose();
  manager.enemyProjectiles.splice(index, 1);
  if (projectile.microDrone) syncMicroDroneInstances(manager);
}

function releaseGuidance(manager, projectile) {
  const data = projectile.patch11;
  if (!data) return;
  if (projectile.microDrone) {
    if (projectile.ownerEncounter >= 0 && manager.completedEncounters.has(projectile.ownerEncounter)) data.departed = true;
    return;
  }
  const leftEncounter = data.heldEncounter &&
    (!manager.activeRequireClear || data.encounter !== manager.encounterIndex);
  const startedMoving = !data.bossShot && !manager.activeRequireClear && !stateFor(manager).stationary;
  if (data.seeking && (leftEncounter || startedMoving)) {
    data.seeking = false;
    // Departing shots retain their last heading, but cannot catch the player
    // during acceleration or regain a lock at the following encounter.
    data.departed = true;
  }
  if (projectile.ownerEncounter >= 0 && manager.completedEncounters.has(projectile.ownerEncounter)) {
    data.seeking = false;
    data.departed = true;
  }
}

const updateEnemies = EnemyManager.prototype.update;
EnemyManager.prototype.update = function (dt, playerPosition, camera = null) {
  const state = stateFor(this);
  const flights = this.enemyProjectiles;
  const player = games.get(this)?.player;
  // Use the physical rail position: Patch10 keeps public progress at 100%
  // throughout the boss chase. New shots can home once that chase stops too.
  state.stationary = Boolean(player && state.frameRailPosition &&
    player.railPosition.distanceToSquared(state.frameRailPosition) <= 1e-10);
  // Delegate enemy AI, attacks and encounter timeouts. Route newly fired shots
  // into flights so the original five-second ballistic loop sees an empty list.
  this.enemyProjectiles = [];
  state.flightList = flights;
  try {
    updateEnemies.call(this, dt, playerPosition, camera);
  } finally {
    this.enemyProjectiles = flights;
    state.flightList = null;
  }
  const desired = new THREE.Vector3();
  const frustum = new THREE.Frustum();
  if (camera) {
    camera.updateMatrixWorld(true);
    frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  }
  const outsideView = projectile => camera && !projectile.microDrone && !frustum.containsPoint(projectile.mesh.position);
  for (let i = flights.length - 1; i >= 0; i--) {
    const projectile = flights[i];
    // Retire unseen shots before guidance or damage; they must never return
    // from behind the camera or the edges of the screen.
    if (outsideView(projectile)) { removeProjectile(this, projectile); continue; }
    releaseGuidance(this, projectile); // Includes a timeout on this very frame.
    const data = projectile.patch11;
    data.previous.copy(projectile.mesh.position);
    if (projectile.microDrone) {
      const impacted = updateMicroDrone(projectile,dt,playerPosition,this);
      if (outsideView(projectile)) { removeProjectile(this, projectile); continue; }
      if (impacted || projectile.elapsed >= data.lifetime) {
        if (impacted) createSmallBlast(this,projectile);
        removeProjectile(this,projectile);
      }
      continue;
    }
    if (data.seeking && playerPosition && dt > 0) {
      desired.subVectors(playerPosition, projectile.mesh.position);
      const speed = projectile.velocity.length();
      if (desired.lengthSq() > 1e-8 && speed > 0) {
        desired.normalize().multiplyScalar(speed);
        projectile.velocity.lerp(desired, 1 - Math.exp(-data.turnResponse * dt));
        if (projectile.velocity.lengthSq() < 1e-8) projectile.velocity.copy(desired);
        projectile.velocity.setLength(speed);
      }
    }
    projectile.mesh.position.addScaledVector(projectile.velocity, dt);
    projectile.elapsed += dt;
    if (projectile.velocity.lengthSq() > 0) {
      desired.copy(projectile.velocity).normalize();
      projectile.mesh.quaternion.setFromUnitVectors(FORWARD, desired);
    }
    if (outsideView(projectile) || projectile.elapsed >= data.lifetime) removeProjectile(this, projectile);
  }
  syncMicroDroneInstances(this);
};

EnemyManager.prototype.checkPlayerHit = function (playerPosition, radius = 3) {
  const segment = new THREE.Line3();
  const nearest = new THREE.Vector3();
  for (let i = this.enemyProjectiles.length - 1; i >= 0; i--) {
    const projectile = this.enemyProjectiles[i];
    releaseGuidance(this, projectile);
    if (projectile.patch11.departed) continue;
    segment.set(projectile.patch11.previous, projectile.mesh.position);
    if (segment.start.distanceToSquared(segment.end) < 1e-12) nearest.copy(segment.end);
    else segment.closestPointToPoint(playerPosition, true, nearest);
    const collisionRadius = radius + (projectile.microDrone ? 0.825 : 0);
    if (nearest.distanceToSquared(playerPosition) < collisionRadius * collisionRadius) {
      removeProjectile(this, projectile);
      if (projectile.microDrone) createSmallBlast(this,projectile);
      return projectile.damage;
    }
  }
  return 0;
};

function projectileHit(manager, raycaster) {
  let nearest = null;
  const sphere = new THREE.Sphere(undefined, HIT_RADIUS);
  for (const projectile of manager.enemyProjectiles) {
    sphere.radius = projectile.patch11?.hitRadius ?? HIT_RADIUS;
    sphere.center.copy(projectile.mesh.position);
    const point = sphere.containsPoint(raycaster.ray.origin) ? raycaster.ray.origin.clone()
      : raycaster.ray.intersectSphere(sphere, new THREE.Vector3());
    if (!point) continue;
    const distance = point.distanceTo(raycaster.ray.origin);
    if (distance <= CONFIG.weapon.maxRange && (!nearest || distance < nearest.distance)) {
      nearest = { projectile, point, distance };
    }
  }
  return nearest;
}

function createSmallBlast(manager, projectile) {
  games.get(manager)?.effects.createExplosion(projectile.mesh.position.clone(),
    (projectile.patch11?.hitRadius ?? HIT_RADIUS) / Effects.getExplosionMaxRadius(1), { simple: true });
}

EnemyManager.prototype.raycastProjectile = function (raycaster) {
  const hit = projectileHit(this, raycaster);
  if (!hit) return null;
  removeProjectile(this, hit.projectile);
  createSmallBlast(this, hit.projectile);
  return { point: hit.point, distance: hit.distance };
};

// Bind the existing Effects instance without changing Game's constructor.
for (const name of ['_startGame', '_update']) {
  const original = Game.prototype[name];
  Game.prototype[name] = function (...args) {
    games.set(this.enemyManager, this);
    if (name === '_update') {
      stateFor(this.enemyManager).frameRailPosition = this.player.railPosition.clone();
    }
    return original.apply(this, args);
  };
}

const shoot = Game.prototype._handleShoot;
Game.prototype._handleShoot = function (...args) {
  games.set(this.enemyManager, this);
  const raycaster = this.player.raycaster;
  const hit = projectileHit(this.enemyManager, raycaster);
  if (hit) {
    // The base gun checks enemies/scenery before bullets regardless of distance.
    // Intercept a nearer bullet, while still respecting solid cover in front.
    let blockerDistance = Math.min(this.enemyManager.raycastEnemy(raycaster)?.distance ?? Infinity,
      this.stage.raycastBuilding(raycaster)?.distance ?? Infinity);
    for (const prop of this.stage.destructibles) {
      if (prop.hp <= 0) continue;
      const propHit = raycaster.intersectObject(prop.group, true)[0];
      if (propHit) blockerDistance = Math.min(blockerDistance, propHit.distance);
    }
    if (hit.distance < blockerDistance) {
      this.player.fire();
      this.audio.playShoot();
      const muzzle = this.player.getMuzzleWorldPosition();
      this.effects.createMuzzleFlash(muzzle);
      this.effects.triggerShake(CONFIG.effects.cameraShakeIntensity);
      this.ui.recoilCrosshair();
      this.effects.createTracer(muzzle, hit.point);
      removeProjectile(this.enemyManager, hit.projectile);
      createSmallBlast(this.enemyManager, hit.projectile);
      this.player.addScore(10);
      this.audio.playExplosion();
      return;
    }
  }
  return shoot.apply(this, args);
};

const detonateRocket = Game.prototype._detonateMissile;
Game.prototype._detonateMissile = function (...args) {
  games.set(this.enemyManager, this);
  const flights = [...this.enemyManager.enemyProjectiles];
  const result = detonateRocket.apply(this, args);
  syncMicroDroneInstances(this.enemyManager);
  for (const projectile of flights) {
    if (!this.enemyManager.enemyProjectiles.includes(projectile)) createSmallBlast(this.enemyManager, projectile);
  }
  return result;
};

const resetManager = EnemyManager.prototype.reset;
EnemyManager.prototype.reset = function (...args) {
  const result = resetManager.apply(this, args);
  disposeMicroDroneInstances(this);
  const state = states.get(this);
  state?.geometry?.dispose();
  state?.material?.dispose();
  states.delete(this);
  return result;
};
