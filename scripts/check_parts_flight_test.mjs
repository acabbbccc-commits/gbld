import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { rollup } from 'rollup';
import commonjs from '@rollup/plugin-commonjs';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import * as THREE from 'three';
import { CONFIG } from '../src/config.js';
import { Player } from '../src/Player.js';
import { Input } from '../src/Input.js';
import { EnemyManager } from '../src/EnemyManager.js';

class Element {
  constructor(tag = 'div') { this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {}; this.style = {}; this.listeners = {}; this.text = ''; }
  get textContent() { return this.text + this.children.map(child => child.textContent).join(' '); }
  set textContent(value) { this.text = String(value); this.replaceChildren(); }
  appendChild(child) { child.parent = this; this.children.push(child); return child; }
  append(...children) { for (const child of children) this.appendChild(child); }
  replaceChildren(...children) { this.children = []; this.append(...children); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); this.parent = null; }
  setAttribute(key, value) { this[key] = value; }
  addEventListener(type, callback) { (this.listeners[type] ||= []).push(callback); }
  querySelector() { return null; }
  focus() {}
}
const allNodes = [];
const listeners = new Map();
globalThis.window = {
  location: { search: '?test&partsTest' }, innerWidth: 1200, innerHeight: 800,
  addEventListener(type, callback, capture = false) {
    const bucket = listeners.get(type) || [];
    bucket.push({ callback, capture: capture === true || capture?.capture === true });
    listeners.set(type, bucket);
  },
};
globalThis.document = {
  head: new Element('head'), body: new Element('body'),
  createElement(tag) { const element = new Element(tag); allNodes.push(element); return element; },
  getElementById(id) { return allNodes.find(element => element.id === id) || null; },
};
const saved = new Map();
let writes = 0;
globalThis.localStorage = { getItem: key => saved.get(key) ?? null, setItem(key, value) { writes++; saved.set(key, value); } };
function dispatch(type, fields = {}) {
  const event = { target: document.body, defaultPrevented: false, stopped: false, repeat: false,
    preventDefault() { this.defaultPrevented = true; }, stopImmediatePropagation() { this.stopped = true; },
    ...fields };
  const bucket = listeners.get(type) || [];
  for (const capture of [true, false]) {
    for (const listener of bucket.filter(value => value.capture === capture)) {
      listener.callback(event);
      if (event.stopped) return event;
    }
  }
  return event;
}
const press = (code, fields = {}) => {
  const key = code.startsWith('Control') ? 'Control' : code;
  const event = dispatch('keydown', { code, key, ...fields });
  dispatch('keyup', { code, key });
  return event;
};
const noop = () => {};
const { Game } = await import('../src/Game.js');
const baseStartForFixture = Game.prototype._startGame;
Game.prototype._switchStageMode = function(mode, difficulty, options) { this.stage.mode = mode; baseStartForFixture.call(this, difficulty, options); };
// Keep actual game start, shooting/reward/detonation/result/key methods.
// Stub only renderer and map-rebuild boundaries for a Node-only test.
Game.prototype._animate = function () { return CONFIG.weapon.maxRange; };
Game.prototype._update = function () {
  this.observed = { interval: CONFIG.weapon.fireRate, range: CONFIG.weapon.maxRange,
    blastSize: CONFIG.missile.blastEffectSize, resupply: CONFIG.missile.objectRewardEvery[this.difficulty],
    window: CONFIG.killStreak.windowSeconds[this.difficulty], lifeReward: CONFIG.killStreak.livesPerReward };
  if (this.throwUpdate) throw new Error('Update failure');
};
Game.prototype._restartGame = function () { this.state = 'start'; this.input.stopShooting(); };
const { PARTS_CATALOG, PARTS_SETTINGS } = await import('../src/Patch23.js');
await import('../src/Patch24.js');
const key = PARTS_SETTINGS.storageKey + '-test';
const originalTuning = JSON.stringify({ weapon: CONFIG.weapon, missile: CONFIG.missile, streak: CONFIG.killStreak });
function fixture() {
  const startScreen = new Element(), gameOverScreen = new Element();
  const game = Object.assign(Object.create(Game.prototype), {
    state: 'start', difficulty: 'easy', unlockedDifficulties: ['easy', 'hard', 'hell'],
    stageDefinition: { id: 'shibuya', name: 'SHIBUYA' }, routeDefinition: { id: 'route', name: 'ROUTE' },
    stageConfig: { groundLevel: 0, engagements: [], streetObjectScoreValue: 10 },
    stage: { mode: 'easy', ready: Promise.resolve(), buildings: [], destructibles: [], getDestroyedStats: () => ({}),
      raycastBuilding: () => null, damageAt: () => null, damageBuildingAt: () => null,
      damageInRadius(position, radius) { game.blastRadius = radius; return []; }, damageBuildingsInRadius: noop },
    scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), missiles: [], input: new Input(),
    audio: new Proxy({}, { get: () => noop }), help: new Proxy({}, { get: () => noop }), clock: { start: noop, stop: noop },
    ui: new Proxy({ startScreen, gameOverScreen, difficultyButtons: [], updateLives(value) { game.hudLives = value; },
      updateMissileAmmo(value) { game.hudAmmo = value; }, updateKillStreak(count, threshold, remaining, window) { game.hudWindow = window; },
      showGameOverScreen(show, results) { game.results = results; } }, { get: (target, name) => target[name] || noop }),
    effects: new Proxy({ createTracer(start, end) { game.tracerEnd = end.clone(); } }, { get: (target, name) => target[name] || noop }),
    enemyManager: { enemies: [], enemyProjectiles: [], setDifficulty: noop, setMode: noop, getDestroyedStats: () => ({}),
      reset() { this.enemies = []; }, bossController: { isBossEncounter: () => false, startEncounter: noop },
      raycastEnemy: EnemyManager.prototype.raycastEnemy, raycastProjectile: EnemyManager.prototype.raycastProjectile },
  });
  game.enemyManager.scene = game.scene;
  game.player = Object.assign(Object.create(Player.prototype), { mesh: new THREE.Group(), score: 0, lives: 0,
    raycaster: new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, 0, -1)),
    reset() { this.lives = CONFIG.player.maxLives; this.score = 0; this.fireTimer = 0; this.railProgress = 0; },
    showEntrance: noop, getMuzzleWorldPosition: () => new THREE.Vector3() });
  game._waitForStage(game.stage);
  return game;
}

