import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { rollup } from 'rollup';
import commonjs from '@rollup/plugin-commonjs';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import * as THREE from 'three';
import { CONFIG } from '../src/config.js';
import { Player } from '../src/Player.js';
import { EnemyManager } from '../src/EnemyManager.js';

class MemoryStorage {
  data = new Map();
  failWrite = false;
  failRead = false;
  getItem(key) { if (this.failRead) throw new Error('Read blocked'); return this.data.get(key) ?? null; }
  setItem(key, value) { if (this.failWrite) throw new Error('Quota exceeded'); this.data.set(key, value); }
}

// Minimal event/DOM fixture: no browser, WebGL, audio or real user saves.
class Element {
  constructor(tag = 'div') { this.tagName = tag; this.children = []; this.dataset = {}; this.style = {}; this.listeners = {}; this.text = ''; }
  get textContent() { return this.text + this.children.map(child => child.textContent).join(' '); }
  set textContent(value) { this.text = String(value); this.replaceChildren(); }
  appendChild(child) { child.parent = this; this.children.push(child); return child; }
  append(...children) { for (const child of children) this.appendChild(child); }
  replaceChildren(...children) { for (const child of this.children) child.parent = null; this.children = []; this.append(...children); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); this.parent = null; }
  setAttribute(key, value) { this[key] = value; }
  addEventListener(type, callback) { (this.listeners[type] ||= []).push(callback); }
  focus() { document.activeElement = this; }
  querySelector(selector) {
    for (const child of this.children) {
      const matches = [...selector.matchAll(/\[data-([\w-]+)="([^"]*)"\]/g)];
      if (matches.length && matches.every(([, key, value]) => child.dataset[key.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] === value)) return child;
      if (!matches.length && child.tagName === selector) return child;
      const found = child.querySelector(selector);
      if (found) return found;
    }
    return null;
  }
  dispatch(type) {
    const event = { target: this, stopped: false, stopPropagation() { this.stopped = true; }, preventDefault() {} };
    if (this.disabled) return event;
    const path = [];
    for (let element = this; element; element = element.parent) path.push(element);
    for (const element of path) {
      for (const listener of element.listeners[type] || []) listener(event);
      if (event.stopped) break;
    }
    return event;
  }
}

const memory = new MemoryStorage();
globalThis.localStorage = memory;
globalThis.window = { location: { search: '?test' }, addEventListener() {} };
globalThis.document = {
  head: new Element('head'), body: new Element('body'), createElement: tag => new Element(tag),
  getElementById(id) { const find = element => element.id === id ? element : element.children.map(find).find(Boolean); return find(this.head) || find(this.body) || null; },
};
const { Game } = await import('../src/Game.js');
const baseStartForFixture = Game.prototype._startGame;
Game.prototype._switchStageMode = function(mode, difficulty, options) { this.stage.mode = mode; baseStartForFixture.call(this, difficulty, options); };
// Replace only renderer/stage-rebuild boundaries; test actual start, gun fire,
// street rewards, streak rewards, result handling and rocket detonation below.
Game.prototype._animate = function () { return CONFIG.weapon.maxRange; };
Game.prototype._update = function () {
  this.observed = { range: CONFIG.weapon.maxRange, interval: CONFIG.weapon.fireRate, window: CONFIG.killStreak.windowSeconds[this.difficulty] };
  if (this.throwUpdate) throw new Error('Simulation failure');
};
Game.prototype._restartGame = function () { this.state = 'start'; this.player.reset(); this.input.stopShooting(); };
const { PARTS_SETTINGS, PARTS_CATALOG, StagePartsStore, derivePartsEffects } = await import('../src/Patch23.js');
const saveKey = PARTS_SETTINGS.storageKey + '-test';
const noop = () => {};
const baseConfig = JSON.stringify(CONFIG);

