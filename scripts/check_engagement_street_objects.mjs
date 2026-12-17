import assert from 'node:assert/strict';
import * as THREE from 'three';
import '../src/Patch17.js';
import { spawnEngagementStreetObjects } from '../src/Patch26.js';
import { Stage } from '../src/Stage.js';
globalThis.window = { location: { search: '?test' } };
const { Game } = await import('../src/Game.js');

class TestStage extends Stage {
  _buildStage() { this._buildingBounds = []; }
}
const stage = new TestStage(new THREE.Scene(), 'hard', {
  groundLevel: 7, pathPoints: [[0, 12, 0], [0, 12, 100]],
});
const enemies = [0, 40].map(x => ({ alive: true, patch1Field: {},
  mesh: { position: new THREE.Vector3(x, 7, 25) },
  takeDamage() { this.alive = false; return 100; },
}));
spawnEngagementStreetObjects(stage, enemies, 0);
assert.equal(stage.destructibles.length, 12);
assert.deepEqual(stage.destructibles.slice(0, 6).map(prop => prop.type), ['car', 'tree', 'streetlight', 'trafficLight', 'car', 'tree']);
spawnEngagementStreetObjects(stage, enemies, 0);
assert.equal(stage.destructibles.length, 12, 'Repeated spawn must not duplicate props');
const rewards = [];
const context = {
  scene: stage.scene, stage, enemyManager: { enemies, enemyProjectiles: [] },
  _recordObjectDestroyed: point => rewards.push(point),
  player: { addScore() {} }, _recordKillStreakKill() {},
  effects: { createBossDeathExplosions() {}, createExplosion() {}, triggerShake() {} },
  audio: { playExplosion() {} },
};
stage.damageBuildingsInRadius = () => {};
const missile = { mesh: new THREE.Group() };
Game.prototype._detonateMissile.call(context, missile, enemies[0].mesh.position);
assert.equal(enemies[0].alive, false, 'Rocket must damage the enemy');
assert.equal(rewards.length, 6, 'The same rocket must destroy all six nearby props');
assert.ok(stage.destructibles.slice(0, 6).every(prop => prop.hp === 0));
assert.ok(stage.destructibles.slice(6).every(prop => prop.hp > 0));
const blocked = new TestStage(new THREE.Scene(), 'hard', stage.config);
blocked.isInsideBuilding = () => true;
spawnEngagementStreetObjects(blocked, enemies.slice(1), 1);
assert.equal(blocked.destructibles.length, 0, 'Do not spawn scenery in buildings');
stage.dispose();
blocked.dispose();
console.log('PASS: six props per ground group, no duplicate spawns, building avoidance, and simultaneous rocket enemy/scenery destruction.');
