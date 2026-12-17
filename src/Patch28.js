import { Game } from './Game.js';
import { Enemy } from './Enemy.js';
import { CONFIG } from './config.js';

// Rollback: remove the Patch28 import from main.js and rebuild/reload.
let damageGame = null;

function recordHeliResource(game, position) {
  // Share the street-object counter and feedback, without awarding street score
  // or changing the stage's street-object destruction statistics.
  game.destroyedObjectProgress += 1;
  game.help.recordStreetObjectDestroyed(position, game.difficulty);
  const every = CONFIG.missile.objectRewardEvery[game.difficulty];
  if (game.destroyedObjectProgress >= every) {
    const gained = Math.floor(game.destroyedObjectProgress / every);
    game.destroyedObjectProgress %= every;
    game.missileAmmo += gained;
    game.ui.updateMissileAmmo(game.missileAmmo, gained);
    game.help.notifyMissileReward(game.difficulty, gained);
    game.help.playMissileReward(gained, every, game.difficulty);
    game.help.flashMissileAmmo(gained, game.difficulty);
  }
}

const takeDamage = Enemy.prototype.takeDamage;
Enemy.prototype.takeDamage = function (...args) {
  const game = damageGame;
  const eligible = this.alive && this.type === 'heli'
    && game?.state === 'playing' && this.scene === game.scene;
  const result = takeDamage.apply(this, args);
  if (eligible && !this.alive) recordHeliResource(game, this.mesh.position);
  return result;
};

// Patch3's homing air missiles advance inside _updateMissiles. Damage and
// resource collection run inside the existing Patch23/24 tuning scopes, so
// resupply parts also apply to helicopters. Nested calls restore their owner.
for (const method of ['_handleShoot', '_updateMissiles', '_detonateMissile']) {
  const original = Game.prototype[method];
  Game.prototype[method] = function (...args) {
    const previous = damageGame;
    damageGame = this;
    try {
      return original.apply(this, args);
    } finally {
      damageGame = previous;
    }
  };
}
