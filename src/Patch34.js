// Patch34: reduced infantry, travel combat, walk animation and delayed fire.
//
// Infantry A is the mobile variant and uses the stock projectile. Infantry B
// is the steady variant and fires the Patch22 high-speed projectile. Both
// variants start their first shot only after the player has been discovered.
// Route infantry are active while travelling between engagement points.
// Remove this module's import from main.js to roll back the changes.
import * as THREE from 'three';
import { Enemy } from './Enemy.js';
import { EnemyManager } from './EnemyManager.js';
import { HIGH_SPEED_PROJECTILE_TYPE, setHighSpeedFireMode } from './Patch22.js';

const INFANTRY_TYPE = 'ground';
const INFANTRY_A = 'mobile';
const INFANTRY_B = 'steady';
const INFANTRY_WALK = 'Walk';
const INFANTRY_SHOOT = 'Shoot';
const infantryStates = new WeakMap();
const infantrySource = Symbol('patch34-infantry-source');

function reducedInfantryCount(count) {
  return count > 0 ? Math.max(1, Math.round(count / 5)) : 0;
}

function reduceEncounterInfantry(encounter) {
  const composition = encounter.composition || [encounter.type || INFANTRY_TYPE];
  const count = Math.max(0, Math.trunc(encounter.count || composition.length));
  const types = Array.from({ length: count }, (_, index) => composition[index % composition.length]);
  const infantryCount = types.filter(type => type === INFANTRY_TYPE).length;
  if (!infantryCount) return { encounter, infantryCount: 0 };

  const keepInfantry = reducedInfantryCount(infantryCount);
  const nonInfantry = types.filter(type => type !== INFANTRY_TYPE);
  const reduced = {
    ...encounter,
    composition: [...nonInfantry, ...Array.from({ length: keepInfantry }, () => INFANTRY_TYPE)],
    count: nonInfantry.length + keepInfantry,
  };
  return { encounter: reduced, infantryCount: keepInfantry };
}

function removeExtraInfantry(manager, targetList, beforeEnemies, historyStart, keepCount) {
  const addedInfantry = targetList.filter(enemy =>
    !beforeEnemies.has(enemy) && enemy.type === INFANTRY_TYPE
  );
  if (addedInfantry.length <= keepCount) return;

  const removed = new Set(addedInfantry.slice(keepCount));
  for (const enemy of removed) {
    enemy.dispose();
    const index = manager.enemies.indexOf(enemy);
    if (index >= 0) manager.enemies.splice(index, 1);
    const targetIndex = targetList.indexOf(enemy);
    if (targetIndex >= 0) targetList.splice(targetIndex, 1);
  }

  // Keep the diagnostic spawn history consistent with the actual enemy list.
  const removedPositions = removed.map(enemy => enemy.mesh.position.clone());
  const history = manager.spawnHistory.slice(historyStart);
  const removedHistory = new Set();
  for (const position of removedPositions) {
    const entry = history.find(item => item.type === INFANTRY_TYPE && !removedHistory.has(item) &&
      item.position?.distanceTo(position) < 0.001);
    if (entry) removedHistory.add(entry);
  }
  if (removedHistory.size) manager.spawnHistory = manager.spawnHistory.filter(entry => !removedHistory.has(entry));
}

const spawnEncounter = EnemyManager.prototype._spawnEncounter;
EnemyManager.prototype._spawnEncounter = function (encounter, ...args) {
  const { encounter: reduced, infantryCount } = reduceEncounterInfantry(encounter);
  const targetList = args[3] || this.engagementEnemies;
  const beforeEnemies = new Set(this.enemies);
  const historyStart = this.spawnHistory.length;
  const result = spawnEncounter.call(this, reduced, ...args);

  // Patch19 creates ship/roof infantry directly instead of honoring the
  // composition count. Apply the same cap to those additions as well.
  const addedInfantry = targetList.filter(enemy =>
    !beforeEnemies.has(enemy) && enemy.type === INFANTRY_TYPE
  );
  const keepCount = infantryCount || (addedInfantry.length ? 1 : 0);
  removeExtraInfantry(this, targetList, beforeEnemies, historyStart, keepCount);

  // EnemyManager marks route infantry passive so they do not interfere with
  // encounters. Patch34 makes them active during the travel segments; the
  // manager's existing activeRequireClear gate still suppresses them once the
  // player reaches an engagement point.
  for (const enemy of targetList) {
    if (!beforeEnemies.has(enemy) && enemy.type === INFANTRY_TYPE && enemy.isRouteEnemy) {
      enemy.isPassive = false;
    }
  }
  return result;
};

function activateTravelInfantry(manager) {
  for (const enemy of manager.routeEnemies || []) {
    if (enemy.type === INFANTRY_TYPE && enemy.alive && !enemy.markedForRemoval) {
      enemy.isPassive = false;
    }
  }
}

