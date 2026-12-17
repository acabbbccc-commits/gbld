// Patch39: batch regular helicopters and tanks with THREE.InstancedMesh.
//
// Rollback: remove the single Patch39 import from main.js and rebuild.
// The Enemy instances remain the authoritative gameplay objects. This patch
// only hides their renderable child meshes and mirrors their world matrices to
// shared InstancedMesh batches, so hit tests, movement, attacks, scores and
// existing death handling continue to use the original Enemy/EnemyManager
// paths.
import * as THREE from 'three';
import { Enemy } from './Enemy.js';
import { EnemyManager } from './EnemyManager.js';

const BATCHED_TYPES = new Set(['heli', 'tank']);
const INITIAL_CAPACITY = 16;
const GROWTH_FACTOR = 2;
const states = new WeakMap();

function resourceId(value) {
  return value?.uuid || '';
}

// Patch30 and Patch38 clone materials per enemy. Use material properties rather
// than material.uuid so those otherwise-identical clones still share a batch.
function materialKey(material) {
  const color = material?.color?.getHex?.() ?? 0xffffff;
  const emissive = material?.emissive?.getHex?.() ?? 0;
  const emissiveIntensity = material?.emissiveIntensity ?? 1;
  return [
    material?.type || 'Material', color, emissive, emissiveIntensity,
    material?.roughness ?? '', material?.metalness ?? '', material?.shininess ?? '',
    material?.opacity ?? 1, material?.transparent ? 1 : 0,
    material?.alphaTest ?? 0, material?.side ?? THREE.FrontSide,
    material?.vertexColors ? 1 : 0, resourceId(material?.map),
    resourceId(material?.normalMap), resourceId(material?.roughnessMap),
    resourceId(material?.metalnessMap), resourceId(material?.emissiveMap),
  ].join(':');
}

function collectParts(root) {
  const parts = [];
  let unsupported = false;
  root.traverse(part => {
    if (!part.isMesh) return;
    // InstancedMesh cannot reproduce skinning or morph targets by copying one
    // root matrix. Keep the complete source model visible in that uncommon
    // case instead of producing an incomplete visual.
    if (part.isSkinnedMesh || part.morphTargetInfluences || part.morphAttributes) {
      unsupported = true;
      return;
    }
    if (!part.geometry || Array.isArray(part.material) || !part.material) {
      unsupported = true;
      return;
    }
    parts.push(part);
  });
  return unsupported || !parts.length ? null : parts;
}

class Batch {
  constructor(state, key, source) {
    this.state = state;
    this.key = key;
    this.geometry = source.geometry;
    this.material = state.materialFor(source.material);
    this.records = [];
    this.mesh = null;
    this.replaceMesh(INITIAL_CAPACITY);
  }

  replaceMesh(capacity) {
    const old = this.mesh;
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, capacity);
    mesh.name = `Patch39-${this.state.type}-batch-${this.state.batches.size}`;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.matrixAutoUpdate = false;
    mesh.count = this.records.length;
    for (let index = 0; index < this.records.length; index++) {
      mesh.setMatrixAt(index, this.records[index].matrix);
    }
    this.mesh = mesh;
    this.state.scene.add(mesh);
    old?.removeFromParent();
    old?.dispose();
  }

  add(record) {
    if (this.records.length >= this.mesh.instanceMatrix.count) {
      this.replaceMesh(Math.max(INITIAL_CAPACITY, this.mesh.instanceMatrix.count * GROWTH_FACTOR));
    }
    record.index = this.records.length;
    this.records.push(record);
    this.mesh.setMatrixAt(record.index, record.matrix);
    this.mesh.count = this.records.length;
    this.mesh.visible = true;
    return record;
  }

  remove(record) {
    const index = record.index;
    if (index < 0 || this.records[index] !== record) return;
    const lastIndex = this.records.length - 1;
    const last = this.records[lastIndex];
    if (index !== lastIndex) {
      this.records[index] = last;
      last.index = index;
      this.mesh.setMatrixAt(index, last.matrix);
    }
    this.records.pop();
    record.index = -1;
    this.mesh.count = this.records.length;
    this.mesh.visible = this.records.length > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  sync() {
    if (!this.records.length) return;
    for (const record of this.records) this.mesh.setMatrixAt(record.index, record.source.matrixWorld);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.dispose();
  }
}