const store = new StagePartsStore(memory, 'unit');
assert.deepEqual(store.stage('shibuya'), { gold: 0, owned: [], equipped: [], receipts: [] });
assert.equal(memory.getItem('unit'), null, 'Opening the shop must not grant gold or write a save');
assert.deepEqual(PARTS_SETTINGS.shopIds, PARTS_CATALOG.map(part => part.id));
assert.equal(PARTS_SETTINGS.price, 20000);
assert.equal(PARTS_CATALOG.length, 6);
assert.equal(store.buy('shibuya', 'rapid-feed').ok, false);
assert.equal(store.equip('shibuya', 'rapid-feed').ok, false);
const funding = new StagePartsStore(memory, 'test-funds');
assert.equal(funding.addTestGold('shibuya').earned, 100000);
assert.equal(funding.stage('shibuya').gold, 100000);
assert.equal(funding.stage('shinjuku').gold, 0);
memory.failWrite = true;
assert.equal(funding.addTestGold('shibuya').ok, false);
assert.equal(funding.stage('shibuya').gold, 100000, 'Failed funding saves must not change the balance');
memory.failWrite = false;
assert.equal(new StagePartsStore(memory, 'test-funds').stage('shibuya').gold, 100000);
assert.equal(store.settle('shibuya', 'easy-clear', 20000).earned, 20000);
assert.equal(store.settle('shibuya', 'easy-clear', 20000).earned, 0);
assert.equal(new StagePartsStore(memory, 'unit').settle('shibuya', 'easy-clear', 20000).earned, 0, 'Receipts must survive reopening');
assert.equal(store.buy('shibuya', 'unknown').ok, false, 'Unknown parts must not be sold');
assert.equal(store.buy('shibuya', 'rapid-feed').ok, true);
assert.deepEqual(store.stage('shibuya').equipped, [], 'Buying and equipping must be separate');
assert.equal(store.stage('shibuya').gold, 0);
assert.equal(store.buy('shibuya', 'rapid-feed').ok, false);
assert.equal(store.equip('shibuya', 'rapid-feed').ok, true);
assert.equal(store.equip('shibuya', 'rapid-feed').ok, false);
assert.equal(store.equip('shibuya', 'rapid-feed', false).ok, true);
assert.equal(store.equip('shibuya', 'rapid-feed').ok, true);
assert.deepEqual(new StagePartsStore(memory, 'unit').stage('shibuya').equipped, ['rapid-feed']);
assert.equal(store.stage('shinjuku').gold, 0);
assert.deepEqual(store.stage('daiba').owned, []);
const copy = store.stage('shibuya'); copy.gold = 999; copy.owned.length = 0;
assert.equal(store.stage('shibuya').gold, 0, 'Callers must not mutate the saved profile');
const second = new StagePartsStore(memory, 'unit');
store.settle('shinjuku', 'run-a', 20);
second.settle('shinjuku', 'run-b', 30);
store.refresh(); assert.equal(store.stage('shinjuku').gold, 50, 'Re-read before changing a stale store');

const bad = new MemoryStorage();
for (const text of ['{broken', JSON.stringify({ version: 99, stages: {} })]) {
  bad.setItem('bad', text);
  const blocked = new StagePartsStore(bad, 'bad');
  assert.ok(blocked.error);
  assert.equal(blocked.settle('shibuya', 'run', 100).ok, false);
  assert.equal(bad.getItem('bad'), text, 'Unreadable and future-version saves must be preserved');
}
bad.setItem('bad', JSON.stringify({ version: 1, stages: { shibuya: {
  gold: -30, owned: ['rapid-feed', 'rapid-feed', 'unknown'], equipped: ['unknown', 'long-sight', 'rapid-feed', 'rapid-feed'], receipts: [],
} } }));
assert.deepEqual(new StagePartsStore(bad, 'bad').stage('shibuya'), { gold: 0, owned: ['rapid-feed'], equipped: ['rapid-feed'], receipts: [] });
bad.setItem('bad', JSON.stringify({ version: 1, stages: { shibuya: { gold: Number.MAX_SAFE_INTEGER, owned: [], equipped: [], receipts: [] } } }));
const saturated = new StagePartsStore(bad, 'bad');
assert.equal(saturated.settle('shibuya', 'overflow', 1e100).earned, 0);
assert.equal(saturated.stage('shibuya').gold, Number.MAX_SAFE_INTEGER);
assert.equal(saturated.settle('unknown', 'run', 10).ok, false);

