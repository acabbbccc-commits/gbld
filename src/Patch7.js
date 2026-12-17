import * as THREE from 'three';
import { Stage } from './Stage.js';
import { Game } from './Game.js';

// Rollback: remove the single Patch7 import in main.js and rebuild.
// GLB only. These five solid panels are a visual replacement, never colliders.
const DURATION = 0.75;
const CAPACITY = 64;
// Motion from the supplied old dist: x/z launch speed +/-5, y 3..11,
// gravity 18, Euler spin x=3/z=2 rad/s, lifetime 2.5s. Compress its trajectory
// into the requested short effect instead of recreating meshes or particles.
const LEGACY_DURATION = 2.5;
const GRAVITY = 18;
const SPIN_X = 3;
const SPIN_Z = 2;
const states = new WeakMap();

// Use the smallest enclosing rectangle aligned to a hull edge. World-axis
// bounds make rotated buildings much larger than their original footprint.
function collapseShape(building, groundLevel) {
  const ring = building.ring || building.footprint[0];
  let best = null;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const ux = Math.cos(angle), uz = Math.sin(angle);
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const [x, z] of ring) {
      const u = x * ux + z * uz, v = -x * uz + z * ux;
      minU = Math.min(minU, u); maxU = Math.max(maxU, u);
      minV = Math.min(minV, v); maxV = Math.max(maxV, v);
    }
    const width = maxU - minU, depth = maxV - minV;
    if (best && width * depth >= best.area) continue;
    const u = (minU + maxU) / 2, v = (minV + maxV) / 2;
    const base = Math.max(groundLevel, building.minY);
    best = { x: u * ux - v * uz, z: u * uz + v * ux, ux, uz, vx: -uz, vz: ux,
      width, depth, area: width * depth, base, height: Math.max(0.1, building.roofY - base) };
  }
  return best;
}

