import { Game } from './Game.js';
import { onLanguageChange, registerMessages, t } from './i18n.js';
import { partDescription, partName } from './partsLocalization.js';
import testMessages from './locales/partsTest.json' with { type: 'json' };

registerMessages(testMessages);

// Rollback: remove only the Patch24 import from main.js, rebuild and reload.
// No direct Patch23 import: removing the shop patch leaves this adapter dormant.
const sessions = new WeakMap();

function createPanel(session) {
  if (typeof document === 'undefined') return;
  const panel = document.createElement('aside');
  panel.dataset.patch24Hud = '';
  panel.style.cssText = 'position:fixed;left:16px;top:96px;max-width:min(360px,calc(100vw - 32px));box-sizing:border-box;padding:10px 14px;background:#0a1a2bed;border:1px solid #70c9ff;border-radius:6px;color:#eaf6ff;font:14px/1.45 Arial,sans-serif;z-index:12;pointer-events:none;display:none';
  const title = document.createElement('div');
  title.style.cssText = 'font-size:11px;letter-spacing:1px;color:#a6d8f5';
  const name = document.createElement('div');
  name.style.cssText = 'font-weight:bold;margin:5px 0';
  name.setAttribute('aria-live', 'polite');
  const description = document.createElement('div');
  const hint = document.createElement('div');
  hint.style.cssText = 'font-size:11px;margin-top:6px;color:#a6d8f5';
  panel.append(title, name, description, hint);
  document.body.appendChild(panel);
  Object.assign(session, { panel, title, name, description, hint });
}

function paint(game, session) {
  if (!session.panel) return;
  session.panel.setAttribute('aria-label', t('parts.test.ariaLabel'));
  session.title.textContent = t('parts.test.title');
  session.hint.textContent = t('parts.test.hint');
  const part = session.parts[session.index];
  session.panel.style.display = session.active && ['playing', 'paused'].includes(game.state) && part ? 'block' : 'none';
  if (!part) return;
  session.panel.dataset.enabled = String(session.enabled);
  session.panel.dataset.partId = part.id;
  session.panel.style.borderColor = session.enabled ? '#70c9ff' : '#65717d';
  session.name.style.color = session.enabled ? '#eaf6ff' : '#88939d';
  session.description.style.color = session.enabled ? '#c7e6f7' : '#88939d';
  session.name.textContent = t('parts.test.selection', {
    index: session.index + 1, total: session.parts.length, part: partName(part),
    status: t(session.enabled ? 'parts.test.on' : 'parts.test.off'),
  });
  session.description.textContent = partDescription(part);
}

function editable(target) {
  return target?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName);
}

function sessionFor(game) {
  let session = sessions.get(game);
  if (session) return session;
  if (typeof game.getSortieParts !== 'function' || typeof game.overrideSortieParts !== 'function') return null;
  session = { parts: [], index: 0, enabled: false, active: false, ammoOffset: 0, ammoRemainder: 0, livesCostApplied: 0 };
  sessions.set(game, session);
  createPanel(session);
  onLanguageChange(() => paint(game, session));
  const held = new Set();
  globalThis.window?.addEventListener('keydown', event => {
    if (game.state !== 'playing' || !session.active || editable(event.target)) return;
    const tab = event.code === 'Tab' || event.key === 'Tab';
    const control = ['ControlLeft', 'ControlRight'].includes(event.code) || event.key === 'Control';
    if ((!tab && !control) || (tab && (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const key = control ? 'Control' : 'Tab';
    if (event.repeat || held.has(key)) return;
    held.add(key);
    const index = tab ? (session.index + 1) % session.parts.length : session.index;
    switchPart(game, session, index, tab);
  }, true);
  globalThis.window?.addEventListener('keyup', event => {
    if (event.code === 'Tab' || event.key === 'Tab') held.delete('Tab');
    if (['ControlLeft', 'ControlRight'].includes(event.code) || event.key === 'Control') held.delete('Control');
  }, true);
  globalThis.window?.addEventListener('blur', () => held.clear());
  session.resetKeys = () => held.clear();
  return session;
}

function switchPart(game, session, index, enabled) {
  const previous = game.getSortieParts();
  const part = session.parts[index];
  if (!previous || !part) return false;
  const next = game.overrideSortieParts(enabled ? [part.id] : [], { practice: true });
  if (!next) return false;

  // Apply only the difference, keeping spent ammo, damage and earned rewards.
  // Carry a clamped negative ammo remainder so toggling cannot refill spent
  // bonus rounds. Track the actual lives deduction to avoid refunds at 1 life.
  const rawAmmo = game.missileAmmo - session.ammoOffset + session.ammoRemainder + next.effects.ammoBonus;
  game.missileAmmo = Math.max(0, rawAmmo);
  session.ammoRemainder = Math.min(0, rawAmmo);
  session.ammoOffset = next.effects.ammoBonus;
  const livesWithoutCost = game.player.lives + session.livesCostApplied;
  game.player.lives = Math.max(1, livesWithoutCost - next.effects.livesCost);
  session.livesCostApplied = livesWithoutCost - game.player.lives;

  const previousRate = previous.effects.tuning.fireRate;
  if (previousRate > 0) game.player.fireTimer *= next.effects.tuning.fireRate / previousRate;
  const previousWindow = previous.effects.tuning.windowSeconds[game.difficulty];
  const nextWindow = next.effects.tuning.windowSeconds[game.difficulty];
  if (game.killStreakTimer > 0) game.killStreakTimer = Math.min(nextWindow, Math.max(0, game.killStreakTimer + nextWindow - previousWindow));

  session.index = index;
  session.enabled = enabled;
  game.ui.updateLives(game.player.lives);
  game.ui.updateMissileAmmo(game.missileAmmo);
  game.ui.updateKillStreak(game.killStreak, game.nextKillStreakLifeReward, game.killStreakTimer, nextWindow);
  paint(game, session);
  return true;
}

const startGame = Game.prototype._startGame;
Game.prototype._startGame = function (...args) {
  const canStart = this.state === 'start';
  const result = startGame.apply(this, args);
  if (!canStart || this.state !== 'playing') return result;
  if (!new URLSearchParams(globalThis.window?.location?.search || '').has('partsTest')) return result;
  const parts = this.getSortieParts?.();
  if (!parts?.catalog.length) return result;
  const session = sessionFor(this);
  if (!session) return result;
  session.parts = parts.catalog;
  session.index = 0;
  session.active = true;
  session.ammoOffset = parts.effects.ammoBonus;
  session.ammoRemainder = 0;
  session.livesCostApplied = parts.livesCostApplied || 0;
  session.resetKeys();
  switchPart(this, session, 0, true);
  return result;
};

for (const method of ['_pauseGame', '_resumeGame', '_showResults', '_startEnding', '_restartGame']) {
  const original = Game.prototype[method];
  Game.prototype[method] = function (...args) {
    const session = sessions.get(this);
    if (session) {
      session.resetKeys();
      if (['_showResults', '_startEnding', '_restartGame'].includes(method)) session.active = false;
    }
    const result = original.apply(this, args);
    if (session) paint(this, session);
    return result;
  };
}