const legacy = new MemoryStorage();
const legacyText = JSON.stringify({ version: 1, stages: { shibuya: { gold: 42000,
  owned: PARTS_CATALOG.map(p => p.id), equipped: ['wide-blast', 'rapid-feed', 'ammo-rack'], receipts: ['old-paid-run'] } } });
legacy.setItem('legacy', legacyText);
const migrated = new StagePartsStore(legacy, 'legacy');
assert.deepEqual(migrated.stage('shibuya').equipped, ['wide-blast']);
assert.equal(legacy.getItem('legacy-before-v2'), legacyText);
assert.equal(JSON.parse(legacy.getItem('legacy')).version, 2);
assert.equal(migrated.settle('shibuya', 'old-paid-run', 999).earned, 0);
legacy.setItem('blocked', legacyText); legacy.failWrite = true;
const blockedMigration = new StagePartsStore(legacy, 'blocked');
assert(blockedMigration.error);
assert.equal(legacy.getItem('blocked'), legacyText);
assert.equal(blockedMigration.buy('shibuya', 'rapid-feed').ok, false);
legacy.failWrite = false;
for (const attack of PARTS_CATALOG.filter(p => p.category === 'attack')) for (const special of PARTS_CATALOG.filter(p => p.category === 'special')) {
  const effects = derivePartsEffects([attack.id, special.id]);
  assert(Object.values(effects.tuning).filter(v => typeof v === 'number').every(Number.isFinite));
  assert(effects.tuning.fireRate > 0 && effects.tuning.gunDamage > 0 && effects.tuning.missileDamage > 0);
}
assert.equal(derivePartsEffects(['heavy-rounds']).tuning.gunDamage, CONFIG.weapon.damage);
for (const id of ['heavy-rounds', 'long-sight', 'ammo-rack']) {
  assert.equal(store.buy('shibuya', id).ok, false);
  const removed = new MemoryStorage();
  removed.setItem('removed', JSON.stringify({ version: 2, stages: { shibuya: {
    gold: 50000, owned: [id, 'rapid-feed'], equipped: [id, 'rapid-feed'], receipts: ['paid-run'],
  } } }));
  const profile = new StagePartsStore(removed, 'removed');
  assert.deepEqual(profile.stage('shibuya'), {
    gold: 50000, owned: ['rapid-feed'], equipped: ['rapid-feed'], receipts: ['paid-run'],
  });
  assert.equal(profile.equip('shibuya', id).ok, false);
}
assert.equal(derivePartsEffects(['missile-power']).tuning.missileDamage, CONFIG.missile.damage * 1.2);

const failure = new MemoryStorage(), failedStore = new StagePartsStore(failure, 'failure');
failedStore.settle('shibuya', 'funds', 20000);
failure.failWrite = true;
assert.equal(failedStore.buy('shibuya', 'rapid-feed').ok, false);
assert.equal(failedStore.stage('shibuya').gold, 20000);
assert.deepEqual(failedStore.stage('shibuya').owned, []);
assert.equal(failedStore.settle('shibuya', 'pending', 42).ok, false);
assert.equal(failedStore.stage('shibuya').gold, 20000);
failure.failWrite = false;
assert.equal(failedStore.settle('shibuya', 'pending', 42).earned, 42);
assert.equal(failedStore.settle('shibuya', 'pending', 42).earned, 0);
failure.failRead = true;
assert.equal(failedStore.buy('shibuya', 'rapid-feed').ok, false);