class BuildingCollapse {
  constructor(stage) {
    this.duration = DURATION;
    this.capacity = CAPACITY;
    this.activeCount = 0;
    this.sequence = 0;
    this.shapes = new Map(stage._buildingBounds.map(building =>
      [building.id, collapseShape(building, stage.config.groundLevel || 0)]));
    this.slots = Array.from({ length: CAPACITY }, () => ({ shape: null, elapsed: 0, order: 0,
      panels: Array.from({ length: 5 }, () => ({ origin: new THREE.Vector3(), velocity: new THREE.Vector3(),
        rotation: new THREE.Euler(), width: 1, height: 1 })) }));
    this.geometry = new THREE.PlaneGeometry(1, 1);
    this.material = new THREE.MeshBasicMaterial({ color: 0x777b80, side: THREE.DoubleSide,
      transparent: false, depthWrite: true, fog: true });
    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, CAPACITY * 5);
    this.mesh.name = 'Patch7BuildingCollapse';
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    // A fixed, small batch avoids stale instance bounds during rapid motion.
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    stage.scene.add(this.mesh);
    this.matrix = new THREE.Matrix4();
    this.position = new THREE.Vector3();
    this.scale = new THREE.Vector3();
    this.basis = new THREE.Matrix4();
    this.quaternion = new THREE.Quaternion();
    this.rotation = new THREE.Euler();
    this.horizontal = new THREE.Vector3();
    this.vertical = new THREE.Vector3();
    this.normal = new THREE.Vector3();
  }

  emit(results) {
    for (const result of results) {
      if (!result.destroyed) continue;
      const shape = this.shapes.get(result.buildingId);
      this.shapes.delete(result.buildingId);
      if (!shape) continue;
      let index = this.activeCount;
      if (index < CAPACITY) this.activeCount++;
      else {
        // Reuse the oldest collapse when a large burst exceeds the fixed pool.
        index = 0;
        for (let i = 1; i < CAPACITY; i++) {
          if (this.slots[i].order < this.slots[index].order) index = i;
        }
      }
      this.slots[index].shape = shape;
      this.slots[index].elapsed = 0;
      this.slots[index].order = ++this.sequence;
      this.prepareBuilding(this.slots[index]);
      this.writeBuilding(index);
    }
    this.commit();
  }

  preparePanel(panel, x, y, z, ux, uz, vy, vx, vz, width, height) {
    panel.origin.set(x, y, z);
    panel.velocity.set((Math.random() - .5) * 10, 3 + Math.random() * 8, (Math.random() - .5) * 10);
    this.horizontal.set(ux, 0, uz);
    this.vertical.set(vx, vy, vz);
    this.normal.crossVectors(this.horizontal, this.vertical);
    this.basis.makeBasis(this.horizontal, this.vertical, this.normal);
    panel.rotation.setFromRotationMatrix(this.basis);
    panel.width = width;
    panel.height = height;
  }

  prepareBuilding(slot) {
    const { x, z, ux, uz, vx, vz, width, depth, height, base } = slot.shape;
    let panel = 0;
    this.preparePanel(slot.panels[panel++], x, base + height, z, ux, uz, 0, vx, vz, width, depth);
    for (let sign = -1; sign <= 1; sign += 2) {
      this.preparePanel(slot.panels[panel++], x + vx * sign * depth / 2, base + height / 2,
        z + vz * sign * depth / 2, ux, uz, 1, 0, 0, width, height);
      this.preparePanel(slot.panels[panel++], x + ux * sign * width / 2, base + height / 2,
        z + uz * sign * width / 2, vx, vz, 1, 0, 0, depth, height);
    }
  }

  writeBuilding(index) {
    const slot = this.slots[index];
    const time = slot.elapsed * LEGACY_DURATION / DURATION;
    for (let i = 0; i < 5; i++) {
      const panel = slot.panels[i];
      this.position.copy(panel.origin).addScaledVector(panel.velocity, time);
      // Analytic constant acceleration keeps the old toss/spin/fall motion
      // consistent across frame rates, with no ground or panel collisions.
      this.position.y -= 0.5 * GRAVITY * time * time;
      this.rotation.copy(panel.rotation);
      this.rotation.x += SPIN_X * time;
      this.rotation.z += SPIN_Z * time;
      this.quaternion.setFromEuler(this.rotation);
      this.scale.set(panel.width, panel.height, 1);
      this.matrix.compose(this.position, this.quaternion, this.scale);
      this.mesh.setMatrixAt(index * 5 + i, this.matrix);
    }
  }

  commit() {
    this.mesh.count = this.activeCount * 5;
    this.mesh.visible = this.activeCount > 0;
    if (!this.activeCount) return;
    this.mesh.instanceMatrix.clearUpdateRanges();
    this.mesh.instanceMatrix.addUpdateRange(0, this.mesh.count * 16);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  update(dt) {
    if (!this.activeCount) return;
    for (let i = 0; i < this.activeCount; i++) {
      const slot = this.slots[i];
      slot.elapsed += dt;
      if (slot.elapsed < DURATION) continue;
      const last = this.slots[--this.activeCount];
      slot.shape = last.shape;
      slot.elapsed = last.elapsed;
      slot.order = last.order;
      const panels = slot.panels;
      slot.panels = last.panels;
      last.panels = panels;
      last.shape = null;
      i--;
    }
    for (let i = 0; i < this.activeCount; i++) this.writeBuilding(i);
    this.commit();
  }

  clear() {
    this.activeCount = 0;
    for (const slot of this.slots) slot.shape = null;
    this.commit();
  }

  dispose() {
    this.clear();
    this.shapes.clear();
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}

function isGlb(stage) {
  return stage.config.mapType === 'glb' && !stage._jsonCity && Boolean(stage._glbModel);
}

// Compact only triangle indices in place. Keeping attributes and GPU buffers
// avoids the previous whole-city geometry clone/re-upload on each destruction.
function removeTriangles(stage, featureIds) {
  stage._glbModel.traverse(mesh => {
    if (!mesh.isMesh) return;
    const ids = stage._featureIds(mesh), geometry = mesh.geometry;
    if (!ids) return;
    if (!geometry.index) {
      const count = geometry.attributes.position.count;
      const indices = count > 65535 ? new Uint32Array(count) : new Uint16Array(count);
      for (let i = 0; i < count; i++) indices[i] = i;
      geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    }
    const index = geometry.index, array = index.array;
    const end = Math.min(index.count, geometry.drawRange.start + geometry.drawRange.count);
    const groups = geometry.groups.length ? geometry.groups : [{ start: 0, count: end, materialIndex: 0 }];
    const nextGroups = [];
    let write = 0, changed = false;
    for (const group of groups) {
      const start = write;
      const first = Math.max(group.start, geometry.drawRange.start);
      const last = Math.min(group.start + group.count, end);
      for (let offset = first; offset + 2 < last; offset += 3) {
        const a = array[offset];
        if (featureIds.has(Math.round(ids.getX(a)))) { changed = true; continue; }
        array[write++] = a;
        array[write++] = array[offset + 1];
        array[write++] = array[offset + 2];
      }
      if (write > start) nextGroups.push({ start, count: write - start, materialIndex: group.materialIndex });
    }
    if (!changed) return;
    geometry.setDrawRange(0, write);
    geometry.clearGroups();
    for (const group of nextGroups) geometry.addGroup(group.start, group.count, group.materialIndex);
    if (write) {
      index.clearUpdateRanges();
      index.addUpdateRange(0, write);
      index.needsUpdate = true;
    }
  });
}

const destroyBuildings = Stage.prototype._destroyGlbBuildings;
Stage.prototype._destroyGlbBuildings = function (featureIds, point) {
  if (!isGlb(this)) return destroyBuildings.call(this, featureIds, point);
  const targets = this._buildingBounds.filter(building => featureIds.has(building.featureId));
  if (!targets.length) return [];
  removeTriangles(this, new Set(targets.map(building => building.featureId)));
  const buildingIds = new Set(targets.map(building => building.id));
  this._buildingBounds = this._buildingBounds.filter(building => !buildingIds.has(building.id));
  const removed = new Set(this._glbCollisionMeshes.filter(mesh => buildingIds.has(mesh.userData.buildingId)));
  for (const [key, cell] of this._buildingCells) {
    const remaining = cell.filter(mesh => !removed.has(mesh));
    if (remaining.length) this._buildingCells.set(key, remaining);
    else this._buildingCells.delete(key);
  }
  this._glbCollisionMeshes = this._glbCollisionMeshes.filter(mesh => !removed.has(mesh));
  for (const collider of removed) { collider.geometry.dispose(); collider.material.dispose(); }
  // This method also prepares encounter space at load time. Only damage below
  // emits the collapse, so loading the map never starts destruction effects.
  return targets.map(building => ({ hit: true, destroyed: true, buildingId: building.id, point: point.clone() }));
};

const populate = Stage.prototype._populateStreetProps;
Stage.prototype._populateStreetProps = function (...args) {
  const result = populate.apply(this, args);
  if (isGlb(this)) {
    const state = new BuildingCollapse(this);
    states.set(this, state);
    this.patch7Collapse = state;
  }
  return result;
};

const damageBuildings = Stage.prototype._damageGlbBuildings;
Stage.prototype._damageGlbBuildings = function (...args) {
  const results = damageBuildings.apply(this, args);
  states.get(this)?.emit(results);
  return results;
};

const waitForStage = Game.prototype._waitForStage;
Game.prototype._waitForStage = function (stage) {
  const result = waitForStage.call(this, stage);
  stage.ready.then(() => {
    const state = states.get(stage);
    if (this.stage === stage && state) this.renderer.compile(state.mesh, this.camera, this.scene);
  }, () => {});
  return result;
};

const update = Game.prototype._update;
Game.prototype._update = function (...args) {
  const result = update.apply(this, args);
  const state = states.get(this.stage);
  if (this.state === 'playing') state?.update(args[0]);
  else if (this.state !== 'paused') state?.clear();
  return result;
};

const showResults = Game.prototype._showResults;
Game.prototype._showResults = function (...args) {
  states.get(this.stage)?.clear();
  return showResults.apply(this, args);
};

const dispose = Stage.prototype.dispose;
Stage.prototype.dispose = function (...args) {
  states.get(this)?.dispose();
  states.delete(this);
  this.patch7Collapse = null;
  return dispose.apply(this, args);
};
