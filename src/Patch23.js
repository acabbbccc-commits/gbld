import { Game } from './Game.js';
import { CONFIG } from './config.js';
import { Effects } from './Effects.js';
import { onPartsRegistered } from './partsRegistry.js';
import { onLanguageChange, registerMessages, t } from './i18n.js';
import { stageName } from './gameplayText.js';
import { partDescription, partName } from './partsLocalization.js';
import partsMessages from './locales/parts.json' with { type: 'json' };

registerMessages(partsMessages);

// Rollback: remove the single Patch23 import from main.js, rebuild and reload.
// This patch owns its UI, save key, catalog and wrappers; no other patch imports it.
export let PARTS_SETTINGS = Object.freeze({
  price: 20000,
  slots: 2,
  storageKey: 'aerial-assault-parts-v1',
  // Add catalog IDs to expose more items.
  shopIds: Object.freeze(['rapid-feed', 'wide-blast', 'efficient-resupply', 'combat-record', 'rescue-boost', 'missile-power']),
});

export let PARTS_CATALOG = Object.freeze([
  { id: 'rapid-feed', name: 'Rapid Feed', description: 'Machine-gun fire rate +20%.', fireRateMultiplier: 1.2 },
  { id: 'wide-blast', name: 'Wide Blast', description: 'Rocket blast radius +15%. Damage values stay the same.', blastMultiplier: 1.15 },
  { id: 'efficient-resupply', name: 'Efficient Resupply', description: 'Resupply needs 1 fewer street object (minimum 1). Starting lives -1.', resupplyReduction: 1, livesCost: 1 },
  { id: 'combat-record', name: 'Combat Record', description: 'Kill-streak time window +20%.', streakMultiplier: 1.2 },
  { id: 'rescue-boost', name: 'Rescue Boost', description: 'Kill-streak life reward: 1 → 2. Starting lives -1.', lifeReward: 2, livesCost: 1 },
  { id: 'missile-power', name: 'Missile Power', description: 'Rocket / missile damage +20%.', missileDamageMultiplier: 1.2 },
].map(part => Object.freeze({ ...part, category: ['rapid-feed', 'wide-blast', 'missile-power'].includes(part.id) ? 'attack' : 'special' })));

export function normalizeEquipment(ids) {
  const categories = new Set();
  return uniqueIds(ids).filter(id => {
    const category = catalog.get(id).category;
    if (categories.has(category)) return false;
    categories.add(category);
    return true;
  });
}

const catalog = new Map(PARTS_CATALOG.map(part => [part.id, part]));

// Optional catalog patches register before Game creates its shop or save store.
// With no extension imported, the original catalog and save behavior are unchanged.
export function registerParts(parts) {
  if (!parts.length) return;
  const additions = parts.map(part => Object.freeze({ ...part }));
  const ids = new Set(catalog.keys());
  for (const part of additions) {
    if (!part.id || ids.has(part.id) || !['attack', 'special'].includes(part.category)) {
      throw new Error(`Invalid or duplicate part: ${part.id}`);
    }
    ids.add(part.id);
  }
  for (const part of additions) catalog.set(part.id, part);
  PARTS_CATALOG = Object.freeze([...PARTS_CATALOG, ...additions]);
  PARTS_SETTINGS = Object.freeze({ ...PARTS_SETTINGS,
    shopIds: Object.freeze([...PARTS_SETTINGS.shopIds, ...additions.map(part => part.id)]),
  });
}
onPartsRegistered(registerParts);
const stageIds = new Set(['shibuya', 'shinjuku', 'daiba']);
const SAVE_VERSION = 2;
const MAX_RECEIPTS = 128;
const emptyStage = () => ({ gold: 0, owned: [], equipped: [], receipts: [] });
const emptySave = () => ({ version: SAVE_VERSION, stages: {} });
const clone = value => JSON.parse(JSON.stringify(value));
const amount = value => typeof value === 'number' && Number.isFinite(value)
  ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.floor(value))) : 0;
const uniqueIds = value => [...new Set(Array.isArray(value) ? value.filter(id => catalog.has(id)) : [])];

class PartsSaveError extends Error {
  constructor(key) {
    super(t(key));
    this.key = key;
  }
}

function saveFailure(key) {
  return { ok: false, get error() { return t(key); } };
}