function seed(equipped = [], stageId = 'shibuya', gold = 0, owned = equipped) {
  memory.setItem(saveKey, JSON.stringify({ version: 1, stages: { [stageId]: { gold, owned, equipped, receipts: [] } } }));
}
function fixture(stageId = 'shibuya') {
  const startScreen = new Element(), gameOverScreen = new Element();
  document.body.append(startScreen, gameOverScreen);
  const game = Object.assign(Object.create(Game.prototype), {
    state: 'start', difficulty: 'easy', unlockedDifficulties: ['easy', 'hard', 'hell'],
    stageDefinition: { id: stageId, name: stageId.toUpperCase() }, routeDefinition: { id: 'route-one', name: 'ROUTE ONE' },
    stageConfig: { groundLevel: 0, engagements: [], streetObjectScoreValue: 10 },
    stage: { mode: 'easy', ready: Promise.resolve(), buildings: [], destructibles: [], getDestroyedStats: () => ({}),
      raycastBuilding: () => null, damageAt: () => null, damageBuildingAt: () => null,
      damageInRadius(position, radius) { game.objectRadius = radius; return []; },
      damageBuildingsInRadius(position, radius) { game.buildingRadius = radius; } },
    scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), missiles: [],
    input: { stopShooting: noop, startShooting: noop, setPaused: noop }, audio: new Proxy({}, { get: () => noop }),
    help: new Proxy({}, { get: () => noop }), clock: { start: noop },
    ui: new Proxy({ startScreen, gameOverScreen, difficultyButtons: [], updateLives(value) { game.hudLives = value; },
      updateMissileAmmo(value) { game.hudAmmo = value; }, showGameOverScreen(show, value) { game.result = value; } }, { get: (target, key) => key in target ? target[key] : noop }),
    effects: new Proxy({ createTracer(start, end) { game.tracerEnd = end.clone(); }, createExplosion(position, size) { game.explosionSize = size; } }, { get: (target, key) => key in target ? target[key] : noop }),
    enemyManager: { enemies: [], enemyProjectiles: [], setDifficulty: noop, setMode: noop, getDestroyedStats: () => ({}),
      reset() { this.enemies = []; }, bossController: { isBossEncounter: () => false, startEncounter: noop },
      raycastEnemy: EnemyManager.prototype.raycastEnemy, raycastProjectile: EnemyManager.prototype.raycastProjectile },
  });
  game.enemyManager.scene = game.scene;
  game.player = Object.assign(Object.create(Player.prototype), {
    mesh: new THREE.Group(), score: 0, lives: 0, raycaster: new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, 0, -1)),
    reset() { this.lives = CONFIG.player.maxLives; this.score = 0; this.railProgress = 0; },
    showEntrance: noop, getMuzzleWorldPosition: () => new THREE.Vector3(),
  });
  game._waitForStage(game.stage);
  return game;
}
const bank = () => new StagePartsStore(memory, saveKey);
const selectButton = (game, action, id = '') => game.ui.startScreen.querySelector(`[data-parts-action="${action}"][data-part-id="${id}"]`);

seed([], 'shibuya', 20000, []);
const shopper = fixture();
assert.ok(selectButton(shopper, 'buy', 'rapid-feed'));
assert.ok(selectButton(shopper, 'buy', 'wide-blast'));
assert.equal(selectButton(shopper, 'buy', 'rapid-feed').dispatch('click').stopped, true, 'Purchase must not reach the global start handler');
assert.deepEqual(bank().stage('shibuya').owned, ['rapid-feed']);
assert.deepEqual(bank().stage('shibuya').equipped, []);
const equipButton = selectButton(shopper, 'equip', 'rapid-feed');
for (const type of ['mousedown', 'mouseup', 'keydown', 'keyup']) assert.equal(equipButton.dispatch(type).stopped, true);
equipButton.dispatch('click');
assert.deepEqual(bank().stage('shibuya').equipped, ['rapid-feed']);
selectButton(shopper, 'unequip', 'rapid-feed').dispatch('click');
assert.deepEqual(bank().stage('shibuya').equipped, []);
shopper.stageDefinition = { id: 'shinjuku', name: 'SHINJUKU' };
shopper._waitForStage(shopper.stage);
assert.equal(selectButton(shopper, 'buy', 'rapid-feed').disabled, true);
shopper.stageDefinition = { id: 'shibuya', name: 'SHIBUYA' };
shopper.routeDefinition.id = 'route-two'; shopper.mapType = 'glb';
shopper._waitForStage(shopper.stage);
assert.ok(selectButton(shopper, 'equip', 'rapid-feed'), 'Routes and formats within a stage share inventory');
assert.equal(memory.getItem(PARTS_SETTINGS.storageKey), null, '?test must never write production saves');

