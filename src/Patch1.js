import * as THREE from 'three';
import { Stage } from './Stage.js';
import { EnemyManager } from './EnemyManager.js';
import { Enemy } from './Enemy.js';
import { Player } from './Player.js';
import { CONFIG } from './config.js';

// Rollback: remove the single side-effect import of Patch1.js in main.js and rebuild.
// The route generator's permanent encounter limit is independent of this patch.
const FIELD_RADIUS = 8;
const originalPopulate = Stage.prototype._populateStreetProps;
const originalSpawn = EnemyManager.prototype._spawnEncounter;
const originalPlayerUpdate = Player.prototype.update;
const originalEnemyUpdate = Enemy.prototype.update;
const intersects = (building, x, z, radius) => {
  if (x < building.minX - radius || x > building.maxX + radius ||
      z < building.minZ - radius || z > building.maxZ + radius) return false;
  let inside = false;
  const ring = building.ring;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j], b = ring[i];
    if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const t = THREE.MathUtils.clamp(((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz || 1),0,1);
    if (Math.hypot(x-a[0]-dx*t,z-a[1]-dz*t) < radius) return true;
  }
  return inside;
};

// A widening corridor covers sight lines to the occupied disk at every hover
// altitude. Footprints keep this conservative for both JSON and GLB geometry.
function blocksFieldSight(building, observer, center) {
  const margin = FIELD_RADIUS + 2;
  if (building.maxX < Math.min(observer.x, center.x) - margin ||
      building.minX > Math.max(observer.x, center.x) + margin ||
      building.maxZ < Math.min(observer.z, center.z) - margin ||
      building.minZ > Math.max(observer.z, center.z) + margin) return false;
  const steps = Math.ceil(Math.hypot(center.x - observer.x, center.z - observer.z));
  for (let step = 0; step <= steps; step++) {
    const fraction = steps ? step / steps : 0;
    if (intersects(building, THREE.MathUtils.lerp(observer.x, center.x, fraction),
      THREE.MathUtils.lerp(observer.z, center.z, fraction), 0.75 + fraction * (FIELD_RADIUS - 3))) return true;
  }
  return false;
}

Stage.prototype._populateStreetProps = function () {
  this.patch1Fields = new Map();
  for (const [index, encounter] of this.config.engagements.entries()) {
    const arrival = this.curve.getPointAt(encounter.t);
    const tangent = this.curve.getTangentAt(encounter.t);
    tangent.y = 0;
    tangent.normalize();
    const right = new THREE.Vector3(tangent.z, 0, -tangent.x);
    const observer = this.curve.getPointAt(Math.max(0, encounter.t - 3 / this.config.totalLength));
    const ground = this.config.groundLevel || 0;
    // The field is a horizontal disk, so its radius extends the horizontal
    // distance rather than the full 3D distance to the arrival point.
    const horizontalLimit = Math.sqrt(Math.max(0,
      CONFIG.enemy.maxSpawnDistance ** 2 - (arrival.y - ground) ** 2)) - FIELD_RADIUS;
    let selected = null;
    // Prefer existing open space; occupied sites can be cleared silently.
    for (const distance of [30, 34, 38, 40]) {
      for (let direction = 0; direction < 72; direction++) {
        const angle = Math.ceil(direction / 2) * Math.PI / 36 * (direction % 2 ? -1 : 1);
        const center = arrival.clone().addScaledVector(tangent, distance * Math.cos(angle))
          .addScaledVector(right, distance * Math.sin(angle));
        center.y = this.config.groundLevel || 0;
        if (distance > horizontalLimit) continue;
        // Leave enough viewing distance to frame infantry and high helicopters
        // together, even at the bottom of the player's altitude cycle.
        if (Math.hypot(center.x - observer.x, center.z - observer.z) < 32) continue;
        const removed = new Set();
        for (const building of this._buildingBounds) {
          const blocks = intersects(building, center.x, center.z, FIELD_RADIUS + 2) ||
            blocksFieldSight(building, observer, center);
          if (blocks) removed.add(building.featureId);
        }
        if (!selected || removed.size < selected.removed.size) selected = { center, removed };
      }
    }
    if (!selected) throw new Error(`Patch1: Unable to prepare a clear spawn field for encounter ${index + 1}.`);
    const groups = [];
    if (!encounter.composition?.some(type => type.startsWith('boss'))) {
      const forward = selected.center.clone().sub(arrival).setY(0).normalize();
      const side = new THREE.Vector3(forward.z, 0, -forward.x);
      for (const layer of ['ground', 'air']) {
        const angles = layer === 'ground' ? [-55, 0, 55] : [-65, 0, 65];
        for (const [slot, degrees] of angles.entries()) {
          const angle = THREE.MathUtils.degToRad(degrees);
          const preferredDistance = layer === 'ground' ? (slot === 1 ? 40 : 32) : (slot === 1 ? 30 : 38);
          const distance = Math.min(preferredDistance, horizontalLimit);
          const center = arrival.clone().addScaledVector(forward, distance * Math.cos(angle))
            .addScaledVector(side, distance * Math.sin(angle));
          center.y = this.config.groundLevel || 0;
          groups.push({ center, radius: FIELD_RADIUS, layer });
        }
      }
    } else {
      groups.push({ center: selected.center, radius: FIELD_RADIUS });
    }
    const removed = new Set(selected.removed);
    for (const group of groups) {
      for (const building of this._buildingBounds) {
        if (intersects(building, group.center.x, group.center.z, FIELD_RADIUS + 2) ||
            blocksFieldSight(building, observer, group.center)) removed.add(building.featureId);
      }
    }
    // _destroyGlbBuildings removes geometry and colliders without collapse effects.
    // Prepare all sites before the map is first shown.
    this._destroyGlbBuildings(removed, selected.center);
    const center = groups.reduce((sum, group) => sum.add(group.center), new THREE.Vector3()).divideScalar(groups.length);
    const radius = Math.max(...groups.map(group => group.center.distanceTo(center) + group.radius));
    this.patch1Fields.set(index, { center, radius, groups, removedBuildings: removed.size });
  }
  originalPopulate.call(this);
  // Clear decorative obstacles too; their resources remain owned by Stage.
  for (const prop of this.destructibles) {
    if ([...this.patch1Fields.values()].some(field => field.groups.some(group =>
      Math.hypot(prop.group.position.x - group.center.x, prop.group.position.z - group.center.z) < FIELD_RADIUS + 3))) {
      prop.group.visible = false;
      prop.hp = 0;
    }
  }
};

