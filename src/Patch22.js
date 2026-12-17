import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Enemy } from './Enemy.js';
import { EnemyManager } from './EnemyManager.js';
import { UI } from './UI.js';
import { registerEnemyProjectileType } from './EnemyProjectileTypes.js';

// Rollback: remove ONLY the Patch22 import from main.js, then reload/rebuild.
// The recipe, model, per-enemy cadence, warning and extension API live here.
export const HIGH_SPEED_PROJECTILE_TYPE = 'enemy-high-speed';
export const HIGH_SPEED_SETTINGS = Object.freeze({ every: 5, shotsPerCycle: 2, speedMultiplier: 5,
  damage: 5, warningSeconds: 2, blinkSeconds: 0.18 });
const sourceEnemy = Symbol('patch22-source-enemy');
const states = new WeakMap();
const geometries = new WeakMap();
const assignments = new WeakMap();
let activeManager = null;

function stateFor(enemy) {
  let state = states.get(enemy);
  if (!state) {
    state = { count: 0, time: 0, alertStarted: null, queue: [], marker: null, warnedBursts: new WeakSet() };
    states.set(enemy, state);
  }
  return state;
}

// Future loadouts: setHighSpeedFireMode(enemy, 'only') for an exclusive shooter;
// 'periodic' restores 3 normal / 2 fast per 5 shots, 'off' disables automatic substitution.
// Boss mounts also accept HIGH_SPEED_PROJECTILE_TYPE through their existing
// setWeaponProjectileType / setWeaponProjectile methods. No CONFIG edits.
export function setHighSpeedFireMode(enemy, mode = 'periodic') {
  if (!['periodic', 'only', 'off'].includes(mode)) throw new Error(`Unknown high-speed fire mode: ${mode}`);
  assignments.set(enemy, mode);
  const state = stateFor(enemy);
  state.alertStarted = null;
  syncMarker(state);
}

export function getHighSpeedFireState(enemy) {
  const state = states.get(enemy);
  return { fired: state?.count ?? 0, pending: state?.queue.length ?? 0,
    warning: Boolean(enemy.alive && !enemy.markedForRemoval && state?.alertStarted != null),
    warningElapsed: state?.alertStarted == null ? 0 : state.time - state.alertStarted };
}

function createHighSpeedGeometry() {
  const parts = [];
  function add(geometry, color, z = 0, rotationX = 0, rotationZ = 0) {
    geometry.rotateX(rotationX);
    geometry.rotateZ(rotationZ);
    geometry.translate(0, 0, z);
    if (geometry.index) {
      const indexed = geometry;
      geometry = indexed.toNonIndexed();
      indexed.dispose();
    }
    const tint = new THREE.Color(color);
    const colors = new Float32Array(geometry.attributes.position.count * 3);
    for (let i = 0; i < colors.length; i += 3) tint.toArray(colors, i);
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(geometry);
  }
  // Silver spearhead, cobalt barrel and diagonal swept fins: one low-poly mesh,
  // one draw call, no external assets. Same 2.4 x 2.4 x 3.2 envelope as Patch11.
  add(new THREE.CylinderGeometry(0.3, 0.42, 1.65, 8), 0x167bea, -0.05, Math.PI / 2);
  add(new THREE.ConeGeometry(0.3, 1.15, 4), 0xdceaff, 1.225, Math.PI / 2, Math.PI / 4);
  add(new THREE.CylinderGeometry(0.43, 0.43, 0.16, 8), 0x65dbff, 0.55, Math.PI / 2);
  const fin = () => {
    const shape = new THREE.Shape();
    shape.moveTo(-1.2, -1.05); shape.lineTo(-0.3, 0.2); shape.lineTo(0.3, 0.2);
    shape.lineTo(1.2, -1.05); shape.lineTo(0.3, -0.8); shape.lineTo(-0.3, -0.8);
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.1, bevelEnabled: false });
    geometry.translate(0, 0, -0.05);
    geometry.rotateX(Math.PI / 2);
    return geometry;
  };
  add(fin(), 0x91aec8, 0, 0, Math.PI / 4);
  add(fin(), 0x91aec8, 0, 0, -Math.PI / 4);
  add(new THREE.CylinderGeometry(0.3, 0.3, 0.35, 8), 0x50e5ff, -1.225, Math.PI / 2);
  const geometry = mergeGeometries(parts, false);
  parts.forEach(part => part.dispose());
  geometry.computeBoundingBox();
  const size = geometry.boundingBox.getSize(new THREE.Vector3());
  const center = geometry.boundingBox.getCenter(new THREE.Vector3());
  geometry.translate(-center.x, -center.y, -center.z);
  geometry.scale(2.4 / size.x, 2.4 / size.y, 3.2 / size.z);
  geometry.translate(0, 0, 0.2);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