seed(['rapid-feed', 'long-sight', 'combat-record'], 'shibuya', 0, PARTS_CATALOG.map(part => part.id));
const allPartsStore = bank();
assert.equal(allPartsStore.equip('shibuya', 'wide-blast').ok, true);
assert.equal(allPartsStore.equip('shibuya', 'rapid-feed').ok, true);
assert.equal(allPartsStore.stage('shibuya').equipped.length, 2);
assert.deepEqual(allPartsStore.stage('shibuya').equipped, ['combat-record', 'rapid-feed']);

seed(['rapid-feed', 'long-sight', 'combat-record']);
const game = fixture();
game._startGame('easy');
game._handleShoot();
assert.ok(Math.abs(game.player.fireTimer - .1 / 1.2) < 1e-12);
assert.equal(game.tracerEnd.z, -80);
assert.equal(game.player.recoilOffset, CONFIG.weapon.recoilAmount);
game._update();
assert.deepEqual(game.observed, { range: 80, interval: .1 / 1.2, window: 12 });
assert.equal(game._animate(), 80, 'Parts keep the base weapon range');
assert.equal(CONFIG.weapon.maxRange, 80);
assert.equal(CONFIG.weapon.fireRate, .1);
const outside = Object.create(Game.prototype);
outside.state = 'start'; outside._update();
assert.equal(outside.observed.range, 80, 'Equipment must not affect another game');
bank().equip('shibuya', 'combat-record', false);
game._update(); assert.equal(game.observed.window, 12, 'Loadout is frozen during the sortie');
game.throwUpdate = true;
assert.throws(() => game._update(), /Simulation failure/);
assert.equal(CONFIG.weapon.maxRange, 80, 'Exceptions must restore shared config');
game.throwUpdate = false;
game.player.score = 23456;
game.state = 'victory'; game._showResults(true); game._showResults(true);
assert.equal(bank().stage('shibuya').gold, 23456);
assert.match(game.ui.gameOverScreen.textContent, /GOLD EARNED: 23,456 G/);
game._restartGame();
game._startGame('easy'); game._handleShoot();
assert.ok(Math.abs(game.player.fireTimer - .1 / 1.2) < 1e-12, 'Restart must not stack fire-rate bonuses');
assert.equal(game.tracerEnd.z, -80, 'The next sortie must use the edited loadout');
game.player.score = 543; game.state = 'gameover'; game._showResults(false);
assert.equal(bank().stage('shibuya').gold, 23999, 'Game over also pays the earned score');
game._restartGame(); game._startGame('easy'); game.player.score = 10000; game._restartGame();
assert.equal(bank().stage('shibuya').gold, 23999, 'Early exit must not pay gold');
game._startGame('easy', { startAtBoss: 'final', bossBattle: 'single-f' });
game.player.score = 9999; game.state = 'victory'; game._showResults(true);
assert.equal(bank().stage('shibuya').gold, 23999);
assert.match(game.ui.gameOverScreen.textContent, /PRACTICE/);
game._restartGame();
game.stageDefinition = { id: 'daiba', name: 'DAIBA' }; game._startGame('hard');
game.player.score = 900; game.stageDefinition = { id: 'shinjuku', name: 'SHINJUKU' };
game.state = 'gameover'; game._showResults(false);
assert.equal(bank().stage('daiba').gold, 900, 'Credit the sortie stage even if the selection changes');
assert.equal(bank().stage('shinjuku').gold, 0);

