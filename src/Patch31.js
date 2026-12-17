import * as THREE from 'three';
import { Stage } from './Stage.js';
import { EnemyManager } from './EnemyManager.js';

// Patch31: batch intact street scenery with InstancedMesh.
// Rollback: remove the single Patch31 import from main.js and rebuild.
//
// The gameplay objects in Stage.destructibles remain normal logical records.
// Only their intact visual meshes are replaced. Destroyed props continue to
// use the existing Patch17 wreck path, so this patch does not change rewards,
// HP, collision semantics, or wreck lifetime.

const CHUNK_SIZE = 64;
const INITIAL_BATCH_CAPACITY = 32;
const GROWTH_FACTOR = 2;
const _local = new THREE.Object3D();
const _matrix = new THREE.Matrix4();
const _world = new THREE.Matrix4();
const _center = new THREE.Vector3();

function colorOf(material, fallback = 0xffffff) {
  return material?.color?.clone?.() || new THREE.Color(fallback);
}

function makeMaterials() {
  return {
    // InstancedMesh.instanceColor enables the instancing color shader path;
    // the base geometry intentionally has no per-vertex color attribute.
    carBody: new THREE.MeshPhongMaterial({ color: 0xffffff, emissive: 0x281008 }),
    carGlass: new THREE.MeshPhongMaterial({ color: 0x8bb5c2, transparent: true, opacity: 0.7 }),
    carTrim: new THREE.MeshPhongMaterial({ color: 0x555c68 }),
    treeTrunk: new THREE.MeshPhongMaterial({ color: 0x4a2f1d }),
    treeLeaves: new THREE.MeshPhongMaterial({ color: 0x226622, emissive: 0x082808 }),
    metal: new THREE.MeshPhongMaterial({ color: 0x9daabd }),
    lightTrim: new THREE.MeshPhongMaterial({ color: 0x555c68 }),
    lamp: new THREE.MeshPhongMaterial({ color: 0xffedb0, emissive: 0xffd477 }),
    signalGreen: new THREE.MeshPhongMaterial({ color: 0x40db85, emissive: 0x40db85, emissiveIntensity: 0.9 }),
    signalYellow: new THREE.MeshPhongMaterial({ color: 0xffce48, emissive: 0xffce48, emissiveIntensity: 0.15 }),
    signalRed: new THREE.MeshPhongMaterial({ color: 0xf04444, emissive: 0xf04444, emissiveIntensity: 0.15 }),
  };
}

function makeGeometries() {
  return {
    carBody: new THREE.BoxGeometry(4.4, 1, 2.1),
    carGlass: new THREE.BoxGeometry(2.3, 0.8, 1.8),
    carWheel: new THREE.CylinderGeometry(0.38, 0.38, 0.18, 8),
    treeTrunk: new THREE.CylinderGeometry(0.5, 0.8, 1),
    treeLeaves: new THREE.DodecahedronGeometry(1),
    streetBase: new THREE.BoxGeometry(0.5, 0.25, 0.5),
    streetPole: new THREE.CylinderGeometry(0.14, 0.2, 6, 8),
    streetArm: new THREE.BoxGeometry(1.6, 0.16, 0.18),
    streetHead: new THREE.BoxGeometry(0.9, 0.22, 0.5),
    streetLamp: new THREE.BoxGeometry(0.75, 0.06, 0.4),
    trafficPole: new THREE.CylinderGeometry(0.14, 0.2, 4.5, 8),
    trafficArm: new THREE.BoxGeometry(1.8, 0.16, 0.18),
    trafficHead: new THREE.BoxGeometry(1.65, 0.65, 0.45),
    trafficSignal: new THREE.CylinderGeometry(0.18, 0.18, 0.08, 12),
    trafficCap: new THREE.BoxGeometry(0.45, 0.045, 0.3),
  };
}

function chunkKey(x, z) {
  return `${Math.floor(x / CHUNK_SIZE)},${Math.floor(z / CHUNK_SIZE)}`;
}