function stateFor(enemy) {
  let state = infantryStates.get(enemy);
  if (!state) {
    state = {
      discovered: false,
      elapsed: 0,
      delay: enemy.variant === INFANTRY_A ? 1 : 3,
    };
    infantryStates.set(enemy, state);
  }
  return state;
}

const canEnemyAttack = EnemyManager.prototype._canEnemyAttack;
EnemyManager.prototype._canEnemyAttack = function (enemy, playerPosition, camera) {
  const allowed = canEnemyAttack.call(this, enemy, playerPosition, camera);
  if (enemy?.type === INFANTRY_TYPE && enemy.alive && !enemy.isPassive && allowed) {
    const state = stateFor(enemy);
    if (!state.discovered) {
      state.discovered = true;
      // Patch22's periodic substitution is disabled for infantry. Patch34
      // assigns the projectile explicitly when the manager emits the shot.
      setHighSpeedFireMode(enemy, 'off');
    }
  }
  return allowed;
};

// Enemy.update is wrapped below and suppresses the attack call until the
// discovery delay expires. Prime discovery before that wrapper runs; calling
// the existing visibility test here keeps its range and cover rules intact.
const updateManager = EnemyManager.prototype.update;
EnemyManager.prototype.update = function (dt, playerPosition, camera = null) {
  activateTravelInfantry(this);
  if (playerPosition) {
    for (const enemy of this.enemies) {
      if (enemy.type === INFANTRY_TYPE && enemy.alive && !enemy.isPassive &&
          !stateFor(enemy).discovered) this._canEnemyAttack(enemy, playerPosition, camera);
    }
  }
  return updateManager.call(this, dt, playerPosition, camera);
};

function playInfantryAction(enemy, name, loop) {
  const state = enemy.patchInfantryAnimation;
  if (!state || state.name === name && state.action?.isRunning()) return;
  const action = state.actions.get(name);
  if (!action) return;
  for (const candidate of state.actions.values()) {
    if (candidate !== action) candidate.stop();
  }
  action.reset();
  action.setLoop(loop, loop === THREE.LoopOnce ? 1 : Infinity);
  action.clampWhenFinished = loop === THREE.LoopOnce;
  action.play();
  state.name = name;
  state.action = action;
}

function keepInfantryWalking(enemy, attack) {
  const state = enemy.patchInfantryAnimation;
  if (!state || !enemy.alive || attack || state.name === INFANTRY_SHOOT) return;
  playInfantryAction(enemy, INFANTRY_WALK, THREE.LoopRepeat);
}

const updateEnemy = Enemy.prototype.update;
Enemy.prototype.update = function (dt, playerPosition, camera = null) {
  if (this.type !== INFANTRY_TYPE || !this.alive || this.markedForRemoval) {
    return updateEnemy.call(this, dt, playerPosition, camera);
  }

  const state = stateFor(this);
  if (!state.discovered) {
    // Do not let the normal attack clock produce and discard a shot before
    // the manager has confirmed that the player is visible and in range.
    const idle = updateEnemy.call(this, dt, null, camera);
    keepInfantryWalking(this, idle);
    return idle;
  }

  if (!(dt > 0)) return null;
  state.elapsed += dt;
  if (state.elapsed < state.delay) {
    const delayed = updateEnemy.call(this, dt, null, camera);
    keepInfantryWalking(this, delayed);
    return delayed;
  }

  const attack = updateEnemy.call(this, dt, playerPosition, camera);
  for (const shot of attack?.shots ?? (attack ? [attack] : [])) shot[infantrySource] = this;
  keepInfantryWalking(this, attack);
  return attack;
};

// Patch22 wraps this method to implement its warning/periodic substitution.
// Passing a symbol-free copy makes that wrapper take its stock path; Patch34
// then selects exactly one recipe for the infantry variant.
const createProjectile = EnemyManager.prototype._createProjectile;
EnemyManager.prototype._createProjectile = function (attack) {
  const enemy = attack?.[infantrySource];
  if (!enemy || enemy.type !== INFANTRY_TYPE || attack.loadoutControlled) return createProjectile.call(this, attack);

  const selected = { ...attack };
  for (const key of Reflect.ownKeys(selected)) if (typeof key === 'symbol') delete selected[key];
  if (enemy.variant === INFANTRY_B) selected.projectileType = HIGH_SPEED_PROJECTILE_TYPE;
  else delete selected.projectileType;
  return createProjectile.call(this, selected);
};

const disposeEnemy = Enemy.prototype.dispose;
Enemy.prototype.dispose = function (...args) {
  infantryStates.delete(this);
  return disposeEnemy.apply(this, args);
};

