// Patch33: load-analysis EASY variants.
// The wrapper is intentionally last so it also covers the optional encounter
// patches that replace EnemyManager._spawnEncounter for special stages.
import { EnemyManager } from './EnemyManager.js';
import { filterEncounterForMode } from './gameModes.js';

const spawnEncounter = EnemyManager.prototype._spawnEncounter;
EnemyManager.prototype._spawnEncounter = function (encounter, ...args) {
  const filtered = filterEncounterForMode(encounter, this.spawnMode);
  if (!filtered) return;
  return spawnEncounter.call(this, filtered, ...args);
};
