import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CONFIG } from '../src/config.js';

globalThis.window = { location: { search: '?test' }, innerWidth: 1200, innerHeight: 800, addEventListener() {} };
globalThis.document = {
  createElement: () => ({ dataset: {} }), head: { appendChild() {} }, querySelectorAll: () => [],
};
const saves = new Map();
globalThis.localStorage = { getItem: key => saves.get(key) ?? null, setItem: (key, value) => saves.set(key, value) };
const { Game } = await import('../src/Game.js');
const { Enemy } = await import('../src/Enemy.js');
const { EnemyManager } = await import('../src/EnemyManager.js');
// Keep real weapon, damage, score and resupply methods; stub the rendering/start boundary.
Game.prototype._startGame = function (difficulty) {
  this.state = 'playing'; this.difficulty = difficulty;
  this.destroyedObjectProgress = 0; this.missileAmmo = 0;
};
await import('../src/Patch3.js');
await import('../src/Patch8.js');
const { PARTS_SETTINGS } = await import('../src/Patch23.js');
const noop = () => {};

function fixture(difficulty = 'hard', equipped = []) {
  saves.set(PARTS_SETTINGS.storageKey + '-test', JSON.stringify({ version: 1, stages: {
    shibuya: { gold: 0, owned: equipped, equipped, receipts: [] },
  } }));
  const game = Object.create(Game.prototype);
  const updates = [], rewards = [], positions = [];
  const config = { groundLevel: 0, streetObjectScoreValue: 25, engagements: [], routeEnemies: [] };
  Object.assign(game, {
    scene: new THREE.Scene(), stageConfig: config, state: 'start',
    stageDefinition: { id: 'shibuya', name: 'SHIBUYA' },
    camera: new THREE.PerspectiveCamera(), missiles: [], input: {},
    player: { score: 0, lives: 5, fire: noop, addScore(score) { this.score += score; },
      getMuzzleWorldPosition: () => new THREE.Vector3(0, 25, 0),
      getMissileLaunchPosition: () => new THREE.Vector3(0, 25, 0),
      raycaster: new THREE.Raycaster(new THREE.Vector3(0, 25, 0), new THREE.Vector3(0, 0, -1)) },
    ui: { markers: new Map(), updateMissileAmmo: (...args) => updates.push(args),
      updateLives: noop, updateKillStreak: noop, recoilCrosshair: noop, pulseCrosshair: noop },
    help: { recordStreetObjectDestroyed: point => positions.push(point.clone()),
      notifyMissileReward: (...args) => rewards.push(args), playMissileReward: noop, flashMissileAmmo: noop },
    effects: { createMuzzleFlash: noop, triggerShake: noop, createTracer: noop,
      triggerHitStop: noop, showHitMarker: noop, createExplosion: noop, createBossDeathExplosions: noop },
    audio: { playShoot: noop, playHit: noop, playExplosion: noop, playMissileLaunch: noop },
    stage: { buildings: [], raycastBuilding: () => null, damageAt: () => null,
      damageBuildingsInRadius: noop, damageInRadius: () => [] },
    _recordKillStreakKill: noop,
  });
  game.camera.position.set(0, 25, 0);
  game.enemyManager = new EnemyManager(game.scene, config);
  game._startGame(difficulty);
  updates.length = 0;
  function spawn(type = 'heli', route = false, x = 0) {
    const enemy = new Enemy(game.scene, type, new THREE.Vector3(x, 25, -10), difficulty, config);
    enemy.onDestroyed = target => game.enemyManager.recordDestroyed(target.type);
    enemy.isRouteEnemy = route;
    game.enemyManager.enemies.push(enemy);
    (route ? game.enemyManager.routeEnemies : game.enemyManager.engagementEnemies).push(enemy);
    return enemy;
  }
  return { game, spawn, updates, rewards, positions };
}
function shoot(game, enemy, lethal = true) {
  if (lethal) enemy.hp = 1;
  game.enemyManager.raycastEnemy = () => ({ enemy, point: enemy.mesh.position.clone(), distance: 10 });
  game._handleShoot();
}
function detonate(game, position) {
  game._detonateMissile({ mesh: new THREE.Group() }, position);
}

// Import removal restores the pre-patch behavior; no heli contribution.
const baseline = fixture();
shoot(baseline.game, baseline.spawn());
assert.equal(baseline.game.destroyedObjectProgress, 0);
await import('../src/Patch28.js');

