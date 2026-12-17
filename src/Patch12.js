import { Enemy } from './Enemy.js';
import { CONFIG } from './config.js';
import { EnemyAttackPattern } from './EnemyAttackPattern.js';

// Rollback: remove only the Patch12 import in main.js, then rebuild/reload.
// Patch2 still handles each shot's muzzle, aim and cannon recoil; the manager
// keeps its existing projectile behavior, with or without Patch11.
const attacks = new WeakMap();

const updateEnemy = Enemy.prototype.update;
Enemy.prototype.update = function (dt, playerPosition, camera = null) {
  const definition = this.attackPattern === undefined
    ? CONFIG.enemyAttackPatterns[this.type] : this.attackPattern;
  if (!definition || !this.alive || this.markedForRemoval) {
    attacks.delete(this);
    return updateEnemy.call(this, dt, playerPosition, camera);
  }
  // Use game time, so pauses/hit stops never advance or fire a pending burst.
  if (!(dt > 0)) return null;

  let state = attacks.get(this);
  if (!state || state.definition !== definition) {
    state = { definition, pattern: new EnemyAttackPattern(definition) };
    attacks.set(this, state);
  }

  const attack = updateEnemy.call(this, dt, playerPosition, camera);
  // Independent weapon batches and drone swarms own their own cooldowns.
  // Their controllers can reuse EnemyAttackPattern per weapon when needed.
  if (!attack || attack.shots) return attack;

  // Only the gaps inside a burst are shortened. Its final shot retains the
  // normal cooldown chosen by Enemy.update, including endpoint acceleration.
  const interval = state.pattern.afterShot();
  if (interval !== null) this.attackTimer = interval;
  return attack;
};