EnemyManager.prototype._spawnEncounter = function (encounter, progress, stage, encounterIndex,
  targetList = this.engagementEnemies, isRouteEnemy = false, playerPosition = null) {
  if (isRouteEnemy) return originalSpawn.call(this, encounter, progress, stage, encounterIndex, targetList, true, playerPosition);
  const field = stage.patch1Fields?.get(encounterIndex);
  if (!field) throw new Error(`Patch1: Missing spawn field for encounter ${encounterIndex}`);
  const composition = encounter.composition || [encounter.type || 'ground'];
  const baseCount = (encounter.count || composition.length) * 2;
  const spreadWave = field.groups.length === 6;
  const groundTypes = composition.filter(type => type !== 'heli');
  const airTypes = composition.filter(type => type === 'heli');
  // Four ground enemies and two aircraft per group replace the dense 32-enemy wave.
  const wave = spreadWave ? field.groups.flatMap((group, groupIndex) => {
    const types = group.layer === 'air' ? airTypes : groundTypes;
    const members = group.layer === 'air' ? 2 : 4;
    if (!types.length) return [];
    return Array.from({ length: members }, (_, member) => ({
      type: types[(groupIndex * members + member) % types.length], groupIndex,
    }));
  }) : Array.from({ length: baseCount }, (_, i) => ({ type: composition[i % composition.length], groupIndex: 0 }));
  const count = wave.length;
  const typeSlots = new Map();
  for (let i = 0; i < count; i++) {
    const { type, groupIndex } = wave[i];
    // Give members distinct positions inside their assigned ground/air group.
    const slot = typeSlots.get(type) || 0;
    typeSlots.set(type, slot + 1);
    const group = field.groups[groupIndex];
    const angle = (i + Math.floor(slot / field.groups.length)) * Math.PI * (3 - Math.sqrt(5));
    const radius = Math.sqrt(((Math.floor(slot / field.groups.length) % 5) + 0.5) / 5) * (group.radius - 3);
    const position = group.center.clone().add(new THREE.Vector3(Math.cos(angle) * radius, 0, Math.sin(angle) * radius));
    const airborne = type === 'heli' || type === 'bossA' || type === 'boss' || type === 'bossE' || type === 'bossF';
    position.y = (this.stageConfig.groundLevel || 0) + (type === 'heli'
      ? this._getHeliSpawnHeight() : type === 'bossF' ? CONFIG.enemy.bossF.flightHeight : airborne ? 26 : type === 'tank' || type === 'bossB' ? 0.2 : 0);
    const arrival = stage.curve.getPointAt(encounter.t);
    const maxHeight = Math.sqrt(Math.max(0, CONFIG.enemy.maxSpawnDistance ** 2 -
      (position.x - arrival.x) ** 2 - (position.z - arrival.z) ** 2));
    position.y = Math.min(position.y, arrival.y + maxHeight);
    const enemy = new Enemy(this.scene, type, position, this.difficulty, this.stageConfig);
    enemy.stage = stage;
    enemy.onDestroyed = destroyed => this.recordDestroyed(destroyed.type);
    enemy.encounterIndex = encounterIndex;
    enemy.isRouteEnemy = false;
    enemy.patch1Field = group;
    targetList.push(enemy);
    this.enemies.push(enemy);
    this.spawnHistory.push({ type, position: position.clone(), spawnProgress: encounter.t,
      encounterIndex, isRouteEnemy: false, groupIndex, timestamp: Date.now() });
  }
};

