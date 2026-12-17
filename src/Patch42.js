// Patch42: allow route tanks to fire on HARD and HELL.
//
// Patch35 replaces route infantry with tanks and intentionally carries over
// the infantry's passive travel flag. Keep EASY and TUTORIAL unchanged, but
// clear that flag for ordinary route tanks on the two higher difficulties.
// The update hook also covers route enemies created by special stage-specific
// spawn paths after the normal _spawnEncounter chain has returned.
import { EnemyManager } from './EnemyManager.js';

const ACTIVE_DIFFICULTIES = new Set(['hard', 'hell']);

function activateRouteTanks(manager) {
  if (!ACTIVE_DIFFICULTIES.has(manager.difficulty)) return;

  for (const enemy of manager.routeEnemies || []) {
    if (enemy?.alive && enemy.isRouteEnemy && enemy.type === 'tank') {
      enemy.isPassive = false;
    }
  }
}

const updateManager = EnemyManager.prototype.update;
EnemyManager.prototype.update = function (...args) {
  activateRouteTanks(this);
  return updateManager.apply(this, args);
};

if (typeof window !== 'undefined') {
  window.PATCH42_HARD_ROUTE_TANKS_FIRE = true;
}
