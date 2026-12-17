import assert from 'node:assert/strict';
import * as THREE from 'three';
import '../src/Patch17.js';
import { Stage } from '../src/Stage.js';

class PropStage extends Stage {
  _buildStage() { this._buildingBounds = []; }
}
const types = ['car', 'tree', 'streetlight', 'trafficLight'];
const createStage = () => new PropStage(new THREE.Scene(), 'hard', {
  groundLevel: 7, pathPoints: [[0, 12, 0], [0, 12, 100]],
});
function spawn(stage, type, x) {
  if (type === 'tree') stage._createTree(x, 0);
  else stage._createStreetProp(x, 0, type);
  return stage.destructibles.at(-1);
}
function wreckOf(prop) {
  assert.equal(prop.hp, 0);
  assert.equal(prop.group.children.length, 1);
  const mesh = prop.group.children[0];
  assert.equal(mesh.name, `patch17-wreck-${prop.type}`);
  assert.ok(mesh.isMesh);
  assert.equal(mesh.geometry.groups.length, 0);
  assert.equal(Array.isArray(mesh.material), false);
  assert.equal(mesh.material.emissive.getHex(), 0);
  const bounds = new THREE.Box3().setFromObject(prop.group);
  assert.ok(bounds.min.y >= 7 && bounds.min.y < 7.05, `${prop.type} must sit on the street`);
  return mesh;
}

const stage = createStage();
const geometries = new Map(), materials = new Set(), disposed = new Map();
const track = resource => {
  if (disposed.has(resource)) return;
  disposed.set(resource, 0);
  resource.addEventListener('dispose', () => disposed.set(resource, disposed.get(resource) + 1));
};
for (const [index, type] of types.entries()) {
  const prop = spawn(stage, type, index * 30);
  const intact = prop.group.children.slice();
  for (const mesh of intact) { track(mesh.geometry); track(mesh.material); }
  prop.group.rotation.y = .72;
  const transform = prop.group.matrix.clone();
  prop.group.updateMatrix();
  transform.copy(prop.group.matrix);
  prop.hp = 2;
  assert.equal(stage.damageAtPoint(prop, .5).destroyed, false);
  assert.deepEqual(prop.group.children, intact, 'Nonlethal hits must keep the original model');
  const hitPosition = intact[0].getWorldPosition(new THREE.Vector3());
  stage.scene.updateMatrixWorld(true);
  const ray = new THREE.Raycaster(hitPosition.clone().add(new THREE.Vector3(0, 0, 20)), new THREE.Vector3(0, 0, -1));
  assert.equal(stage.damageAt(ray, 2)?.destroyed, true, `Ray must destroy ${type}`);
  const wreck = wreckOf(prop);
  assert.equal(prop.group.parent, stage.scene);
  prop.group.updateMatrix();
  assert.ok(prop.group.matrix.equals(transform), 'Model replacement must preserve root transform');
  assert.equal(stage.destroyedCounts[type], 1);
  assert.equal(stage.damageAtPoint(prop, 999), null);
  assert.equal(stage.damageAt(ray, 999), null, 'Wrecks must not be shootable');
  assert.deepEqual(stage.damageInRadius(prop.group.position, 20, 999), []);
  assert.equal(stage.destroyedCounts[type], 1, 'Repeated hits must not double-count');
  geometries.set(type, wreck.geometry);
  materials.add(wreck.material);
  track(wreck.geometry); track(wreck.material);
}
assert.equal(geometries.size, 4);
assert.equal(materials.size, 1);
const bulk = Array.from({ length: 480 }, (_, index) => spawn(stage, types[index % 4], 1000 + index * 10));
const blast = stage.damageInRadius(new THREE.Vector3(3400, 7, 0), 3000, 999);
assert.equal(blast.length, bulk.length, 'One radius hit must replace every destroyed prop');
for (const prop of bulk) {
  const mesh = wreckOf(prop);
  assert.equal(mesh.geometry, geometries.get(prop.type), 'Repeated types must reuse geometry');
  assert.ok(materials.has(mesh.material));
}
const destroyedProps = [...stage.destructibles].filter(prop => prop.hp === 0);
assert.ok(destroyedProps.every(prop => prop.group.parent === stage.scene),
  'Destroyed street props must remain visible during the aftermath window');
await new Promise(resolve => setTimeout(resolve, 1100));
assert.ok(destroyedProps.every(prop => prop.group.parent === null),
  'Destroyed street props must leave the stage after one second');
const survivor = spawn(stage, 'car', 9000);
const otherStage = createStage();
const otherProp = spawn(otherStage, 'tree', 0);
otherStage.damageAtPoint(otherProp);
const otherWreck = wreckOf(otherProp);
assert.notEqual(otherWreck.material, [...materials][0], 'Stages must own separate GPU resources');
stage.dispose();
assert.equal(stage.destructibles.length, 0);
assert.equal(survivor.group.parent, null);
assert.equal(stage.scene, null);
for (const [resource, count] of disposed) assert.equal(count, 1, `Resource ${resource.uuid} must be disposed once`);
assert.equal(otherProp.group.parent, otherStage.scene, 'Disposing a stage must preserve other stages');
otherStage.dispose();
const fresh = createStage(), freshProp = spawn(fresh, 'car', 0);
fresh.damageAtPoint(freshProp);
assert.notEqual(wreckOf(freshProp).geometry, geometries.get('car'));
fresh.dispose();
console.log('PASS: four street wreck models, partial/ray/radius damage, 480 simultaneous wrecks, shared geometry/material, grounded transforms, no repeat rewards, cleanup and fresh stages.');
