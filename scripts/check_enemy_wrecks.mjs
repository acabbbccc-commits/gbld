import assert from 'node:assert/strict';
import * as THREE from 'three';

// Game's module-level test flag reads the URL; no browser/renderer is needed
// for exercising real Enemy/EnemyManager geometry and destruction lifecycles.
globalThis.window = { location: { search: '?test' } };
const { PATCH8_MAX_WRECKS, getPatch8WreckStats } = await import('../src/Patch8.js');
const { Enemy } = await import('../src/Enemy.js');
const { EnemyManager } = await import('../src/EnemyManager.js');
const { Game } = await import('../src/Game.js');
const { SpiderTank2 } = await import('../make_tank_glb/spider_tank2.js');

const scene = new THREE.Scene();
const config = { groundLevel: 7, engagements: [], routeEnemies: [] };
const manager = new EnemyManager(scene, config);
const player = new THREE.Vector3(100, 20, 100);
const records = [];
const allGeometries = new Set(), allMaterials = new Set();
let sharedDisposals = 0;

function spawn(type, route = false, variant = 'mobile') {
  const airborne = ['heli', 'bossA', 'boss'].includes(type);
  const enemy = new Enemy(scene, type === 'bossC' ? 'bossB' : type,
    new THREE.Vector3(0, config.groundLevel + (airborne ? 26 : 0), 0), 'hard', config);
  if (type === 'bossC') {
    // Mirrors Patch2's per-instance updater: it captures Enemy.update only
    // after the patches load, and delegates to that updater when dead.
    enemy.dispose();
    const spider = new SpiderTank2();
    enemy.type = type;
    enemy.mesh = spider.group;
    enemy.mesh.position.set(0, config.groundLevel, 0);
    enemy.mesh.userData.turret = spider.turret;
    enemy.mesh.userData.muzzles = [spider.muzzle];
    enemy.spiderTank = spider;
    scene.add(enemy.mesh);
    const update = enemy.update;
    enemy.update = function (...args) {
      if (!this.alive) return update.apply(this, args);
      spider.update(args[0]);
      return update.apply(this, args);
    };
  }
  if (type === 'ground') enemy.variant = variant;
  enemy.encounterIndex = -1;
  enemy.isRouteEnemy = route;
  enemy.onDestroyed = (destroyed, options) => {
    manager.recordDestroyed(destroyed.type);
    records.push({ enemy: destroyed, options });
  };
  manager.enemies.push(enemy);
  (route ? manager.routeEnemies : manager.engagementEnemies).push(enemy);
  return enemy;
}

function trackSharedResources(mesh) {
  if (!allGeometries.has(mesh.geometry)) {
    allGeometries.add(mesh.geometry);
    mesh.geometry.addEventListener('dispose', () => sharedDisposals++);
  }
  if (!allMaterials.has(mesh.material)) {
    allMaterials.add(mesh.material);
    mesh.material.addEventListener('dispose', () => sharedDisposals++);
  }
}

function assertWreck(enemy) {
  assert.equal(enemy.alive, false);
  assert.equal(enemy.deathState, 'patch8-wreck');
  assert.equal(enemy.mesh.children.length, 1, 'Combat parts must be removed');
  const wreck = enemy.mesh.children[0];
  assert.equal(wreck.isMesh, true);
  assert.equal(wreck.name, 'patch8-wreck');
  assert.equal(wreck.geometry.groups.length, 0, 'One material draw per wreck');
  assert.equal(Array.isArray(wreck.material), false);
  assert.equal(enemy.originalMaterials.length, 0);
  assert.equal(enemy.mesh.userData.turret, undefined);
  assert.equal(enemy.mesh.userData.muzzles, undefined);
  assert.equal(enemy.attackWarning, false);
  trackSharedResources(wreck);
  return wreck;
}

// All enemy types, both infantry variants, legacy boss alias and both manager
// lists. Lethal weapon hits that suppress separate explosions still swap models.
const cases = ['heli', 'tank', 'ground', 'ground', 'bossA', 'bossB', 'bossC', 'boss'];
for (const [index, type] of cases.entries()) {
  const enemy = spawn(type, index % 2 === 0, index === 3 ? 'steady' : 'mobile');
  enemy.mesh.rotation.y = .4;
  const root = enemy.mesh;
  const combatChildren = [...root.children];
  const originalScale = root.scale.clone();
  let geometryDisposals = 0, materialDisposals = 0;
  const geometries = new Set(), materials = new Set();
  root.traverse(part => {
    if (!part.isMesh) return;
    geometries.add(part.geometry);
    materials.add(part.material);
  });
  geometries.forEach(geometry => geometry.addEventListener('dispose', () => geometryDisposals++));
  materials.forEach(material => material.addEventListener('dispose', () => materialDisposals++));
  const oldHP = enemy.hp;
  assert.equal(enemy.takeDamage(1), 0);
  assert.equal(enemy.hp, oldHP - 1);
  assert.equal(enemy.mesh, root);
  assert.deepEqual(enemy.mesh.children, combatChildren, 'Nonlethal hits must keep combat models');
  const suppressed = index % 2 === 0;
  const beforeCallbacks = records.length;
  assert.equal(enemy.takeDamage(99999, { destructionEffects: !suppressed }), enemy.scoreValue);
  const wreck = assertWreck(enemy);
  assert.equal(records.length, beforeCallbacks + 1);
  assert.equal(records.at(-1).options.destructionEffects, !suppressed);
  assert.equal(enemy.takeDamage(99999), 0, 'Score/callback must happen only once');
  assert.equal(records.length, beforeCallbacks + 1);
  assert.equal(enemy.mesh, root, 'Position/root identity must be retained');
  assert.ok(enemy.mesh.scale.equals(originalScale));
  assert.equal(enemy.mesh.rotation.y, .4);
  assert.equal(geometryDisposals, geometries.size, 'Release each live geometry once');
  assert.equal(materialDisposals, materials.size, 'Release each live material once');
  assert.ok(wreck.geometry.attributes.position.count / 3 <= 300);
  assert.equal(enemy.spiderTank, null);
}
assert.equal(allMaterials.size, 1, 'All wrecks share one material');
assert.equal(allGeometries.size, 7, 'Seven distinct baked models including infantry variants');