registerEnemyProjectileType(HIGH_SPEED_PROJECTILE_TYPE, {
  speedMultiplier: HIGH_SPEED_SETTINGS.speedMultiplier,
  createMesh(attack, manager) {
    let geometry = geometries.get(manager);
    if (!geometry) { geometry = createHighSpeedGeometry(); geometries.set(manager, geometry); }
    return new THREE.Mesh(geometry, new THREE.MeshPhongMaterial({ vertexColors: true,
      flatShading: true, shininess: 65, emissive: 0x03182d }));
  },
  configureProjectile(projectile, { attack }) {
    projectile.damage = HIGH_SPEED_SETTINGS.damage; // Also 5 for a boss whose stock damage is 2.
    projectile.mesh.name = 'patch22-high-speed-projectile';
    // Patch11's micro-drones bypass its 0.6 stock missile speed factor.
    // A converted drone therefore needs the same bypass to stay exactly 5x.
    if (attack.patch22OriginalType === 'micro-drone' && projectile.patch11) projectile.velocity.multiplyScalar(1 / 0.6);
  },
});

function isPeriodicFast(state) {
  const { every, shotsPerCycle } = HIGH_SPEED_SETTINGS;
  // Space the two fast shots across each cycle (shots 3 and 5).
  return Math.floor((state.count + 1) * shotsPerCycle / every) >
    Math.floor(state.count * shotsPerCycle / every);
}

function isFast(enemy, state, attack) {
  if (attack.projectileType === HIGH_SPEED_PROJECTILE_TYPE) return true;
  if (enemy.type === 'bossE') return false;
  const mode = assignments.get(enemy) ?? 'periodic';
  return mode === 'only' ||
    (mode === 'periodic' && isPeriodicFast(state));
}

function needsWarning(state, attack) {
  return !attack.highSpeedBurst || !state.warnedBursts.has(attack.highSpeedBurst);
}

function nextWarningDelay(enemy, state) {
  if (enemy.type === 'bossE') return Infinity;
  const mode = assignments.get(enemy) ?? 'periodic';
  const automatic = mode === 'only' || (mode === 'periodic' && isPeriodicFast(state));
  if (enemy.weaponController) {
    const weapons = [...enemy.weaponController.weapons.values()].filter(weapon => weapon.config.enabled !== false &&
      (automatic || weapon.config.projectileType === HIGH_SPEED_PROJECTILE_TYPE));
    return Math.min(...weapons.map(weapon => weapon.timer));
  }
  const weapons = (enemy.bossEWeapons ?? enemy.bossFWeapons)?.filter(weapon => weapon.enabled !== false);
  const next = enemy.droneBurstRemaining > 0 ? enemy.activeDroneWeapon : weapons?.[enemy.bossShotIndex % weapons.length];
  if (!automatic && next?.projectileType !== HIGH_SPEED_PROJECTILE_TYPE) return Infinity;
  return enemy.droneBurstRemaining > 0 ? enemy.droneBurstTimer : enemy.attackTimer;
}

function syncMarker(state) {
  const warning = state.alertStarted !== null;
  state.marker?.classList.toggle('patch22-high-speed-alert', warning);
  if (warning) {
    const elapsed = state.time - state.alertStarted;
    const alpha = Math.floor((elapsed + 1e-8) / HIGH_SPEED_SETTINGS.blinkSeconds) % 2 === 0 ? '1' : '0.12';
    state.marker?.style.setProperty('--patch22-alert-alpha', alpha);
  } else state.marker?.style.removeProperty('--patch22-alert-alpha');
}

function stopWarning(state) { state.alertStarted = null; syncMarker(state); }

const updateEnemy = Enemy.prototype.update;
Enemy.prototype.update = function (dt, playerPosition, camera = null) {
  // Boss E's drones never use automatic substitution. Explicit bullet patterns
  // can still use the same warning clock and queue as other bosses.
  const state = stateFor(this);
  if (!this.alive || this.markedForRemoval) {
    state.queue.length = 0; stopWarning(state);
    return updateEnemy.call(this, dt, playerPosition, camera);
  }
  if (!(dt > 0)) return null; // No countdown, blink or shot during pause.
  const canFire = !this.isPassive && playerPosition &&
    (!activeManager || activeManager._canEnemyAttack(this, playerPosition, camera));
  if (canFire) {
    state.time += dt;
    if (!state.queue.length && state.alertStarted === null) {
      const delay = nextWarningDelay(this, state);
      if (delay - dt <= HIGH_SPEED_SETTINGS.warningSeconds) {
        const warningTime = Math.min(dt, Math.max(0, HIGH_SPEED_SETTINGS.warningSeconds - (delay - dt)));
        state.alertStarted = state.time - warningTime;
      }
    }
  } else stopWarning(state);
  // Pending shots hold only the attack clock; enemy movement/animation continues.
  const passive = this.isPassive;
  if (state.queue.length) this.isPassive = true;
  let attack;
  try { attack = updateEnemy.call(this, dt, playerPosition, camera); }
  finally { this.isPassive = passive; }
  syncMarker(state);
  if (attack) for (const shot of attack.shots ?? [attack]) shot[sourceEnemy] = this;
  return attack;
};

function queueShot(enemy, state, attack) {
  enemy.mesh.updateWorldMatrix(true, false);
  state.queue.push({ attack: { ...attack }, localOrigin: enemy.mesh.worldToLocal(attack.origin.clone()) });
}

