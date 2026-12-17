import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Enemy } from '../src/Enemy.js';
import { AttackSelector, validateAttackLoadouts, ENEMY_ATTACK_LOADOUTS } from '../src/EnemyAttackLoadouts.js';
import { ReplayRecording, ReplayPlayback, REPLAY_SETTINGS } from '../src/Replay.js';

assert(validateAttackLoadouts());
assert.throws(() => validateAttackLoadouts({ heli: { droneBay: ['swarm'] } }), /Unsupported/);
assert.throws(() => validateAttackLoadouts({ heli: { primary: ['swarm'] } }), /Unsupported/);
assert.throws(() => validateAttackLoadouts({ heli: { primary: ['missing'] } }), /Unsupported/);
for (const type of Object.keys(ENEMY_ATTACK_LOADOUTS).filter(id => !id.includes(':'))) {
  for (const difficulty of ['tutorial', 'easy', 'hard', 'hell']) {
    const selector = new AttackSelector(type, difficulty, () => .99);
    for (const weapon of Object.keys(selector.loadout)) {
      const s = selector.state(weapon);
      if (difficulty === 'tutorial') assert.equal(s.pattern.strong, false);
      assert(selector.loadout[weapon].includes(s.id));
    }
  }
}
const selector = new AttackSelector('heli', 'hell', () => .99);
assert.equal(selector.state().id, 'burst');
assert.equal(selector.fired(), .22); selector.advance(.22);
assert.equal(selector.fired(), .22); selector.advance(.22);
assert.equal(selector.fired(), null);
assert.equal(selector.state().id, 'single', 'Cooldown must block consecutive strong attacks');
selector.fired(); selector.advance(5);
assert.equal(selector.state().id, 'burst');

globalThis.window = { location: { search: '?test' }, addEventListener() {} };
await import('../src/Patch12.js');
await import('../src/Patch46.js');
const stageConfig = { groundLevel: 0, engagements: [], routeEnemies: [] };
for (const difficulty of ['tutorial', 'easy', 'hard', 'hell']) {
  for (const type of ['heli', 'tank', 'ground', 'bossA', 'bossB', 'bossC', 'bossD', 'bossE', 'bossF']) {
    const scene = new THREE.Scene();
    const enemy = new Enemy(scene, type === 'bossC' ? 'bossB' : type, new THREE.Vector3(0, 20, 25), difficulty, stageConfig);
    if (type === 'bossC') enemy.type = 'bossC';
    const target = new THREE.Vector3(0, 10, 0);
    let shots = 0;
    const emittedWeapons = new Set();
    for (let i = 0; i < 1600; i++) {
      const result = enemy.update(.05, target);
      if (!result) continue;
      const attack = result.shots || [result];
      assert(new Set(attack.map(s => s.weaponId || 'primary')).size <= (difficulty === 'hell' ? 3 : difficulty === 'hard' ? 2 : 1));
      for (const shot of attack) {
        shots++;
        emittedWeapons.add(shot.weaponId || 'primary');
        assert.equal(shot.sourceEnemyType, type);
        assert(shot.patternId);
        if (difficulty === 'tutorial') assert(!['burst', 'swarm'].includes(shot.patternId));
        if (type === 'bossE') assert(enemy.hatchOpenAmount >= .9);
      }
    }
    assert(shots > 0, `${type}/${difficulty} never fired`);
    for (const weapon of Object.keys(ENEMY_ATTACK_LOADOUTS[type])) assert(emittedWeapons.has(weapon), `${type}/${difficulty}/${weapon} never fired`);
    const timer = enemy.attackTimer;
    assert.equal(enemy.update(0, target), null);
    assert.equal(enemy.attackTimer, timer);
    enemy.alive = false;
    assert.equal(enemy.update(.05, target), null);
    enemy.dispose();
  }
}