function makeLocalMatrix(position, rotation, scale = [1, 1, 1]) {
  _local.position.set(...position);
  _local.rotation.set(...rotation);
  _local.scale.set(...scale);
  _local.updateMatrix();
  return _local.matrix.clone();
}

function multiplyWorld(group, localMatrix) {
  _world.copy(group.matrixWorld).multiply(localMatrix);
  return _world.clone();
}

function childMatrices(group) {
  group.updateMatrixWorld(true);
  return group.children.map(child => child.matrix.clone());
}

function readTreeDimensions(group) {
  const trunk = group.children[0];
  const leaves = group.children[1];
  return {
    height: Number(trunk?.geometry?.parameters?.height) || 4,
    radius: Number(leaves?.geometry?.parameters?.radius) || 3,
  };
}

function createParts(state) {
  const { geometries: g, materials: m } = state;
  return {
    car: [
      { id: 'body', geometry: g.carBody, material: m.carBody, color: true,
        matrices: children => [children[0]] },
      { id: 'glass', geometry: g.carGlass, material: m.carGlass,
        matrices: children => [children[1]] },
      { id: 'wheel', geometry: g.carWheel, material: m.carTrim,
        matrices: children => children.slice(2) },
    ],
    tree: [
      { id: 'trunk', geometry: g.treeTrunk, material: m.treeTrunk,
        matrices: (children, record) => [multiplyWorld(record.prop.group,
          makeLocalMatrix([0, record.treeHeight / 2, 0], [0, 0, 0], [1, record.treeHeight, 1]))] },
      { id: 'leaves', geometry: g.treeLeaves, material: m.treeLeaves,
        matrices: (children, record) => [multiplyWorld(record.prop.group,
          makeLocalMatrix([0, record.treeHeight + 1, 0], [0, 0, 0],
            [record.treeRadius, record.treeRadius, record.treeRadius]))] },
    ],
    streetlight: [
      { id: 'base', geometry: g.streetBase, material: m.lightTrim,
        matrices: children => [children[1]] },
      { id: 'pole', geometry: g.streetPole, material: m.metal,
        matrices: children => [children[0]] },
      { id: 'arm', geometry: g.streetArm, material: m.metal,
        matrices: children => [children[2]] },
      { id: 'head', geometry: g.streetHead, material: m.lightTrim,
        matrices: children => [children[3]] },
      { id: 'lamp', geometry: g.streetLamp, material: m.lamp,
        matrices: children => [children[4]] },
    ],
    trafficLight: [
      { id: 'base', geometry: g.streetBase, material: m.lightTrim,
        matrices: children => [children[1]] },
      { id: 'pole', geometry: g.trafficPole, material: m.metal,
        matrices: children => [children[0]] },
      { id: 'arm', geometry: g.trafficArm, material: m.metal,
        matrices: children => [children[2]] },
      { id: 'head', geometry: g.trafficHead, material: m.lightTrim,
        matrices: children => [children[3]] },
      { id: 'green', geometry: g.trafficSignal, material: m.signalGreen,
        matrices: children => [children[4]] },
      { id: 'yellow', geometry: g.trafficSignal, material: m.signalYellow,
        matrices: children => [children[5]] },
      { id: 'red', geometry: g.trafficSignal, material: m.signalRed,
        matrices: children => [children[6]] },
    ],
  };
}

class Batch {
  constructor(state, type, part) {
    this.state = state;
    this.type = type;
    this.part = part;
    this.geometry = part.geometry;
    this.material = part.material;
    this.slots = [];
    this.mesh = null;
    this.capacity = 0;
    this.replaceMesh(INITIAL_BATCH_CAPACITY);
  }

