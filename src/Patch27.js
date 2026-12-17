import { Game } from './Game.js';
import { UI } from './UI.js';

// Rollback: remove the Patch27 import from main.js and rebuild/reload.
const updatingGames = new WeakMap();
const update = Game.prototype._update;
Game.prototype._update = function (...args) {
  updatingGames.set(this.ui, this);
  try {
    return update.apply(this, args);
  } finally {
    updatingGames.delete(this.ui);
  }
};

const updateMarkers = UI.prototype.updateMarkers;
UI.prototype.updateMarkers = function (enemies, camera, ...args) {
  const game = updatingGames.get(this);
  // Use encounter state rather than smoothed speed: arrival must restore
  // infantry markers immediately, and departure must remove existing ones.
  const traveling = game && !game.enemyManager.hasActiveEnemies();
  const visibleEnemies = traveling
    ? enemies.filter(({ enemy }) => enemy.type !== 'ground')
    : enemies;
  return updateMarkers.call(this, visibleEnemies, camera, ...args);
};