function normalizeSave(raw) {
  if (raw === null) return emptySave();
  if (!raw || ![1, SAVE_VERSION].includes(raw.version) || !raw.stages || typeof raw.stages !== 'object' || Array.isArray(raw.stages)) {
    throw new PartsSaveError('parts.error.unsupportedSave');
  }
  const save = emptySave();
  for (const id of stageIds) {
    const entry = raw.stages[id];
    if (!entry || typeof entry !== 'object') continue;
    const owned = uniqueIds(entry.owned);
    save.stages[id] = {
      gold: amount(entry.gold), owned,
      equipped: normalizeEquipment(uniqueIds(entry.equipped).filter(partId => owned.includes(partId))),
      receipts: [...new Set(Array.isArray(entry.receipts)
        ? entry.receipts.filter(receipt => typeof receipt === 'string' && receipt.length <= 160) : [])].slice(-MAX_RECEIPTS),
    };
  }
  return save;
}

// A transaction publishes its new in-memory state only after localStorage succeeds.
// Re-read first so purchases also respect updates made by another open title screen.
export class StagePartsStore {
  constructor(storage, key = PARTS_SETTINGS.storageKey) {
    this.storage = storage;
    this.key = key;
    this.save = emptySave();
    this.errorKey = '';
    this.refresh();
  }

  get error() {
    return this.errorKey ? t(this.errorKey) : '';
  }

  refresh() {
    try {
      if (!this.storage) throw new PartsSaveError('parts.error.storageUnavailable');
      const original = this.storage.getItem(this.key);
      const raw = JSON.parse(original || 'null');
      const normalized = normalizeSave(raw);
      if (raw?.version === 1) {
        const backupKey = this.key + '-before-v2';
        if (this.storage.getItem(backupKey) === null) this.storage.setItem(backupKey, original);
        this.storage.setItem(this.key, JSON.stringify(normalized));
      }
      this.save = normalized;
      this.errorKey = '';
      return true;
    } catch (error) {
      this.errorKey = error instanceof PartsSaveError ? error.key : 'parts.error.read';
      return false;
    }
  }

  stage(id) {
    return clone(this.save.stages[id] || emptyStage());
  }

  transact(id, mutate) {
    if (!stageIds.has(id)) return saveFailure('parts.error.stage');
    if (!this.refresh()) return saveFailure(this.errorKey);
    const next = clone(this.save);
    const stage = next.stages[id] ||= emptyStage();
    const result = mutate(stage);
    if (result.error) return { ok: false, get error() { return result.error; } };
    if (!result.unchanged) {
      try {
        this.storage.setItem(this.key, JSON.stringify(next));
      } catch {
        this.errorKey = 'parts.error.write';
        return saveFailure(this.errorKey);
      }
      this.save = next;
    }
    this.errorKey = '';
    return { ok: true, ...result, stage: this.stage(id) };
  }

  buy(id, partId) {
    return this.transact(id, stage => {
      if (!PARTS_SETTINGS.shopIds.includes(partId) || !catalog.has(partId)) return saveFailure('parts.error.outOfStock');
      if (stage.owned.includes(partId)) return saveFailure('parts.error.alreadyOwned');
      if (stage.gold < PARTS_SETTINGS.price) return saveFailure('parts.error.insufficientGold');
      stage.gold -= PARTS_SETTINGS.price;
      stage.owned.push(partId);
      return {};
    });
  }

  equip(id, partId, equip = true) {
    return this.transact(id, stage => {
      if (!stage.owned.includes(partId)) return saveFailure('parts.error.notOwned');
      if (!equip) {
        stage.equipped = stage.equipped.filter(value => value !== partId);
        return {};
      }
      if (stage.equipped.includes(partId)) return saveFailure('parts.error.alreadyEquipped');
      stage.equipped = stage.equipped.filter(id => catalog.get(id).category !== catalog.get(partId).category);
      stage.equipped.push(partId);
      return {};
    });
  }

  addTestGold(id) {
    return this.transact(id, stage => {
      const earned = Math.min(100000, Number.MAX_SAFE_INTEGER - stage.gold);
      stage.gold += earned;
      return { earned };
    });
  }

  settle(id, runId, score) {
    return this.transact(id, stage => {
      if (typeof runId !== 'string' || !runId || runId.length > 160) return saveFailure('parts.error.invalidReceipt');
      if (stage.receipts.includes(runId)) return { unchanged: true, earned: 0 };
      const earned = Math.min(amount(score), Number.MAX_SAFE_INTEGER - stage.gold);
      stage.gold += earned;
      stage.receipts.push(runId);
      stage.receipts = stage.receipts.slice(-MAX_RECEIPTS);
      return { earned };
    });
  }
}

