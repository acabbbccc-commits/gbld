import assert from 'node:assert/strict';
import * as THREE from 'three';
globalThis.window = { location: { search: '?test' }, innerWidth: 1000, innerHeight: 700 };
const element = () => ({ dataset: {}, style: {}, classList: { add() {}, remove() {}, toggle() {} },
  setAttribute() {}, appendChild() {}, remove() { this.removed = true; } });
globalThis.document = { createElement: element, head: element(), querySelectorAll: () => [] };
const { Game } = await import('../src/Game.js');
const { UI } = await import('../src/UI.js');
await import('../src/Patch3.js');
// Drive real marker rendering through the patch's game-update context.
Game.prototype._update = function () {
  if (this.fail) throw new Error('test');
  return this.ui.updateMarkers(this.targets, this.camera, this.enabled);
};
await import('../src/Patch27.js');
const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
camera.updateMatrixWorld(true);
const ui = Object.assign(Object.create(UI.prototype), { markers: new Map(), markerContainer: element() });
let active = true;
const targets = ['ground', 'tank', 'heli', 'bossA'].map(type => ({
  enemy: { alive: true, type }, pos: new THREE.Vector3(0, 0, -20),
}));
const game = Object.assign(Object.create(Game.prototype), {
  ui, camera, targets, enabled: () => true,
  enemyManager: { hasActiveEnemies: () => active },
});
game._update();
assert.equal(ui.markers.size, 4);
const infantryMarker = ui.markers.get(targets[0].enemy);
active = false;
game._update();
assert.equal(ui.markers.has(targets[0].enemy), false);
assert.ok(infantryMarker.removed);
assert.equal(ui.markers.size, 3);
active = true;
game._update();
assert.equal(ui.markers.size, 4);
game.enabled = () => false;
game._update();
assert.equal(ui.markers.has(targets[0].enemy), false);
assert.equal(ui.markers.has(targets[1].enemy), false);
assert.equal(ui.markers.has(targets[2].enemy), true);
game.enabled = () => true;
targets[0].pos.z = -100;
game._update();
assert.equal(ui.markers.has(targets[0].enemy), false);
active = false;
game.fail = true;
assert.throws(() => game._update(), /test/);
targets[0].pos.z = -20;
ui.updateMarkers(targets, camera);
assert.equal(ui.markers.has(targets[0].enemy), true, 'Exception must clear update context');
console.log('Patch27: travel removal, encounter restoration, other types, Help, range and context cleanup passed.');