const aircraft = manager.enemies.filter(enemy => ['heli', 'bossA'].includes(enemy.type));
const startHeights = aircraft.map(enemy => enemy.mesh.position.y);
manager.update(.1, player);
assert.ok(aircraft.every((enemy, i) => enemy.mesh.position.y < startHeights[i]), 'Aircraft must fall');
for (const enemy of manager.enemies) assert.equal(enemy.update(0, player), null, 'Wrecks cannot attack');
for (let i = 0; i < 110; i++) manager.update(1 / 60, player);
for (const enemy of manager.enemies) {
  enemy.mesh.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(enemy.mesh);
  assert.ok(bounds.min.y >= config.groundLevel, `${enemy.type} wreck intersects street`);
  assert.ok(bounds.min.y < config.groundLevel + .15, `${enemy.type} wreck did not land`);
}
for (let i = 0; i < 170; i++) manager.update(1 / 60, player);
assert.equal(manager.enemies.length, 0, 'Both manager lists must remove expired wrecks');
assert.equal(scene.getObjectByName('patch8-wreck'), undefined);
assert.equal(sharedDisposals, 0, 'Expiry must retain shared GPU resources');
assert.equal(getPatch8WreckStats(scene).free, PATCH8_MAX_WRECKS);

// Reuse identity, fixed cap under mass destruction, reset and idempotent dispose.
const victims = [];
for (let i = 0; i < PATCH8_MAX_WRECKS + 7; i++) {
  const enemy = spawn('tank', i % 2 === 0);
  enemy.takeDamage(99999);
  victims.push(enemy);
  assertWreck(enemy);
  assert.ok(getPatch8WreckStats(scene).active <= PATCH8_MAX_WRECKS);
}
assert.equal(victims.filter(enemy => enemy.markedForRemoval).length, 7);
assert.equal(getPatch8WreckStats(scene).active, PATCH8_MAX_WRECKS);
const reusedMesh = victims.at(-1).mesh.children[0];
manager.reset();
assert.equal(getPatch8WreckStats(scene).active, 0);
assert.equal(getPatch8WreckStats(scene).free, PATCH8_MAX_WRECKS);
assert.equal(sharedDisposals, 0, 'Reset must retain shared GPU resources');
const again = spawn('heli');
again.takeDamage(99999);
assert.equal(assertWreck(again), reusedMesh, 'Reset should reuse an existing mesh');
const next = spawn('bossB');
next.takeDamage(99999);
const remaining = assertWreck(next);
again.dispose();
again.dispose();
assert.equal(remaining.parent, next.mesh, 'Disposing one wreck must not remove another');
assert.equal(sharedDisposals, 0);
manager.dispose();
assert.equal(getPatch8WreckStats(scene).free, PATCH8_MAX_WRECKS);

// The final shot can stop gameplay updates immediately. Wrecks must still
// expire on win/loss/credits screens, while pause and living enemies stay still.
const originalPerformance = globalThis.performance;
globalThis.requestAnimationFrame = () => 0;
let frameMs = 0;
globalThis.performance = { now: () => frameMs };
try {
  const game = Object.create(Game.prototype);
  Object.assign(game, { scene, enemyManager: manager, state: 'paused',
    camera: new THREE.PerspectiveCamera(), help: { update() {} },
    ui: { updateOffscreenEngagementIndicators() {} }, stage: { destructibles: [] },
    clock: { getDelta: () => .05 }, renderer: { render() {} } });
  const alive = spawn('tank');
  const livePosition = alive.mesh.position.clone();
  for (const state of ['victory', 'gameover', 'ending']) {
    const enemy = spawn('heli');
    enemy.takeDamage(99999);
    const startPosition = enemy.mesh.position.clone();
    game.state = 'paused';
    for (let i = 0; i < 100; i++) { frameMs += 50; game._animate(); }
    assert.ok(enemy.mesh.position.equals(startPosition), 'Pause must freeze wrecks');
    assert.equal(getPatch8WreckStats(scene).active, 1);
    game.state = state;
    for (let i = 0; i < 85; i++) { frameMs += 50; game._animate(); }
    assert.equal(getPatch8WreckStats(scene).active, 0, `${state} must expire final wrecks`);
    assert.equal(enemy.mesh.parent, null);
    assert.ok(alive.mesh.position.equals(livePosition), 'Final screen must not advance living enemies');
  }
  manager.dispose();
} finally {
  globalThis.performance = originalPerformance;
}

console.log(JSON.stringify({ checks: 'all enemy types, nonlethal/lethal damage, score/callbacks, missile options, crash/fall, both manager lists, floor contact, expiry, pool cap, reset/reuse, shared-resource lifetime, pause and final screens',
  stats: getPatch8WreckStats(scene) }, null, 2));