seed(['ammo-rack']);
const rewardGame = fixture(); rewardGame._startGame('hell');
assert.equal(rewardGame.player.lives, 3);
assert.equal(rewardGame.missileAmmo, 1, 'Removed ammo rack gives no bonus');
assert.equal(rewardGame.hudLives, 3); assert.equal(rewardGame.hudAmmo, 1);
assert.ok(rewardGame.overrideSortieParts(['efficient-resupply']));
for (let i = 0; i < 4; i++) rewardGame._recordObjectDestroyed(new THREE.Vector3());
assert.equal(rewardGame.missileAmmo, 3, 'HELL resupply: base 3 minus 1 from the part grants two ammo for four objects');
assert.ok(rewardGame.overrideSortieParts(['rescue-boost']));
for (let i = 0; i < 10; i++) rewardGame._recordKillStreakKill(new THREE.Vector3());
assert.equal(rewardGame.player.lives, 5, 'Kill-streak reward must grant two lives');
seed(['efficient-resupply']);
rewardGame._restartGame(); rewardGame._startGame('easy');
assert.equal(rewardGame.player.lives, 29); assert.equal(rewardGame.missileAmmo, 8);
rewardGame._recordObjectDestroyed(new THREE.Vector3());
assert.equal(rewardGame.missileAmmo, 8);
rewardGame._recordObjectDestroyed(new THREE.Vector3());
assert.equal(rewardGame.missileAmmo, 9);
const minimum = derivePartsEffects(['efficient-resupply'], { fireRate: .1, maxRange: 80, blastEffectSize: 6.4,
  objectRewardEvery: { easy: 1 }, windowSeconds: { easy: 10 }, livesPerReward: 1 });
assert.equal(minimum.tuning.objectRewardEvery.easy, 1);

seed(['wide-blast']);
const blastGame = fixture(); blastGame._startGame('easy');
const baseRadius = 4 * CONFIG.missile.blastEffectSize;
const makeEnemy = distance => ({ alive: true, mesh: { position: new THREE.Vector3(distance, 0, 0) },
  takeDamage(damage) { this.damage = damage; return 0; } });
const center = makeEnemy(0), middle = makeEnemy(baseRadius / 2), ring = makeEnemy(baseRadius * 1.1), far = makeEnemy(baseRadius * 1.16);
const methods = [center, middle, ring, far].map(enemy => enemy.takeDamage);
blastGame.enemyManager.enemies = [center, middle, ring, far];
blastGame._detonateMissile({ mesh: new THREE.Group() }, new THREE.Vector3());
assert.ok(Math.abs(blastGame.objectRadius - baseRadius * 1.15) < 1e-10);
assert.equal(blastGame.buildingRadius, blastGame.objectRadius);
assert.equal(center.damage, 60); assert.equal(middle.damage, 47); assert.equal(ring.damage, 33); assert.equal(far.damage, undefined);
assert.ok(Math.abs(blastGame.explosionSize - 6.4 * 1.15) < 1e-10);
assert.deepEqual([center, middle, ring, far].map(enemy => enemy.takeDamage), methods, 'Temporary damage wrappers must be removed');
const nested = makeEnemy(0), parent = makeEnemy(0);
parent.takeDamage = function (damage) { nested.takeDamage(9999); return 0; };
blastGame.enemyManager.enemies = [parent, nested];
blastGame._detonateMissile({ mesh: new THREE.Group() }, new THREE.Vector3());
// The final regular hit writes 60; verify the nested forced hit separately.
const received = []; nested.takeDamage = damage => { received.push(damage); return 0; };
blastGame._detonateMissile({ mesh: new THREE.Group() }, new THREE.Vector3());
assert.deepEqual(received, [9999, 60], 'Ship crew destruction must preserve its forced damage');
const throwing = makeEnemy(0); throwing.takeDamage = () => { throw new Error('Damage failure'); };
blastGame.enemyManager.enemies = [throwing]; const originalDamage = throwing.takeDamage;
assert.throws(() => blastGame._detonateMissile({ mesh: new THREE.Group() }, new THREE.Vector3()), /Damage failure/);
assert.equal(throwing.takeDamage, originalDamage);
assert.equal(CONFIG.missile.blastEffectSize, 6.4);