  replaceMesh(capacity) {
    const old = this.mesh;
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, capacity);
    mesh.name = `patch31-${this.type}-${this.part.id}`;
    mesh.count = old?.count || 0;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.visible = mesh.count > 0;
    if (old) {
      mesh.instanceMatrix.array.set(old.instanceMatrix.array.subarray(0, mesh.count * 16));
      if (old.instanceColor) {
        for (let i = 0; i < mesh.count; i++) {
          mesh.setColorAt(i, new THREE.Color().fromArray(old.instanceColor.array, i * 3));
        }
      }
      old.removeFromParent();
    }
    this.mesh = mesh;
    this.capacity = capacity;
    this.state.stage.scene.add(mesh);
    this.mesh.boundingSphere = null;
  }

  ensureCapacity(required) {
    if (required <= this.capacity) return;
    let capacity = this.capacity;
    while (capacity < required) capacity = Math.ceil(capacity * GROWTH_FACTOR);
    this.replaceMesh(capacity);
  }

  add(record, matrices) {
    this.ensureCapacity(this.slots.length + matrices.length);
    const color = record.bodyColor;
    for (const [localIndex, matrix] of matrices.entries()) {
      const index = this.slots.length;
      const slot = { batch: this, record, index, localIndex };
      this.slots.push(slot);
      this.mesh.setMatrixAt(index, matrix);
      if (color) this.mesh.setColorAt(index, color);
      record.slots.push(slot);
    }
    this.mesh.count = this.slots.length;
    this.mesh.visible = true;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (color) this.mesh.instanceColor.needsUpdate = true;
    this.mesh.boundingSphere = null;
  }

  remove(slot) {
    const index = slot.index;
    const lastIndex = this.slots.length - 1;
    if (index < 0 || index > lastIndex) return;
    if (index !== lastIndex) {
      const last = this.slots[lastIndex];
      this.mesh.setMatrixAt(index, this.matrixAt(lastIndex));
      if (this.mesh.instanceColor) {
        this.mesh.setColorAt(index, new THREE.Color().fromArray(this.mesh.instanceColor.array, lastIndex * 3));
      }
      last.index = index;
      this.slots[index] = last;
    }
    this.slots.pop();
    this.mesh.count = this.slots.length;
    this.mesh.visible = this.mesh.count > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.mesh.boundingSphere = null;
  }

  matrixAt(index) {
    _matrix.fromArray(this.mesh.instanceMatrix.array, index * 16);
    return _matrix;
  }

  hitProp(instanceId) {
    return this.slots[instanceId]?.record?.prop || null;
  }

  dispose() {
    this.mesh?.removeFromParent();
    this.mesh = null;
    this.slots.length = 0;
  }
}

class StreetBatchState {
  constructor(stage) {
    this.stage = stage;
    this.materials = makeMaterials();
    this.geometries = makeGeometries();
    this.parts = createParts(this);
    this.records = new Map();
    this.batches = new Map();
    this.finalized = false;
    this.dummyGeometry = new THREE.BoxGeometry(0.02, 0.02, 0.02);
    this.dummyMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
  }

  capture(prop) {
    if (!prop || this.records.has(prop)) return;
    const group = prop.group;
    group.updateMatrixWorld(true);
    const children = childMatrices(group);
    const bounds = new THREE.Box3().setFromObject(group);
    const markerCenter = bounds.isEmpty()
      ? group.getWorldPosition(new THREE.Vector3())
      : bounds.getCenter(new THREE.Vector3());
    const groupCenter = group.getWorldPosition(new THREE.Vector3());
    const record = {
      prop,
      type: prop.type,
      slots: [],
      bodyColor: prop.type === 'car' ? colorOf(group.children[0]?.material) : null,
      treeHeight: prop.type === 'tree' ? readTreeDimensions(group).height : 0,
      treeRadius: prop.type === 'tree' ? readTreeDimensions(group).radius : 0,
      markerCenter,
      groupCenter,
      children,
    };
    // Patch4 may have already adjusted emissive intensities for its optional
    // night-light mode. Preserve those values when the original meshes are
    // replaced by the shared materials below.
    if (prop.type === 'streetlight' && group.children[4]?.material?.emissive) {
      this.materials.lamp.emissiveIntensity = group.children[4].material.emissiveIntensity;
    }
    if (prop.type === 'trafficLight') {
      const signals = [group.children[4], group.children[5], group.children[6]];
      for (const [index, child] of signals.entries()) {
        if (child?.material?.emissive) {
          const material = [this.materials.signalGreen, this.materials.signalYellow,
            this.materials.signalRed][index];
          material.emissiveIntensity = child.material.emissiveIntensity;
        }
      }
    }
    this.records.set(prop, record);
    group.userData.patch31MarkerCenter = markerCenter;
    group.userData.patch31WorldCenter = groupCenter;

    const bulb = group.userData.patch4Bulb;
    if (bulb?.getWorldPosition) {
      const bulbPosition = bulb.getWorldPosition(new THREE.Vector3());
      const proxy = new THREE.Object3D();
      proxy.position.copy(bulbPosition);
      proxy.updateMatrixWorld(true);
      group.userData.patch4Bulb = proxy;
    }

    // Keep a tiny hidden bounds proxy so existing Box3-based help markers and
    // the Patch17 wreck transition continue to work without renderable props.
    const localCenter = group.worldToLocal(markerCenter.clone());
    const proxy = new THREE.Mesh(this.dummyGeometry, this.dummyMaterial);
    proxy.position.copy(localCenter);
    releaseOriginalResources(group);
    group.clear();
    group.add(proxy);
    group.visible = false;

    if (this.finalized) this.addToBatches(record);
  }