saved.set(key, JSON.stringify({ version: 2, stages: { shibuya: { gold: 30000,
  owned: ['ammo-rack', 'efficient-resupply', 'rescue-boost'],
  equipped: ['ammo-rack'], receipts: [] } } }));
const profileBefore = saved.get(key);
const game = fixture();
assert.equal(press('Tab').defaultPrevented, false, 'Title navigation stays normal');
game._startGame('easy');
const panel = allNodes.find(node => 'patch24Hud' in node.dataset);
assert.equal(panel.style.display, 'block');
assert.match(panel.textContent, /1\/6.*Rapid Feed.*ON/);
assert.deepEqual(game.getSortieParts().equipped, ['rapid-feed'], 'Saved combinations must be replaced by one test part');
assert.equal(game.player.lives, 30); assert.equal(game.missileAmmo, 8, 'Remove saved starting bonuses before testing one part');
game._handleShoot(); assert.ok(Math.abs(game.player.fireTimer - .1 / 1.2) < 1e-12);
assert.equal(game.input.missileRequested, false);
let bubbled = 0;
window.addEventListener('keydown', () => bubbled++);
let event = dispatch('keydown', { code: 'Tab', key: 'Tab' });
assert.equal(event.defaultPrevented, true); assert.equal(bubbled, 0);
assert.equal(panel.dataset.partId, 'wide-blast');
dispatch('keydown', { code: 'Tab', key: 'Tab', repeat: true });
dispatch('keydown', { code: 'Tab', key: 'Tab' });
assert.equal(panel.dataset.partId, 'wide-blast', 'A held key advances only once');
dispatch('keyup', { code: 'Tab', key: 'Tab' });
game._handleShoot(); assert.equal(game.tracerEnd.z, -80);
assert.ok(Math.abs(game.player.fireTimer - .1) < 1e-12, 'Blast radius must not retain the previous fire-rate effect');
event = press('ControlLeft');
assert.equal(event.defaultPrevented, true);
assert.equal(panel.dataset.partId, 'wide-blast'); assert.equal(panel.dataset.enabled, 'false');
assert.match(panel.textContent, /2\/6.*OFF \/ UNEQUIPPED/);
assert.equal(panel.children[1].style.color, '#88939d');
assert.deepEqual(game.getSortieParts().equipped, []);
game._handleShoot(); assert.equal(game.tracerEnd.z, -80);
press('ControlRight'); assert.equal(panel.dataset.partId, 'wide-blast', 'Ctrl OFF retains the current position');
for (let i = 0; i < PARTS_CATALOG.length; i++) press('Tab');
assert.equal(panel.dataset.partId, 'wide-blast'); assert.equal(panel.dataset.enabled, 'true');
game._detonateMissile({ mesh: new THREE.Group() }, new THREE.Vector3());
assert.ok(Math.abs(game.blastRadius - 25.6 * 1.15) < 1e-10);
press('ControlRight'); game._detonateMissile({ mesh: new THREE.Group() }, new THREE.Vector3());
assert.equal(game.blastRadius, 25.6, 'Ctrl must disable the actual explosion effect');
game.missileAmmo -= 3;
assert.equal(game.missileAmmo, 5, 'Spent ammunition stays spent');
press('Tab'); assert.equal(panel.dataset.partId, 'efficient-resupply'); assert.equal(game.player.lives, 29);
const ammoBeforeReward = game.missileAmmo;
game._recordObjectDestroyed(new THREE.Vector3()); game._recordObjectDestroyed(new THREE.Vector3());
assert.equal(game.missileAmmo, ammoBeforeReward + 1);
game.player.lives -= 4;
press('ControlLeft'); assert.equal(game.player.lives, 26, 'Removing the tradeoff keeps battle damage');
press('ControlLeft'); assert.equal(game.player.lives, 26, 'Repeated OFF must not heal');
press('Tab'); assert.equal(panel.dataset.partId, 'combat-record'); assert.equal(game.hudWindow, 12);
game.killStreakTimer = 7;
press('ControlLeft'); assert.equal(game.killStreakTimer, 5); assert.equal(game.hudWindow, 10);
press('Tab'); assert.equal(panel.dataset.partId, 'rescue-boost'); assert.equal(game.player.lives, 25);
game.killStreak = 0; game.killStreakTimer = 0; game.nextKillStreakLifeReward = 3;
for (let i = 0; i < 3; i++) game._recordKillStreakKill(new THREE.Vector3());
assert.equal(game.player.lives, 27, 'The test part must change real streak rewards');
press('ControlLeft'); assert.equal(game.player.lives, 28, 'Keep earned lives when removing the starting penalty');
press('Tab'); assert.equal(panel.dataset.partId, 'missile-power');
press('Tab'); assert.equal(panel.dataset.partId, 'rapid-feed', 'The last part wraps to the first');
assert.equal(game.getSortieParts().equipped.length, 1);