function readTuning() {
  return {
    fireRate: CONFIG.weapon.fireRate, maxRange: CONFIG.weapon.maxRange,
    gunDamage: CONFIG.weapon.damage, missileDamage: CONFIG.missile.damage,
    blastEffectSize: CONFIG.missile.blastEffectSize,
    objectRewardEvery: { ...CONFIG.missile.objectRewardEvery },
    windowSeconds: { ...CONFIG.killStreak.windowSeconds },
    livesPerReward: CONFIG.killStreak.livesPerReward,
  };
}

export function derivePartsEffects(equipped, base = readTuning()) {
  const tuning = clone(base);
  tuning.gunDamage ??= CONFIG.weapon.damage;
  tuning.missileDamage ??= CONFIG.missile.damage;
  let ammoBonus = 0, livesCost = 0;
  for (const id of normalizeEquipment(equipped)) {
    const part = catalog.get(id);
    tuning.fireRate /= part.fireRateMultiplier || 1;
    tuning.maxRange *= part.rangeMultiplier || 1;
    tuning.gunDamage *= part.gunDamageMultiplier || 1;
    tuning.missileDamage *= part.missileDamageMultiplier || 1;
    tuning.blastEffectSize *= part.blastMultiplier || 1;
    for (const difficulty of Object.keys(tuning.objectRewardEvery)) {
      tuning.objectRewardEvery[difficulty] = Math.max(1, tuning.objectRewardEvery[difficulty] - (part.resupplyReduction || 0));
    }
    for (const difficulty of Object.keys(tuning.windowSeconds)) tuning.windowSeconds[difficulty] *= part.streakMultiplier || 1;
    tuning.livesPerReward = part.lifeReward || tuning.livesPerReward;
    ammoBonus += part.ammoBonus || 0;
    livesCost += part.livesCost || 0;
  }
  return { tuning, ammoBonus, livesCost, baseBlastSize: base.blastEffectSize };
}

function applyTuning(tuning) {
  CONFIG.weapon.fireRate = tuning.fireRate;
  CONFIG.weapon.maxRange = tuning.maxRange;
  CONFIG.weapon.damage = tuning.gunDamage;
  CONFIG.missile.damage = tuning.missileDamage;
  CONFIG.missile.blastEffectSize = tuning.blastEffectSize;
  Object.assign(CONFIG.missile.objectRewardEvery, tuning.objectRewardEvery);
  Object.assign(CONFIG.killStreak.windowSeconds, tuning.windowSeconds);
  CONFIG.killStreak.livesPerReward = tuning.livesPerReward;
}

const contexts = new WeakMap();
function contextFor(game) {
  let context = contexts.get(game);
  if (!context) {
    let storage;
    try { storage = globalThis.localStorage; } catch { /* Storage may be blocked by the host. */ }
    const test = new URLSearchParams(globalThis.window?.location?.search || '').has('test');
    context = {
      store: new StagePartsStore(storage, PARTS_SETTINGS.storageKey + (test ? '-test' : '')),
      run: null, pending: new Map(), panel: null, resultPanel: null, message: null,
    };
    contexts.set(game, context);
    installShop(game, context);
    globalThis.window?.addEventListener('storage', event => {
      if ((event.key === context.store.key || event.key === null) && game.state === 'start') refreshShop(game, context);
    });
    globalThis.window?.addEventListener('focus', () => {
      if (game.state === 'start') refreshShop(game, context);
    });
    onLanguageChange(() => {
      paintShop(game, context);
      if (context.resultPanel) showGoldResult(game, context);
    });
  }
  return context;
}

// Scope numeric overrides to this game's synchronous calls. Nested wrappers and
// exceptions restore the previous values; title screens and other games stay clean.
function withRunTuning(game, action) {
  const run = contexts.get(game)?.run;
  if (!run || !['playing', 'paused'].includes(game.state)) return action();
  const previous = readTuning();
  applyTuning(run.effects.tuning);
  try { return action(); } finally { applyTuning(previous); }
}

const goldText = value => `${value.toLocaleString('en-US')} G`;
function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function protectControls(element) {
  // Keep shop actions out of the global shooting, shortcut and result handlers.
  for (const type of ['click', 'mousedown', 'mouseup', 'contextmenu', 'keydown', 'keyup']) {
    element.addEventListener(type, event => event.stopPropagation());
  }
  element.addEventListener('contextmenu', event => event.preventDefault());
}