const createProjectile = EnemyManager.prototype._createProjectile;
function emit(manager, enemy, state, attack) {
  const fast = isFast(enemy, state, attack);
  const selected = fast ? { ...attack, projectileType: HIGH_SPEED_PROJECTILE_TYPE,
    patch22OriginalType: attack.patch22OriginalType ?? attack.projectileType } : attack;
  const projectile = createProjectile.call(manager, selected);
  if (projectile) {
    state.count += 1; // Count actual spawns, never blocked AI attempts or drone-cap failures.
    if (fast) stopWarning(state);
    if (fast && attack.highSpeedBurst) state.warnedBursts.add(attack.highSpeedBurst);
  }
  return projectile;
}

EnemyManager.prototype._createProjectile = function (attack) {
  const enemy = attack[sourceEnemy];
  if (!enemy || ((enemy.type === 'bossE' || attack.sourceEnemyType === 'bossE') &&
      attack.projectileType !== HIGH_SPEED_PROJECTILE_TYPE)) return createProjectile.call(this, attack);
  const state = stateFor(enemy);
  if (state.queue.length) { queueShot(enemy, state, attack); return null; }
  if (isFast(enemy, state, attack) && needsWarning(state, attack)) {
    state.alertStarted ??= state.time;
    if (state.time - state.alertStarted + 1e-8 < HIGH_SPEED_SETTINGS.warningSeconds) {
      queueShot(enemy, state, attack); syncMarker(state); return null;
    }
  }
  const projectile = emit(this, enemy, state, attack);
  if (projectile && state.alertStarted === null && nextWarningDelay(enemy, state) <= HIGH_SPEED_SETTINGS.warningSeconds &&
      projectile.projectileType !== HIGH_SPEED_PROJECTILE_TYPE) {
    state.alertStarted = state.time;
    syncMarker(state);
  }
  return projectile;
};

const updateManager = EnemyManager.prototype.update;
EnemyManager.prototype.update = function (dt, playerPosition, camera = null) {
  const previousManager = activeManager;
  activeManager = this;
  try { updateManager.call(this, dt, playerPosition, camera); }
  finally { activeManager = previousManager; }
  if (!(dt > 0)) return;
  for (const enemy of this.enemies) {
    const state = states.get(enemy);
    if (!state?.queue.length || !enemy.alive || enemy.markedForRemoval || enemy.isPassive ||
        !playerPosition || !this._canEnemyAttack(enemy, playerPosition, camera)) continue;
    while (state.queue.length) {
      const pending = state.queue[0];
      const fast = isFast(enemy, state, pending.attack);
      if (fast && needsWarning(state, pending.attack)) {
        state.alertStarted ??= state.time;
        if (state.time - state.alertStarted + 1e-8 < HIGH_SPEED_SETTINGS.warningSeconds) { syncMarker(state); break; }
      }
      enemy.mesh.updateWorldMatrix(true, false);
      const attack = { ...pending.attack, origin: enemy.mesh.localToWorld(pending.localOrigin.clone()),
        target: playerPosition.clone() }; // Aim/muzzle follow the living enemy during warning.
      state.queue.shift();
      const projectile = emit(this, enemy, state, attack);
      if (fast && projectile) break; // Clear the blue ring on the firing frame.
    }
  }
};

const updateMarkers = UI.prototype.updateMarkers;
UI.prototype.updateMarkers = function (...args) {
  const result = updateMarkers.apply(this, args);
  for (const [enemy, marker] of this.markers) {
    const state = stateFor(enemy);
    state.marker = marker;
    if (!enemy.alive || enemy.markedForRemoval || enemy.isPassive) stopWarning(state);
    syncMarker(state);
  }
  return result;
};

const disposeEnemy = Enemy.prototype.dispose;
Enemy.prototype.dispose = function (...args) {
  const state = states.get(this);
  if (state) { state.queue.length = 0; stopWarning(state); }
  states.delete(this); assignments.delete(this);
  return disposeEnemy.apply(this, args);
};

const resetManager = EnemyManager.prototype.reset;
EnemyManager.prototype.reset = function (...args) {
  const result = resetManager.apply(this, args);
  geometries.get(this)?.dispose(); geometries.delete(this);
  return result;
};

// Only the OUTER ring changes, including Patch3's yellow lock marker. The core,
// visibility settings, range and screen projection remain owned by existing UI.
// Blink is driven by simulation time so pause and hit-stop freeze its phase.
if (typeof document !== 'undefined') {
  const style = document.createElement('style');
  style.id = 'patch22-high-speed-style';
  style.textContent = `.enemy-marker.patch22-high-speed-alert,
    .enemy-marker.patch3-locked.patch22-high-speed-alert {
      border-color: rgba(35, 135, 255, var(--patch22-alert-alpha, 1));
      box-shadow: 0 0 14px rgba(35, 135, 255, var(--patch22-alert-alpha, 1)),
        inset 0 0 10px rgba(35, 135, 255, var(--patch22-alert-alpha, 1));
    }`;
  document.head.appendChild(style);
}