class EnemyInstanceState {
  constructor(scene, type) {
    this.scene = scene;
    this.type = type;
    this.batches = new Map();
    this.materials = new Map();
    this.enemies = new Map();
  }

  materialFor(source) {
    const key = materialKey(source);
    let material = this.materials.get(key);
    if (!material) {
      material = source.clone();
      this.materials.set(key, material);
    }
    return material;
  }

  eligible(enemy) {
    return BATCHED_TYPES.has(enemy?.type) && !enemy.patch19Ship && !enemy.patch19Platform;
  }

  register(enemy) {
    if (!this.eligible(enemy) || !enemy.mesh) return false;
    const root = enemy.mesh;
    const current = this.enemies.get(enemy);
    if (current?.root === root) return Boolean(current.entries.length);
    if (current) this.release(enemy, false);

    const parts = collectParts(root);
    if (!parts) {
      root.visible = true;
      return false;
    }

    root.updateMatrixWorld(true);
    const entries = [];
    for (const source of parts) {
      const key = `${source.geometry.uuid}|${materialKey(source.material)}`;
      let batch = this.batches.get(key);
      if (!batch) {
        batch = new Batch(this, key, source);
        this.batches.set(key, batch);
      }
      const record = { enemy, source, index: -1, matrix: source.matrixWorld.clone() };
      batch.add(record);
      entries.push({ batch, record });
    }
    this.enemies.set(enemy, { root, entries });
    enemy.patch39BatchRoot = root;
    root.visible = false;
    this.syncEnemy(enemy);
    return true;
  }