Player.prototype.update = function (dt, input, effects, stage, speed, options = {}) {
  const index = options.fixedHover ? stage.config.engagements.findIndex(encounter =>
    Math.abs(encounter.t - this.railProgress) * stage.config.totalLength < 0.05) : -1;
  const field = options.fixedHover && stage.patch1Fields?.get(index);
  if (field) {
    const observer = this.snapCameraOnNextUpdate
      ? stage.curve.getPointAt(Math.max(0, this.railProgress - 3 / stage.config.totalLength)) : this.camera.position;
    const height = this.snapCameraOnNextUpdate ? this.mesh.position.y + 0.6
      : this.camera.position.y - this.appliedCameraShake.y;
    const distance = Math.hypot(field.center.x - observer.x, field.center.z - observer.z);
    const composition = stage.config.engagements[index].composition || [stage.config.engagements[index].type];
    const ground = stage.config.groundLevel || 0;
    const top = ground + (composition.some(type => ['heli', 'bossA', 'boss', 'bossE', 'bossF'].includes(type)) ? 36 : 6);
    const nearestDistance = Math.max(1, Math.min(...field.groups.map(group =>
      Math.hypot(group.center.x - observer.x, group.center.z - observer.z) - (group.radius - 3))));
    const lowerPitch = Math.atan2(ground + 1 - height, nearestDistance);
    const upperPitch = Math.atan2(top - height, nearestDistance);
    const pitch = (lowerPitch + upperPitch) / 2;
    const focus = field.center.clone().setY(height + Math.tan(pitch) * distance);
    const direction = field.center.clone().sub(observer).setY(0).normalize();
    const side = new THREE.Vector3(direction.z, 0, -direction.x);
    const halfWidth = Math.max(...field.groups.map(group => {
      const offset = group.center.clone().sub(observer);
      return Math.atan2(Math.abs(offset.dot(side)) + group.radius, Math.max(1, offset.dot(direction) - group.radius));
    }));
    const horizontalFov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(halfWidth) / this.camera.aspect));
    // Keep the normal lens for dispersed waves: mouse/arrow aiming pans toward
    // the side groups instead of shrinking all six into one wide-angle view.
    const hoverFov = field.groups.length === 6 ? 60
      : Math.max(60, horizontalFov + 8, THREE.MathUtils.radToDeg(upperPitch - lowerPitch) + 8);
    options = { ...options, hoverLookTarget: focus, hoverFov };
  }
  return originalPlayerUpdate.call(this, dt, input, effects, stage, speed, options);
};

Enemy.prototype.update = function (dt, ...args) {
  const attack = originalEnemyUpdate.call(this, dt, ...args);
  const field = this.alive && this.patch1Field;
  if (!field) return attack;
  const offset = this.mesh.position.clone().sub(field.center);
  offset.y = 0;
  offset.clampLength(0, field.radius - 3);
  const correction = new THREE.Vector3(field.center.x + offset.x - this.mesh.position.x, 0,
    field.center.z + offset.z - this.mesh.position.z);
  this.mesh.position.add(correction);
  this.boundingSphere.center.add(correction);
  if (attack) for (const shot of attack.shots || [attack]) shot.origin.add(correction);
  return attack;
};