function installShop(game, context) {
  if (!game.ui?.startScreen || typeof document === 'undefined') return;
  if (!document.getElementById('patch23-style')) {
    const style = node('style');
    style.id = 'patch23-style';
    style.textContent = `
      #start-screen:has(.patch23-shop) { box-sizing: border-box; justify-content: safe center; }
      #start-screen:has(.patch23-shop) > * { flex-shrink: 0; }
      .patch23-shop { pointer-events: auto; width: min(720px, 100%); margin-top: 16px;
        padding: 10px 14px; box-sizing: border-box; border: 1px solid #547b91;
        border-radius: 8px; background: #101d2bef; color: #eaf5ff; font: 14px Arial, sans-serif; }
      .patch23-shop summary { cursor: pointer; color: #ffe08a; font-weight: bold; line-height: 1.6; }
      .patch23-shop p { font-size: 13px !important; margin: 8px 0 !important; }
      .patch23-slots { display: flex; gap: 6px; flex-wrap: wrap; margin: 8px 0; }
      .patch23-shop button, .patch23-result button { cursor: pointer; pointer-events: auto;
        padding: 8px 12px; border: 1px solid #759fb4; border-radius: 5px; background: #18394f; color: #fff; }
      .patch23-shop button:disabled { cursor: default; opacity: .5; }
      .patch23-shop button:focus-visible, .patch23-shop summary:focus-visible,
      .patch23-result button:focus-visible { outline: 2px solid #ffe08a; outline-offset: 3px; }
      .patch23-card { display: flex; gap: 12px; justify-content: space-between; align-items: center;
        padding: 9px 0; border-top: 1px solid #355063; text-align: left; }
      .patch23-card small { display: block; margin-top: 5px; line-height: 1.4; color: #b6d2df; }
      .patch23-notice { color: #ffcf9c; min-height: 1em; }
      .patch23-result { color: #ffe08a; text-align: center; }
      @media(max-width: 540px) { .patch23-card { align-items: flex-start; } }
    `;
    document.head.appendChild(style);
  }
  context.panel = node('details', '', 'patch23-shop');
  context.summary = node('summary');
  context.content = node('div');
  context.panel.append(context.summary, context.content);
  protectControls(context.panel);
  game.ui.startScreen.appendChild(context.panel);
  refreshShop(game, context);
}

function actionButton(game, context, label, action, partId = '', disabled = false) {
  const button = node('button', label);
  button.type = 'button';
  button.disabled = disabled;
  button.dataset.partsAction = action;
  button.dataset.partId = partId;
  button.addEventListener('click', () => {
    if (game.state !== 'start') return;
    if (action === 'retry') {
      retryPending(context);
      const key = context.pending.size ? 'parts.shop.savePending' : 'parts.shop.saveCurrent';
      context.message = () => t(key);
    } else if (action === 'test-gold') {
      const result = context.store.addTestGold(game.stageDefinition.id);
      context.message = () => result.ok ? t('parts.shop.testFundsAdded', { gold: goldText(result.earned) }) : result.error;
    } else {
      const stageId = game.stageDefinition.id;
      const result = action === 'buy' ? context.store.buy(stageId, partId)
        : context.store.equip(stageId, partId, action === 'equip');
      const key = action === 'buy' ? 'parts.shop.purchased' : action === 'equip' ? 'parts.shop.equipped' : 'parts.shop.unequipped';
      context.message = () => result.ok ? t(key) : result.error;
    }
    refreshShop(game, context);
    const nextAction = action === 'buy' || action === 'unequip' ? 'equip' : action === 'equip' ? 'unequip' : action;
    const next = context.content.querySelector(`[data-parts-action="${nextAction}"][data-part-id="${partId}"]`);
    (next && !next.disabled ? next : context.summary).focus();
  });
  return button;
}

function refreshShop(game, context) {
  context.store.refresh();
  paintShop(game, context);
}