const { ATTACK_PARTS } = await import('../src/Patch50.js');
for (const part of ATTACK_PARTS.filter(part => part.blastMultiplier < 1)) {
  seed([part.id]);
  const reducedBlast = fixture(); reducedBlast._startGame('easy');
  const radius = baseRadius * part.blastMultiplier;
  const inside = makeEnemy(radius * .5), outside = makeEnemy(radius * 1.01);
  reducedBlast.enemyManager.enemies = [inside, outside];
  reducedBlast._detonateMissile({ mesh: new THREE.Group() }, new THREE.Vector3());
  assert.equal(reducedBlast.objectRadius, radius);
  assert.equal(reducedBlast.buildingRadius, radius);
  assert.equal(reducedBlast.explosionSize, 6.4 * part.blastMultiplier);
  assert.equal(inside.damage, Math.round(60 * (1 - .45 * radius * .5 / baseRadius)));
  assert.equal(outside.damage, undefined, 'Enemies outside the reduced blast must not be hit');
  assert.equal(CONFIG.missile.blastEffectSize, 6.4);
}

seed([]);
const pendingGame = fixture(); pendingGame._startGame('easy');
pendingGame.player.score = 20000; pendingGame.state = 'gameover';
memory.failWrite = true;
pendingGame._showResults(false);
assert.equal(bank().stage('shibuya').gold, 0);
assert.match(pendingGame.ui.gameOverScreen.textContent, /GOLD NOT SAVED/);
memory.failWrite = false;
pendingGame.ui.gameOverScreen.querySelector('button').dispatch('click');
assert.equal(bank().stage('shibuya').gold, 20000);
pendingGame._showResults(false); assert.equal(bank().stage('shibuya').gold, 20000);
pendingGame._restartGame(); pendingGame._startGame('easy');
pendingGame.player.score = 123; pendingGame.state = 'gameover'; memory.failWrite = true;
pendingGame._showResults(false); pendingGame._restartGame();
assert.ok(selectButton(pendingGame, 'retry'), 'Pending awards must remain retryable on the title');
memory.failWrite = false; selectButton(pendingGame, 'retry').dispatch('click');
assert.equal(bank().stage('shibuya').gold, 20123);

// Neither base damage nor incoming damage/recoil/invincibility settings changed.
CONFIG.player.maxLives = JSON.parse(baseConfig).player.maxLives;
assert.equal(JSON.stringify(CONFIG), baseConfig);
const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
assert.equal((main.match(/import '\.\/Patch23\.js'/g) || []).length, 1);
assert.ok(main.indexOf("import './Patch23.js'") > main.indexOf("import './Patch22.js'"));
// Build the entry without the shop or its dependent hangar preview. Keep workspace
// sources and the enabled dist untouched while verifying removable dependencies.
const mainPath = fileURLToPath(new URL('../src/main.js', import.meta.url));
const rollback = await rollup({
  input: mainPath,
  plugins: [
    { name: 'disable-patch23-for-check', transform(source, id) {
      if (id.replaceAll('\\', '/') !== mainPath.replaceAll('\\', '/')) return null;
      return { code: source.replace(/^import '\.\/Patch(?:23|51)\.js';.*\r?\n/gm, ''), map: null };
    } },
    { name: 'json-data', async load(id) {
      if (!id.endsWith('.json')) return null;
      return `export default ${await readFile(id, 'utf8')};`;
    } }, commonjs(), nodeResolve({ browser: true }),
  ],
});
try {
  const { output } = await rollback.generate({ format: 'iife', name: 'AerialAssault', inlineDynamicImports: true });
  assert.ok(!rollback.watchFiles.some(file => /[\\/]Patch23\.js$/.test(file)));
  assert.ok(!output[0].code.includes(PARTS_SETTINGS.storageKey));
  assert.ok(!output[0].code.includes('PARTS SHOP'));
} finally { await rollback.close(); }
console.log('PASS parts shop: stage saves, catalog/slots, purchases, fixed loadouts, rewards, gold settlement/retry, numeric effects and config restoration (Node only).');
console.log('PASS rollback: the main entry bundles without Patch23 and its dependent hangar preview; workspace and enabled dist are unchanged.');