const order = PARTS_CATALOG.map(part => part.id);
for (let cycle = 0; cycle < 12; cycle++) {
  for (let index = 1; index <= order.length; index++) {
    press('Tab'); assert.equal(panel.dataset.partId, order[index % order.length]);
    assert.equal(game.getSortieParts().equipped.length, 1);
  }
}
assert.equal(game.missileAmmo, 6); assert.equal(game.player.lives, 28, 'Repeated cycling must not stack ammo or lives');
assert.equal(saved.get(key), profileBefore); assert.equal(writes, 0, 'Hotkeys must not modify gold, ownership or saved equipment');
assert.equal(saved.has(PARTS_SETTINGS.storageKey), false);
const position = panel.dataset.partId;
assert.equal(press('Tab', { ctrlKey: true }).defaultPrevented, false, 'Leave system key chords alone');
assert.equal(press('Tab', { target: new Element('input') }).defaultPrevented, false);
assert.equal(panel.dataset.partId, position);
game._pauseGame(); assert.equal(game.state, 'paused'); assert.equal(panel.style.display, 'block');
assert.equal(press('Tab').defaultPrevented, false); assert.equal(panel.dataset.partId, position);
game._resumeGame(); press('Tab'); assert.equal(panel.dataset.partId, 'wide-blast');
dispatch('keydown', { code: 'Tab', key: 'Tab' });
dispatch('blur');
dispatch('keydown', { code: 'Tab', key: 'Tab' });
assert.equal(panel.dataset.partId, 'combat-record', 'Blur must clear held keys');
dispatch('keyup', { code: 'Tab', key: 'Tab' });