  syncEnemy(enemy) {
    const state = this.enemies.get(enemy);
    if (!state) return;
    if (state.root !== enemy.mesh) {
      if (enemy.alive) this.register(enemy);
      else this.release(enemy, true);
      return;
    }
    enemy.mesh.updateMatrixWorld(true);
    for (const { batch, record } of state.entries) {
      if (!record.source.parent) {
        this.release(enemy, true);
        return;
      }
      record.matrix.copy(record.source.matrixWorld);
      batch.mesh.setMatrixAt(record.index, record.matrix);
      batch.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  sync() {
    for (const enemy of [...this.enemies.keys()]) {
      if (!enemy.alive && enemy.mesh?.userData?.patch8WreckType) {
        this.release(enemy, true);
        enemy.patch39Detached = true;
        continue;
      }
      this.syncEnemy(enemy);
    }
  }

  release(enemy, showRoot) {
    const state = this.enemies.get(enemy);
    if (!state) return;
    for (const { batch, record } of state.entries) batch.remove(record);
    this.enemies.delete(enemy);
    delete enemy.patch39BatchRoot;
    if (showRoot && state.root) state.root.visible = true;
  }

  handleDeath(enemy) {
    const state = this.enemies.get(enemy);
    if (!state) return;
    // Patch8 replaces primitive fallback deaths with a pooled wreck. The wreck
    // must be rendered by its original logical root, not by stale instances.
    if (enemy.mesh?.userData?.patch8WreckType) {
      this.release(enemy, true);
      enemy.patch39Detached = true;
      return;
    }
    // GLB helicopters and Patch38 tanks keep their live combat model during
    // the existing death window, so their instance remains in the batch.
    const keepsCombatModel = enemy.type === 'heli'
      ? Boolean(enemy.modelId)
      : Boolean(enemy.patchAnimatedDeath);
    if (!keepsCombatModel) {
      this.release(enemy, true);
      enemy.patch39Detached = true;
    }
  }

  clear() {
    for (const enemy of [...this.enemies.keys()]) this.release(enemy, true);
  }

  stats() {
    return {
      type: this.type,
      enemies: this.enemies.size,
      batches: this.batches.size,
      instances: [...this.batches.values()].reduce((sum, batch) => sum + batch.records.length, 0),
      meshes: [...this.batches.values()].filter(batch => batch.records.length > 0).length,
    };
  }

  dispose() {
    this.clear();
    for (const batch of this.batches.values()) {
      batch.mesh.removeFromParent();
      batch.mesh.dispose();
    }
    for (const material of this.materials.values()) material.dispose();
    this.batches.clear();
    this.materials.clear();
  }
}

function stateFor(scene, create = true) {
  if (!scene) return null;
  let state = states.get(scene);
  if (!state && create) {
    state = {
      heli: new EnemyInstanceState(scene, 'heli'),
      tank: new EnemyInstanceState(scene, 'tank'),
    };
    states.set(scene, state);
  }
  return state;
}

function registerNewEnemies(manager, before) {
  const state = stateFor(manager.scene);
  for (const enemy of manager.enemies) {
    if (before?.has(enemy)) continue;
    state[enemy.type]?.register(enemy);
  }
}

function disposeBatchedSource(enemy) {
  const root = enemy.mesh;
  if (!root) return;
  if (enemy.patchTankModel) {
    enemy.patchTankModel.mixer.stopAllAction();
    enemy.patchTankModel.materials.forEach(material => material.dispose());
    enemy.patchTankModel = null;
    enemy.patchTankModelPending = false;
  }
  const geometries = new Set(), materials = new Set();
  root.traverse(part => {
    if (!part.isMesh) return;
    if (!enemy.modelId && !enemy.patchAnimatedDeath && part.geometry) geometries.add(part.geometry);
    for (const material of Array.isArray(part.material) ? part.material : [part.material]) {
      if (material) materials.add(material);
    }
  });
  geometries.forEach(geometry => geometry.dispose());
  materials.forEach(material => material.dispose());
  enemy.originalMaterials = [];
  root.removeFromParent();
}

// Patch8 and Patch38 are loaded before Patch39. Keep their existing visual
// death transitions, but detach a fallback wreck from the instance batch.
const takeDamage = Enemy.prototype.takeDamage;
Enemy.prototype.takeDamage = function (...args) {
  const result = takeDamage.apply(this, args);
  if (!this.alive) stateFor(this.scene, false)?.[this.type]?.handleDeath(this);
  return result;
};

const disposeEnemy = Enemy.prototype.dispose;
Enemy.prototype.dispose = function (...args) {
  const state = stateFor(this.scene, false)?.[this.type];
  // Once a fallback enemy has been detached for Patch8's pooled wreck, let
  // the earlier dispose wrapper own that shared wreck resource.
  const wasBatched = Boolean(this.patch39BatchRoot);
  state?.release(this, false);
  if (!wasBatched) return disposeEnemy.apply(this, args);
  disposeBatchedSource(this);
};

const spawnEncounter = EnemyManager.prototype._spawnEncounter;
EnemyManager.prototype._spawnEncounter = function (...args) {
  const before = new Set(this.enemies);
  const result = spawnEncounter.apply(this, args);
  registerNewEnemies(this, before);
  return result;
};

const managerUpdate = EnemyManager.prototype.update;
EnemyManager.prototype.update = function (...args) {
  const result = managerUpdate.apply(this, args);
  const state = stateFor(this.scene, false);
  state?.heli.sync();
  state?.tank.sync();
  // Models normally arrive through main.js preloading. This also catches a
  // development-server fallback that is replaced asynchronously later.
  for (const enemy of this.enemies) {
    const enemyState = state?.[enemy.type];
    if (!enemyState || !enemy.alive) continue;
    if (!enemyState.enemies.has(enemy) || enemyState.enemies.get(enemy).root !== enemy.mesh) {
      enemyState.register(enemy);
    }
  }
  return result;
};

const resetManager = EnemyManager.prototype.reset;
EnemyManager.prototype.reset = function (...args) {
  const result = resetManager.apply(this, args);
  const state = stateFor(this.scene, false);
  state?.heli.clear();
  state?.tank.clear();
  return result;
};

export function getPatch39InstancingStats(scene) {
  const state = stateFor(scene, false);
  return {
    heli: state?.heli.stats() || { type: 'heli', enemies: 0, batches: 0, instances: 0, meshes: 0 },
    tank: state?.tank.stats() || { type: 'tank', enemies: 0, batches: 0, instances: 0, meshes: 0 },
  };
}

if (typeof window !== 'undefined') {
  window.PATCH39_INSTANCED_ENEMIES = Object.freeze({
    enabled: true,
    types: ['heli', 'tank'],
    getStats: () => getPatch39InstancingStats(window.game?.scene),
  });
}