  finalize() {
    if (this.finalized) return;
    this.finalized = true;
    for (const batch of this.batches.values()) batch.dispose();
    this.batches.clear();
    for (const record of this.records.values()) this.addToBatches(record);
    this.syncTransforms();
    for (const batch of this.batches.values()) {
      batch.mesh.computeBoundingSphere();
      batch.mesh.computeBoundingBox();
    }
  }

  addToBatches(record) {
    // Patch1 can deliberately clear props that overlap an encounter field.
    // They remain logical records for the existing statistics, but must not be
    // inserted into the visual batches.
    if (record.prop.hp <= 0) return;
    const definitions = this.parts[record.type];
    if (!definitions) return;
    const matrices = record.type === 'tree'
      ? null : record.children.map(child => multiplyWorld(record.prop.group, child));
    for (const part of definitions) {
      const partMatrices = part.matrices(matrices, record);
      const key = `${chunkKey(record.groupCenter.x, record.groupCenter.z)}:${record.type}:${part.id}`;
      let batch = this.batches.get(key);
      if (!batch) {
        batch = new Batch(this, record.type, part);
        batch.chunk = key;
        this.batches.set(key, batch);
      }
      batch.add(record, partMatrices);
    }
  }

  syncTransforms() {
    const matrixCache = new Map();
    for (const record of this.records.values()) {
      if (record.prop.hp <= 0 || !record.slots.length) continue;
      record.prop.group.updateMatrixWorld(true);
      let byPart = matrixCache.get(record);
      if (!byPart) {
        byPart = new Map();
        matrixCache.set(record, byPart);
      }
      for (const slot of record.slots) {
        const part = this.parts[record.type]?.find(definition => definition.id === slot.batch.part.id);
        if (!part) continue;
        let matrices = byPart.get(part.id);
        if (!matrices) {
          const children = record.type === 'tree' ? null : record.children;
          matrices = part.matrices(children, record);
          byPart.set(part.id, matrices);
        }
        const matrix = matrices[slot.localIndex];
        if (!matrix) continue;
        slot.batch.mesh.setMatrixAt(slot.index, matrix);
        slot.batch.mesh.instanceMatrix.needsUpdate = true;
        slot.batch.mesh.boundingSphere = null;
      }
    }
  }

  remove(prop) {
    const record = this.records.get(prop);
    if (!record) return;
    for (const slot of [...record.slots]) slot.batch.remove(slot);
    record.slots.length = 0;
    this.records.delete(prop);
  }

  removeRecord(prop) {
    const record = this.records.get(prop);
    if (!record) return;
    for (const batch of this.batches.values()) {
      for (let i = batch.slots.length - 1; i >= 0; i--) {
        if (batch.slots[i].record === record) batch.remove(batch.slots[i]);
      }
    }
    record.slots.length = 0;
    this.records.delete(prop);
  }