function paintShop(game, context) {
  if (!context.panel) return;
  const { id, name } = game.stageDefinition;
  const stage = context.store.stage(id);
  context.panel.setAttribute('aria-label', t('parts.shop.ariaLabel'));
  context.summary.textContent = t('parts.shop.summary', {
    stage: stageName(id, name), gold: goldText(stage.gold), equipped: stage.equipped.length, slots: PARTS_SETTINGS.slots,
  });
  const content = context.content;
  content.replaceChildren();
  content.appendChild(node('p', t('parts.shop.help')));
  content.appendChild(actionButton(game, context, t('parts.shop.testFunds'), 'test-gold', '', Boolean(context.store.error)));
  const slots = node('div', '', 'patch23-slots');
  for (const category of ['attack', 'special']) {
    const part = stage.equipped.map(id => catalog.get(id)).find(part => part.category === category);
    const label = t(`parts.category.${category}`);
    slots.appendChild(part ? actionButton(game, context, t('parts.shop.slotEquipped', { category: label, part: partName(part) }),
      'unequip', part.id, Boolean(context.store.error)) : node('span', t('parts.shop.slotEmpty', { category: label })));
  }
  content.appendChild(slots);
  for (const partId of [...new Set([...PARTS_SETTINGS.shopIds, ...stage.owned])]) {
    const part = catalog.get(partId);
    if (!part) continue;
    const owned = stage.owned.includes(partId), equipped = stage.equipped.includes(partId);
    const card = node('div', '', 'patch23-card');
    const text = node('div', t('parts.shop.cardHeading', {
      part: partName(part), price: owned ? t('parts.shop.owned') : goldText(PARTS_SETTINGS.price),
    }));
    text.appendChild(node('small', t('parts.shop.cardDescription', {
      category: t(`parts.category.${part.category}`), description: partDescription(part),
    })));
    const action = owned ? (equipped ? 'unequip' : 'equip') : 'buy';
    card.append(text, actionButton(game, context, t(`parts.shop.${action}`), action, partId,
      Boolean(context.store.error) || (!owned && stage.gold < PARTS_SETTINGS.price)));
    content.appendChild(card);
  }
  const notice = node('p', context.store.error || context.message?.(), 'patch23-notice');
  notice.setAttribute('role', 'status');
  content.appendChild(notice);
  if (context.pending.size || context.store.error) {
    content.appendChild(actionButton(game, context, t('parts.shop.retrySave'), 'retry'));
  }
  content.appendChild(node('p', t('parts.shop.rewardHelp')));
}

function retryPending(context) {
  for (const [id, run] of context.pending) {
    const result = context.store.settle(run.stageId, id, run.score);
    if (result.ok) {
      run.settled = true;
      context.pending.delete(id);
    }
  }
}

function showGoldResult(game, context) {
  const run = context.run;
  if (!run || !game.ui?.gameOverScreen || typeof document === 'undefined') return;
  context.resultPanel?.remove();
  const panel = node('div', '', 'patch23-result');
  protectControls(panel);
  panel.setAttribute('role', 'status');
  const stage = context.store.stage(run.stageId);
  const key = run.practice ? 'parts.result.practice' : run.settled ? 'parts.result.saved' : 'parts.result.unsaved';
  panel.appendChild(node('p', t(key, {
    earned: goldText(run.score), stage: stageName(run.stageId, run.stageName), balance: goldText(stage.gold),
  })));
  if (!run.practice && !run.settled) {
    const retry = node('button', t('parts.shop.retrySave'));
    retry.type = 'button';
    retry.addEventListener('click', () => {
      retryPending(context);
      showGoldResult(game, context);
    });
    panel.appendChild(retry);
  }
  game.ui.gameOverScreen.appendChild(panel);
  context.resultPanel = panel;
}

const waitForStage = Game.prototype._waitForStage;
Game.prototype._waitForStage = function (...args) {
  const result = waitForStage.apply(this, args);
  refreshShop(this, contextFor(this));
  return result;
};

// Optional adapter surface: another patch may override this sortie's effects
// without importing Patch23, writing the profile or changing the title loadout.
Game.prototype.getSortieParts = function () {
  const run = contexts.get(this)?.run;
  if (!run) return null;
  return { catalog: PARTS_CATALOG, equipped: [...run.equipped], effects: clone(run.effects), livesCostApplied: run.livesCostApplied };
};

Game.prototype.overrideSortieParts = function (equipped, { practice = false } = {}) {
  const run = contexts.get(this)?.run;
  if (!run || this.state !== 'playing' || !Array.isArray(equipped)
    || equipped.length > PARTS_SETTINGS.slots || new Set(equipped).size !== equipped.length
    || equipped.some(id => !catalog.has(id)) || normalizeEquipment(equipped).length !== equipped.length) return null;
  run.equipped = [...equipped];
  run.effects = derivePartsEffects(equipped, run.baseTuning);
  run.practice ||= practice;
  return this.getSortieParts();
};