const scene = new THREE.Scene(); scene.add(new THREE.AmbientLight());
const player = new THREE.Group();
const body = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
player.add(body); scene.add(player); player.visible = false;
const enemy = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()); scene.add(enemy);
enemy.position.z = 20;
const building = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial()); scene.add(building);
building.position.set(50, 0, 0);
const instanced = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 2); scene.add(instanced);
const lineGeometry = new THREE.InstancedBufferGeometry();
lineGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
const lineData = new THREE.InstancedInterleavedBuffer(new Float32Array([0, 0, 0, 1, 1, 1]), 6, 1);
lineGeometry.setAttribute('instanceStart', new THREE.InterleavedBufferAttribute(lineData, 3, 0));
lineGeometry.instanceCount = 1;
const line = new THREE.Mesh(lineGeometry, new THREE.MeshBasicMaterial()); scene.add(line);
line.material.onBeforeCompile = shader => { shader.vertexShader += '\n// replay test'; };
line.material.customProgramCacheKey = () => 'test-replay';
instanced.setMatrixAt(0, new THREE.Matrix4().makeTranslation(3, 4, 5)); instanced.count = 1;
const game = { scene, player: { mesh: player }, enemyManager: { enemies: [{ mesh: enemy, alive: true, type: 'tank' }] } };
const recording = new ReplayRecording(); recording.capture(game, 0, true);
const recordedLine = recording.frames[0].nodes.find(n => n.id === line.uuid);
assert(recordedLine.geometry.attributes.instanceStart.data.isInstancedInterleavedBuffer, 'Line instance divisors must survive recording');
assert.equal(recordedLine.material.onBeforeCompile, line.material.onBeforeCompile);
assert.equal(recordedLine.material.customProgramCacheKey(), 'test-replay');
lineData.array[0] = 99; lineData.needsUpdate = true;
assert.equal(recordedLine.geometry.attributes.instanceStart.getX(0), 0, 'Line history must retain the pre-destruction buffer');
assert(recording.frames[0].nodes.some(n => n.id === body.uuid), 'External camera must show hidden FPS player');
const originalIndex = recording.frames[0].nodes.find(n => n.id === building.uuid).geometry.index.array.slice();
building.geometry.index.array.fill(0); building.geometry.index.needsUpdate = true;
player.position.x = 10;
enemy.position.z = 15;
recording.event('building-destroyed', { id: building.uuid });
recording.capture(game, .1);
assert.deepEqual(recording.frames[0].nodes.find(n => n.id === building.uuid).geometry.index.array, originalIndex);
const playback = new ReplayPlayback(recording);
playback.update(.05);
assert(Math.abs(playback.target.x - 5) < .001, 'Positions must interpolate');
for (const view of ['front', 'side', 'overhead', 'enemy']) for (let variant = 0; variant < 3; variant++) {
  playback.view = view; playback.variant = variant; playback.update(0);
  assert(playback.camera.position.toArray().every(Number.isFinite));
}
playback.paused = true;
const time = playback.time; playback.update(1); assert.equal(playback.time, time);
scene.remove(enemy); game.enemyManager.enemies.length = 0;
recording.capture(game, .1, true);
playback.time = .2; playback.view = 'enemy'; playback.update(0);
assert.equal(playback.view, 'side');
assert.equal(recording.templates.get(enemy.uuid).visible, false);
assert.deepEqual(recording.templates.get(instanced.uuid).instanceMatrix.array.slice(0, 16), instanced.instanceMatrix.array.slice(0, 16));
for (let i = 0; i < 400; i++) recording.capture(game, .1);
assert(recording.frames.at(-1).time - recording.frames[0].time <= REPLAY_SETTINGS.seconds + .11);
assert(recording.bytes <= REPLAY_SETTINGS.maxBytes);
assert.equal(recording.templates.has(enemy.uuid), false, 'Expired enemy resources must be released');
playback.dispose(); recording.dispose(); assert.equal(recording.templates.size, 0);
console.log('PASS difficulty loadouts, all active enemy/weapon paths, pause/death, replay interpolation/destruction/instances/views/ring-buffer/disposal.');
