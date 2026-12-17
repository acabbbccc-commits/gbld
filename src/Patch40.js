// Patch40: keep instanced helicopters eligible for air-missile lock-on.
//
// Patch39 hides each logical helicopter mesh after copying it into an
// InstancedMesh. Patch3 intentionally ignores invisible meshes both when it
// builds the lock-on snapshot and while it processes each timed lock. Keep
// only the logical roots exposed for the complete missile-update call;
// rendering remains owned by Patch39's instance batches.
import { Game } from './Game.js';

const updateMissiles = Game.prototype._updateMissiles;

Game.prototype._updateMissiles = function (...args) {
  const restored = [];
  for (const enemy of this.enemyManager?.enemies || []) {
    if (enemy.type !== 'heli' || !enemy.patch39BatchRoot || enemy.mesh?.visible) continue;
    restored.push(enemy.mesh);
    enemy.mesh.visible = true;
  }

  try {
    return updateMissiles.apply(this, args);
  } finally {
    for (const mesh of restored) mesh.visible = false;
  }
};

if (typeof window !== 'undefined') window.PATCH40_HELI_LOCKON = true;