const startGame = Game.prototype._startGame;
Game.prototype._startGame = function (difficulty = 'hard', options = {}) {
  if (this.state !== 'start') return;
  const context = contextFor(this);
  retryPending(context);
  context.store.refresh();
  const stage = context.store.stage(this.stageDefinition.id);
  const baseTuning = readTuning();
  const effects = derivePartsEffects(context.store.error ? [] : stage.equipped, baseTuning);
  const run = {
    id: globalThis.crypto?.randomUUID?.() || `sortie-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    stageId: this.stageDefinition.id, stageName: this.stageDefinition.name,
    equipped: [...stage.equipped], practice: Boolean(options.startAtBoss),
    effects, baseTuning, score: null, settled: false,
  };
  const result = startGame.call(this, difficulty, options);
  if (this.state !== 'playing') return result;
  context.run = run;
  context.message = null;
  context.resultPanel?.remove();
  context.resultPanel = null;
  const livesBeforeParts = this.player.lives;
  this.player.lives = Math.max(1, this.player.lives - effects.livesCost);
  run.livesCostApplied = livesBeforeParts - this.player.lives;
  this.missileAmmo += effects.ammoBonus;
  this.ui.updateLives(this.player.lives);
  this.ui.updateMissileAmmo(this.missileAmmo);
  this.ui.updateKillStreak(this.killStreak, this.nextKillStreakLifeReward, 0, effects.tuning.windowSeconds[this.difficulty]);
  return result;
};

const showResults = Game.prototype._showResults;
Game.prototype._showResults = function (...args) {
  const context = contextFor(this), run = context.run;
  if (run && run.score === null) {
    run.score = amount(this.player.score);
    if (!run.practice) {
      context.pending.set(run.id, run);
      retryPending(context);
    }
  }
  const result = showResults.apply(this, args);
  showGoldResult(this, context);
  return result;
};

const restartGame = Game.prototype._restartGame;
Game.prototype._restartGame = function (...args) {
  const context = contextFor(this);
  context.run = null;
  context.resultPanel?.remove();
  context.resultPanel = null;
  retryPending(context);
  const result = restartGame.apply(this, args);
  refreshShop(this, context);
  return result;
};

for (const method of ['_animate', '_update', '_handleShoot', '_fireMissile', '_updateMissiles', '_recordObjectDestroyed', '_recordKillStreakKill']) {
  const original = Game.prototype[method];
  Game.prototype[method] = function (...args) {
    if (method === '_animate') contextFor(this);
    return withRunTuning(this, () => original.apply(this, args));
  };
}

// Increasing the radius alone would also raise the base rocket's falloff damage.
// Keep the old curve inside the original radius, and use its edge damage in the
// extra ring. Ships use their hull distance when their origin is outside the blast.
const detonate = Game.prototype._detonateMissile;
Game.prototype._detonateMissile = function (missile, position) {
  return withRunTuning(this, () => {
    const run = contexts.get(this)?.run;
    if (!run || run.effects.tuning.blastEffectSize === run.effects.baseBlastSize) return detonate.call(this, missile, position);
    const baseRadius = Effects.getExplosionMaxRadius(run.effects.baseBlastSize);
    const radius = Effects.getExplosionMaxRadius(run.effects.tuning.blastEffectSize);
    const restore = [];
    let damageDepth = 0;
    for (const enemy of this.enemyManager.enemies) {
      if (!enemy.alive) continue;
      const own = Object.getOwnPropertyDescriptor(enemy, 'takeDamage');
      const original = enemy.takeDamage;
      const centerDistance = enemy.mesh.position.distanceTo(position);
      const distance = enemy.patch19Ship && centerDistance > radius
        ? enemy.patch19Ship.box.distanceToPoint(position) : centerDistance;
      enemy.takeDamage = function (damage, ...args) {
        const expected = Math.round(CONFIG.missile.damage * (1 - .45 * distance / radius));
        const corrected = damageDepth === 0 && damage === expected
          ? Math.round(CONFIG.missile.damage * (1 - .45 * Math.min(distance / baseRadius, 1))) : damage;
        damageDepth++;
        try { return original.call(this, corrected, ...args); }
        finally { damageDepth--; }
      };
      restore.push(() => { if (own) Object.defineProperty(enemy, 'takeDamage', own); else delete enemy.takeDamage; });
    }
    try { return detonate.call(this, missile, position); }
    finally { for (const reset of restore) reset(); }
  });
};