// Cycling parts must not refill spent rounds.
game.missileAmmo = 0;
press('ControlLeft');
for (let i = 0; i < order.length; i++) press('Tab');
assert.equal(panel.dataset.partId, 'combat-record'); assert.equal(game.missileAmmo, 0);
press('Tab'); assert.equal(panel.dataset.partId, 'rescue-boost');
game.player.lives = 1;
press('ControlLeft'); assert.equal(game.player.lives, 2, 'Refund the one life that was paid before the hit');
for (let i = 0; i < order.length; i++) press('Tab');
assert.equal(game.player.lives, 1);
press('ControlLeft'); assert.equal(game.player.lives, 2, 'The clamped life tradeoff cannot accumulate refunds');
game.player.lives = 1;
for (let i = 0; i < order.length; i++) press('Tab');
press('ControlLeft'); assert.equal(game.player.lives, 1, 'At one life, an unapplied cost must never grant a free life');

game.throwUpdate = true; assert.throws(() => game._update(), /Update failure/); game.throwUpdate = false;
assert.equal(JSON.stringify({ weapon: CONFIG.weapon, missile: CONFIG.missile, streak: CONFIG.killStreak }), originalTuning);
game.player.score = 99999; game.state = 'victory'; game._showResults(true);
assert.equal(panel.style.display, 'none'); assert.equal(saved.get(key), profileBefore); assert.equal(writes, 0);
assert.match(game.ui.gameOverScreen.textContent, /PRACTICE.*0 G/);
assert.equal(press('Tab').defaultPrevented, false);
game._restartGame(); assert.equal(panel.style.display, 'none');
game._startGame('hell'); assert.match(panel.textContent, /1\/6.*Rapid Feed.*ON/);
assert.equal(game.player.lives, 3); assert.equal(game.missileAmmo, 1);
assert.equal(allNodes.filter(node => 'patch24Hud' in node.dataset).length, 1, 'Reuse one HUD on restart');
game.state = 'gameover'; game._showResults(false); assert.equal(panel.style.display, 'none');
assert.equal(writes, 0);

const mainPath = fileURLToPath(new URL('../src/main.js', import.meta.url));
const main = await readFile(mainPath, 'utf8');
assert.ok(main.indexOf("import './Patch24.js'") > main.indexOf("import './Patch23.js'"));
const source = await readFile(new URL('../src/Patch24.js', import.meta.url), 'utf8');
assert.ok(!/^import .*Patch23/m.test(source), 'Patch24 must not reactivate a removed shop patch');
const rollback = await rollup({ input: mainPath, plugins: [
  { name: 'disable-flight-test', transform(text, id) {
    if (id.replaceAll('\\', '/') !== mainPath.replaceAll('\\', '/')) return null;
    return { code: text.replace(/^import '\.\/Patch24\.js';.*\r?\n/m, ''), map: null };
  } },
  { name: 'json-data', async load(id) { if (id.endsWith('.json')) return `export default ${await readFile(id, 'utf8')};`; } },
  commonjs(), nodeResolve({ browser: true }),
] });
try {
  const { output } = await rollback.generate({ format: 'iife', name: 'AerialAssault', inlineDynamicImports: true });
  assert.ok(!rollback.watchFiles.some(file => /[\\/]Patch24\.js$/.test(file)));
  assert.ok(!output[0].code.includes('PART TEST'));
  assert.ok(output[0].code.includes(PARTS_SETTINGS.storageKey), 'Removing the tester keeps the real shop active');
} finally { await rollback.close(); }
console.log('PASS opt-in in-flight parts test: six single effects, Tab/Ctrl/repeat/capture, OFF index and gray HUD, live resource/timer deltas, stage lifecycle, no profile writes/gold, exception cleanup and one-import rollback (Node only).');