  raycast(raycaster) {
    let nearest = null;
    for (const batch of this.batches.values()) {
      if (!batch.mesh.visible || batch.mesh.count === 0) continue;
      const hits = raycaster.intersectObject(batch.mesh, false);
      for (const hit of hits) {
        const prop = batch.hitProp(hit.instanceId);
        if (!prop || prop.hp <= 0) continue;
        if (!nearest || hit.distance < nearest.distance) nearest = { prop, hit };
      }
    }
    return nearest;
  }

  dispose() {
    for (const batch of this.batches.values()) batch.dispose();
    this.batches.clear();
    this.records.clear();
    Object.values(this.geometries).forEach(geometry => geometry.dispose());
    Object.values(this.materials).forEach(material => material.dispose());
    this.stage = null;
  }
}

const states = new WeakMap();
function stateFor(stage) {
  let state = states.get(stage);
  if (!state) {
    state = new StreetBatchState(stage);
    states.set(stage, state);
  }
  return state;
}

function releaseOriginalResources(group) {
  const geometries = new Set();
  const materials = new Set();
  for (const child of group.children) {
    if (!child.isMesh) continue;
    if (child.geometry) geometries.add(child.geometry);
    for (const material of (Array.isArray(child.material) ? child.material : [child.material])) {
      if (material) materials.add(material);
    }
  }
  geometries.forEach(geometry => geometry.dispose());
  materials.forEach(material => material.dispose());
}

for (const method of ['_createStreetProp', '_createTree']) {
  const create = Stage.prototype[method];
  Stage.prototype[method] = function (...args) {
    const before = this.destructibles.length;
    const result = create.apply(this, args);
    const state = stateFor(this);
    for (let i = before; i < this.destructibles.length; i++) {
      const prop = this.destructibles[i];
      const group = prop.group;
      state.capture(prop);
    }
    return result;
  };
}

const populate = Stage.prototype._populateStreetProps;
Stage.prototype._populateStreetProps = function (...args) {
  const result = populate.apply(this, args);
  states.get(this)?.finalize();
  return result;
};

const damageAt = Stage.prototype.damageAt;
Stage.prototype.damageAt = function (raycaster, damage = 1) {
  const state = states.get(this);
  if (!state?.finalized) return damageAt.call(this, raycaster, damage);
  const found = state.raycast(raycaster);
  if (!found) return null;
  const result = this.damageAtPoint(found.prop, damage);
  return { hit: true, ...result, point: result.destroyed ? result.point : found.hit.point };
};

const damageInRadius = Stage.prototype.damageInRadius;
Stage.prototype.damageInRadius = function (position, radius, damage = 1) {
  const state = states.get(this);
  if (!state?.finalized) return damageInRadius.call(this, position, radius, damage);
  const destroyed = [];
  for (const target of this.destructibles) {
    if (target.hp <= 0) continue;
    const center = target.group.userData.patch31WorldCenter || target.group.position;
    if (position.distanceTo(center) > radius) continue;
    const result = this.damageAtPoint(target, damage);
    if (result) destroyed.push({ ...result, type: target.type });
  }
  return destroyed;
};

const damageAtPoint = Stage.prototype.damageAtPoint;
Stage.prototype.damageAtPoint = function (target, ...args) {
  const result = damageAtPoint.call(this, target, ...args);
  if (result?.destroyed) {
    const state = states.get(this);
    state?.removeRecord(target);
    // Patch17 adds the wreck to the original group. The group was hidden while
    // intact, so reveal it only after the wreck transition has completed.
    target.group.visible = true;
  }
  return result;
};

const dispose = Stage.prototype.dispose;
Stage.prototype.dispose = function (...args) {
  const state = states.get(this);
  state?.dispose();
  states.delete(this);
  return dispose.apply(this, args);
};

// Patch26 rotates engagement props after calling _createStreetProp/_createTree.
// Refresh the instance matrices after that existing spawn transaction ends.
const spawnEncounter = EnemyManager.prototype._spawnEncounter;
EnemyManager.prototype._spawnEncounter = function (...args) {
  const result = spawnEncounter.apply(this, args);
  states.get(args[2])?.syncTransforms();
  return result;
};
