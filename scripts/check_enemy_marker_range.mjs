import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CONFIG } from '../src/config.js';
import { UI } from '../src/UI.js';
import { Help } from '../src/Help.js';

// Exercise real projection and marker methods without starting WebGL or audio.
function element() {
  const classes = new Set();
  return {
    dataset: {}, style: { setProperty() {} }, removed: false,
    setAttribute() {}, appendChild() {}, append() {}, addEventListener() {},
    remove() { this.removed = true; },
    classList: {
      add(name) { classes.add(name); },
      remove(name) { classes.delete(name); },
      contains(name) { return classes.has(name); },
      toggle(name, enabled) { enabled ? classes.add(name) : classes.delete(name); },
    },
  };
}
globalThis.window = { innerWidth: 1000, innerHeight: 700, location: { search: '?test' } };
globalThis.document = { createElement: element, body: element(), head: element(), querySelectorAll: () => [], getElementById: () => null };
let savedHelpSettings = null;
globalThis.localStorage = { getItem: () => savedHelpSettings };

const camera = new THREE.PerspectiveCamera(60, 1000 / 700, 0.1, 1000);
camera.position.set(100, 20, 200);
camera.lookAt(100, 20, 100);
camera.updateMatrixWorld(true);
const ui = Object.assign(Object.create(UI.prototype), {
  markers: new Map(), offscreenEnemyIndicators: new Map(), markerContainer: element(),
});
const enemy = { alive: true, type: 'heli', mesh: { position: new THREE.Vector3() } };
const place = (x, y, z) => enemy.mesh.position.copy(camera.position).add(new THREE.Vector3(x, y, z));
const update = (enabled = () => true) => ui.updateMarkers([{ enemy, pos: enemy.mesh.position }], camera, enabled);
const visible = () => Boolean(ui.markers.get(enemy)?.classList.contains('is-visible'));

// Use the real settings loader and type mapping for ordinary tank markers.
const defaultHelp = new Help();
enemy.type = 'tank';
place(0, 0, -40);
for (const difficulty of ['tutorial', 'easy', 'hard', 'hell']) {
  update(target => defaultHelp.isEnemyMarkerEnabled(target.type, difficulty));
  assert.ok(visible(), `${difficulty}: ordinary tanks must show markers by default`);
}
savedHelpSettings = JSON.stringify({ hard: { enemyMarkerTank: false } });
const savedHelp = new Help();
update(target => savedHelp.isEnemyMarkerEnabled(target.type, 'hard'));
assert.equal(visible(), false, 'An explicitly saved tank marker OFF setting must be preserved');
assert.ok(savedHelp.isEnemyMarkerEnabled('tank', 'hell'), 'Missing saved settings must enable tank markers');
savedHelpSettings = null;
enemy.type = 'heli';

place(0, 0, -CONFIG.weapon.maxRange);
update();
assert.ok(visible(), 'An enemy exactly at the range boundary must have a marker');
const previous = ui.markers.get(enemy);
place(0, 0, -CONFIG.weapon.maxRange - 0.001);
update();
assert.equal(ui.markers.has(enemy), false, 'An on-screen enemy just beyond range must have no marker');
assert.ok(previous.removed, 'Moving out of range must remove the existing marker');

place(0, 30, -75);
update();
assert.equal(visible(), false, 'Range must include altitude, even when forward distance is under 80m');
place(0, 0, -40);
update();
assert.ok(visible(), 'Returning into range must restore the marker');
update(() => false);
assert.equal(visible(), false, 'Help settings must still disable in-range markers');
enemy.alive = false;
update();
assert.equal(visible(), false, 'Dead enemies must not have markers');
enemy.alive = true;
place(0, 0, 40);
update();
assert.equal(visible(), false, 'In-range enemies behind the camera must stay hidden');

place(40, 0, -20);
ui.updateOffscreenEngagementIndicators([enemy], camera, true);
assert.ok(ui.offscreenEnemyIndicators.get(enemy)?.classList.contains('is-visible'),
  'An in-range off-screen engagement enemy must have an edge indicator');
const indicator = ui.offscreenEnemyIndicators.get(enemy);
place(90, 0, -20);
ui.updateOffscreenEngagementIndicators([enemy], camera, true);
assert.equal(ui.offscreenEnemyIndicators.has(enemy), false, 'Out-of-range edge indicators must be removed');
assert.ok(indicator.removed, 'Moving out of range must remove the old edge indicator');
place(40, 0, -20);
ui.updateOffscreenEngagementIndicators([enemy], camera, true);
ui.updateOffscreenEngagementIndicators([enemy], camera, false);
assert.equal(ui.offscreenEnemyIndicators.size, 0, 'Disabled edge indicators must remain disabled');

const help = Object.assign(Object.create(Help.prototype), {
  guidanceActionElement: { hidden: true, messageElement: {} },
  projectedStreetObjectPosition: new THREE.Vector3(),
  isEnabled: (_, id) => id === 'guidanceActions',
  isEnemyMarkerEnabled: () => true,
});
const guidance = () => help._updateActionGuidance({
  difficulty: 'tutorial', state: 'playing', missileAmmo: 0, camera, enemies: [enemy],
});
place(0, 0, -80.001);
guidance();
assert.equal(help.guidanceActionElement.hidden, true, 'Guidance must not advertise hidden out-of-range markers');
place(0, 0, -80);
guidance();
assert.equal(help.guidanceActionElement.hidden, false, 'Guidance must still describe in-range markers');

// Verify the actual airborne override cannot bypass the shared range check.
await import('../src/Patch3.js');
for (const type of ['heli', 'bossA', 'boss']) {
  enemy.type = type;
  place(0, 0, -40);
  update(() => false);
  assert.ok(visible(), `${type}: the airborne override must still enable in-range markers`);
  place(0, 0, -80.001);
  update(() => false);
  assert.equal(ui.markers.has(enemy), false, `${type}: the airborne override must not enable out-of-range markers`);
}
enemy.type = 'tank';
place(0, 0, -40);
update(() => false);
assert.equal(visible(), false, 'Ground marker settings must still apply with Patch3 active');

const originalRange = CONFIG.weapon.maxRange;
try {
  CONFIG.weapon.maxRange = 30;
  update();
  assert.equal(visible(), false, 'Marker range must follow CONFIG.weapon.maxRange');
  place(0, 0, -30);
  update();
  assert.ok(visible(), 'The configured boundary must remain inclusive');
} finally {
  CONFIG.weapon.maxRange = originalRange;
}
ui.updateMarkers([], camera);
assert.equal(ui.markers.size, 0, 'Clearing markers must still remove all entries');
console.log('PASS: enemy marker range, 3D distance, boundary crossings, Help, edge indicators and Patch3 override.');