for (const difficulty of ['tutorial', 'easy', 'hard', 'hell']) {
  const f = fixture(difficulty);
  const enemy = f.spawn('heli', true);
  shoot(f.game, enemy, false);
  assert(enemy.alive);
  assert.equal(f.game.destroyedObjectProgress, 0, 'Nonlethal hit must not grant resources');
  shoot(f.game, enemy);
  assert.equal(f.game.destroyedObjectProgress, 1);
  assert.equal(f.game.player.score, enemy.scoreValue, 'Only the normal heli score is awarded');
  assert.equal(f.game.enemyManager.getDestroyedStats().heli, 1);
  assert.equal(enemy.deathState, 'patch8-wreck');
  assert.deepEqual(f.positions[0].toArray(), enemy.mesh.position.toArray());
  shoot(f.game, enemy);
  assert.equal(f.game.destroyedObjectProgress, 1, 'Wreck cannot grant a second resource');
  f.game._recordObjectDestroyed(new THREE.Vector3());
  assert.equal(f.game.destroyedObjectProgress, 2);
  shoot(f.game, f.spawn());
  assert.equal(f.game.missileAmmo, 1, 'Mixed street and heli resources reach the same threshold');
  assert.equal(f.game.destroyedObjectProgress, 0);
  assert.deepEqual(f.updates.at(-1), [1, 1]);
  assert.deepEqual(f.rewards.at(-1), [difficulty, 1]);
  assert.equal(f.game.player.score, enemy.scoreValue * 2 + 25);
  f.game.enemyManager.dispose();
}

const heliOnly = fixture();
for (let i = 0; i < 7; i++) shoot(heliOnly.game, heliOnly.spawn());
assert.equal(heliOnly.game.missileAmmo, 2, 'Seven heli kills alone grant two ammo');
assert.equal(heliOnly.game.destroyedObjectProgress, 1, 'Unused resources carry over');
heliOnly.game.enemyManager.dispose();

const blast = fixture();
const targets = [blast.spawn(), blast.spawn('heli', true, 1)];
const ground = blast.spawn('ground');
const tank = blast.spawn('tank');
const boss = blast.spawn('bossA');
for (const enemy of [...targets, ground, tank, boss]) { enemy.hp = 1; enemy.mesh.position.set(0, 25, -10); }
blast.game.stage.damageInRadius = () => [{ point: new THREE.Vector3() }];
detonate(blast.game, new THREE.Vector3(0, 25, -10));
assert([...targets, ground, tank, boss].every(enemy => !enemy.alive));
assert.equal(blast.game.missileAmmo, 1, 'One street object and two helis grant exactly one ammo');
assert.equal(blast.positions.length, 3, 'Ground, tank and boss deaths do not grant ammo resources');
blast.game.stage.damageInRadius = () => [];
detonate(blast.game, new THREE.Vector3(0, 25, -10));
assert.equal(blast.game.missileAmmo, 1);
blast.game.enemyManager.dispose();

const air = fixture();
air.game.destroyedObjectProgress = 2;
const airTarget = air.spawn(); airTarget.hp = 1;
air.game._fireAirMissile(airTarget);
for (let i = 0; i < 30 && airTarget.alive; i++) air.game._updateMissiles(1 / 60);
assert.equal(airTarget.alive, false, 'Real Patch3 homing missile must hit');
assert.equal(air.game.missileAmmo, 1);
air.game._clearMissiles();
air.game.enemyManager.dispose();

const parts = fixture('hard', ['efficient-resupply']);
parts.game._recordObjectDestroyed(new THREE.Vector3());
shoot(parts.game, parts.spawn());
assert.equal(parts.game.missileAmmo, 1, 'Patch23 equipped resupply threshold applies to heli kills');
assert.equal(CONFIG.missile.objectRewardEvery.hard, 3, 'Equipment tuning is restored after weapon calls');
parts.game.state = 'start';
parts.game._startGame('hard');
assert.equal(parts.game.destroyedObjectProgress, 0, 'A new sortie resets the shared resource counter');
parts.game.enemyManager.dispose();

const failure = fixture();
failure.game.enemyManager.raycastEnemy = () => { throw new Error('raycast failed'); };
assert.throws(() => failure.game._handleShoot(), /raycast failed/);
failure.spawn().takeDamage(1e6);
assert.equal(failure.game.destroyedObjectProgress, 0, 'Exception must release the weapon context');
failure.game.state = 'paused';
shoot(failure.game, failure.spawn());
assert.equal(failure.game.destroyedObjectProgress, 0, 'Paused context cannot grant resources');
failure.game.enemyManager.dispose();
baseline.game.enemyManager.dispose();
console.log('Patch28 heli ammo resource checks passed (all difficulties, gun, rocket, homing missile, mixed rewards, wrecks, parts and context cleanup).');
