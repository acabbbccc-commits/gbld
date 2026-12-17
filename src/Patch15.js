import * as THREE from 'three';
import { Game } from './Game.js';
import { Help } from './Help.js';
import { UI } from './UI.js';
import { Player } from './Player.js';
import { Enemy } from './Enemy.js';
import { Stage } from './Stage.js';
import { Effects } from './Effects.js';
import { SoundSystem } from './Audio.js';
import { CONFIG } from './config.js';
import { getLanguage, localizeElement, onLanguageChange, t } from './patchText.js';

// Rollback: remove only the Patch15 import in main.js, then reload/rebuild.
// Load last. All DOM, styles, synthesized sounds and prototype hooks live here.
// Independent settings use their own storage key so Help's original loader and
// a rollback cannot discard or alter the player's existing Help preferences.
const SETTINGS_KEY = 'aerial-assault-patch15-ui-settings';
const DIFFICULTIES = ['tutorial', 'easy', 'hard', 'hell'];
const SETTING_IDS = new Set(['streakPulse', 'scoreReels', 'enemyDamage', 'streetDamage', 'damageStyle', 'shortDamage']);
const BOSS_TYPES = new Set(['boss', 'bossA', 'bossB', 'bossC', 'bossE', 'bossF']);
const COLORS = { gun: '#ffffff', rocket: '#ffe14d', missile: '#73ff65' };
BOSS_TYPES.add('bossD');
const settingsLoaded = new WeakSet();
const gamesByScene = new WeakMap();
const gamesByHelp = new WeakMap();
const gamesByUI = new WeakMap();
const gamesByEffects = new WeakMap();
const feedback = new WeakMap();
const coinVoices = new WeakMap();
let damageContext = null;

function loadSettings(help) {
  if (settingsLoaded.has(help)) return;
  let stored;
  try { stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'); } catch { /* Session defaults. */ }
  for (const difficulty of DIFFICULTIES) {
    const settings = help.settingsByDifficulty[difficulty] ??= {};
    for (const id of SETTING_IDS) {
      settings[id] = typeof stored?.[difficulty]?.[id] === 'boolean' ? stored[difficulty][id] : true;
    }
  }
  settingsLoaded.add(help);
}

const setSettingsDifficulty = Help.prototype.setSettingsDifficulty;
Help.prototype.setSettingsDifficulty = function (...args) {
  loadSettings(this);
  return setSettingsDifficulty.apply(this, args);
};
const createSettingsPanel = Help.prototype._createSettingsPanel;
Help.prototype._createSettingsPanel = function (...args) {
  loadSettings(this);
  const result = createSettingsPanel.apply(this, args);
  const options = this.settingsPanel.querySelector('.help-settings__options');
  for (const id of SETTING_IDS) {
    const option = document.createElement('label');
    option.className = 'help-settings__option';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.dataset.helpSetting = id;
    input.addEventListener('change', () => {
      this.settingsByDifficulty[this.settingsDifficulty][id] = input.checked;
      this._saveSettings();
    });
    const label = document.createElement('span');
    label.dataset.i18n = `patch.feedback.setting.${id}`;
    localizeElement(label);
    option.append(input, label);
    options.appendChild(option);
    this.settingsInputs.set(id, input);
  }
  this.setSettingsDifficulty(this.settingsDifficulty);
  return result;
};
const saveSettings = Help.prototype._saveSettings;
Help.prototype._saveSettings = function (...args) {
  const result = saveSettings.apply(this, args);
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(Object.fromEntries(DIFFICULTIES.map(difficulty =>
      [difficulty, Object.fromEntries([...SETTING_IDS].map(id => [id, this.settingsByDifficulty[difficulty][id]]))]))));
  } catch { /* Keep toggles usable when storage is unavailable. */ }
  const game = gamesByHelp.get(this);
  if (game) updateFeedback(game);
  return result;
};
const isEnabled = Help.prototype.isEnabled;
Help.prototype.isEnabled = function (difficulty, setting) {
  if (SETTING_IDS.has(setting)) loadSettings(this);
  return isEnabled.call(this, difficulty, setting);
};
const enabled = (game, setting) => game.help.isEnabled(game.difficulty, setting);

const style = document.createElement('style');
style.dataset.patch15 = '';
style.textContent = `
  .patch15-score {
    position:fixed;right:24px;bottom:24px;z-index:14;pointer-events:none;
    padding:12px 18px 14px;border:1px solid #ffdb7890;border-radius:9px;
    background:linear-gradient(135deg,#0c141eed,#241a08eb);color:#ffe48d;
    box-shadow:0 3px 18px #0008,inset 0 0 20px #ffb52c12;
    font-family:'Arial Narrow','Courier New',monospace;transform-origin:bottom right;
  }
  .patch15-score[hidden] { display:none; }
  body:has(#spawn-check-toggle-btn) .patch15-score { bottom:72px; }
  .patch15-score__label { font-size:11px;font-weight:700;letter-spacing:3px; }
  .patch15-score__reels { display:flex;margin-top:4px;font-size:clamp(24px,4vw,36px);font-weight:900;line-height:1; }
  .patch15-score__digit { display:block;height:1em;width:.68em;overflow:hidden; }
  .patch15-score__track { display:block;will-change:transform; }
  .patch15-score__track > span { display:block;height:1em;text-align:center; }
  .patch15-score__gain {
    position:absolute;right:18px;bottom:calc(100% + 8px);color:#fff2b6;
    font:900 24px 'Courier New',monospace;text-shadow:0 2px 4px #000,0 0 12px #ffc84f;
  }
  .patch15-damage { animation:none;white-space:nowrap;text-shadow:0 2px 3px #000,1px 0 2px #000,-1px 0 2px #000; }
  .patch15-damage--styled {
    font-family:'Arial Narrow',Impact,'Arial Black',sans-serif;font-size:28px;font-weight:900;
    -webkit-text-stroke:.5px #0008;
  }
  @media(max-width:500px) { .patch15-score { right:12px;bottom:14px;padding:10px 12px; } }
`;
document.head.appendChild(style);

function stateFor(game) {
  let state = feedback.get(game);
  if (state) return state;
  const root = document.createElement('div');
  root.className = 'patch15-score';
  root.hidden = true;
  root.setAttribute('role', 'status');
  root.setAttribute('aria-live', 'off');
  const label = document.createElement('div');
  label.className = 'patch15-score__label';
  label.dataset.i18n = 'patch.feedback.score';
  localizeElement(label);
  const reels = document.createElement('div');
  reels.className = 'patch15-score__reels';
  reels.setAttribute('aria-hidden', 'true');
  const gain = document.createElement('div');
  gain.className = 'patch15-score__gain';
  gain.hidden = true;
  gain.setAttribute('aria-hidden', 'true');
  root.append(label, reels, gain);
  document.body.appendChild(root);
  state = { root, reels, gain, digits: [], score: null, streak: 0, markers: new Map(),
    animations: new Set(), burstCount: 0, burstPoints: 0, soundTimer: null };
  onLanguageChange(() => updateScoreLabel(state));
  feedback.set(game, state);
  return state;
}

function bindGame(game) {
  gamesByScene.set(game.scene, game);
  gamesByHelp.set(game.help, game);
  gamesByUI.set(game.ui, game);
  gamesByEffects.set(game.effects, game);
  return stateFor(game);
}

function animate(state, element, frames, options, finished = null) {
  const animation = element.animate(frames, options);
  state.animations.add(animation);
  animation.addEventListener('finish', () => { state.animations.delete(animation); finished?.(); }, { once: true });
  animation.addEventListener('cancel', () => state.animations.delete(animation), { once: true });
  return animation;
}

function setScore(game, score, roll = false) {
  const state = stateFor(game);
  const total = Math.max(0, Math.floor(Number(score) || 0));
  const text = String(total).padStart(7, '0');
  const previous = state.score === null ? text : String(state.score).padStart(text.length, '0');
  while (state.digits.length < text.length) {
    const window = document.createElement('span');
    window.className = 'patch15-score__digit';
    const track = document.createElement('span');
    track.className = 'patch15-score__track';
    // Three complete rotations leave room to resume a reel mid-animation.
    for (let index = 0; index < 30; index++) {
      const digit = document.createElement('span');
      digit.textContent = String(index % 10);
      track.appendChild(digit);
    }
    window.appendChild(track);
    state.reels.prepend(window);
    state.digits.unshift({ window, track, animation: null });
  }
  while (state.digits.length > text.length) {
    const digit = state.digits.shift();
    digit.animation?.cancel();
    digit.window.remove();
  }
  for (let index = 0; index < text.length; index++) {
    const digit = state.digits[index];
    const target = Number(text[index]);
    if (roll && (text[index] !== previous[index] || digit.animation?.playState === 'running')) {
      const transform = getComputedStyle(digit.track).transform;
      const height = digit.window.getBoundingClientRect().height || 36;
      const start = transform === 'none' ? Number(previous[index])
        : ((-new DOMMatrixReadOnly(transform).m42 / height) % 10 + 10) % 10;
      digit.animation?.cancel();
      digit.track.style.transform = `translateY(-${target}em)`;
      digit.animation = animate(state, digit.track,
        [{ transform: `translateY(-${start}em)` }, { transform: `translateY(-${20 + target}em)` }],
        { duration: 520 + index * 35, easing: 'cubic-bezier(.12,.65,.18,1)' });
    } else if (!roll) {
      digit.animation?.cancel();
      digit.track.style.transform = `translateY(-${target}em)`;
    }
  }
  state.score = total;
  state.root.dataset.total = String(total);
  updateScoreLabel(state);
}

function updateScoreLabel(state) {
  if (state.score === null) return;
  state.root.setAttribute('aria-label', t('patch.feedback.scoreAria', { score: state.score.toLocaleString(getLanguage()) }));
}

function stopCoins(audio) {
  const voices = coinVoices.get(audio);
  if (!voices) return;
  for (const voice of voices) {
    voice.oscillator.onended = null;
    try { voice.oscillator.stop(); } catch { /* Already stopped. */ }
    voice.oscillator.disconnect();
    voice.gain.disconnect();
  }
  voices.clear();
}

SoundSystem.prototype.playScoreCoins = function (count = 1) {
  if (!this.initialized || this.ctx.state !== 'running') return;
  stopCoins(this);
  const voices = new Set();
  coinVoices.set(this, voices);
  const coins = count > 1 ? Math.min(12, 3 + count * 2) : 1;
  const start = this.ctx.currentTime;
  for (let coin = 0; coin < coins; coin++) {
    const strike = start + coin * (count > 1 ? .035 : .075);
    const pitch = 1 + (coin % 4) * .07;
    for (const [note, frequency] of [1320, 1980].entries()) {
      const time = strike + note * .055;
      const oscillator = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      oscillator.type = 'triangle';
      oscillator.frequency.setValueAtTime(frequency * pitch, time);
      oscillator.frequency.exponentialRampToValueAtTime(frequency * pitch * 1.12, time + .025);
      gain.gain.setValueAtTime(.0001, time);
      gain.gain.exponentialRampToValueAtTime(count > 1 ? .15 : .32, time + .003);
      gain.gain.exponentialRampToValueAtTime(.0001, time + .19);
      oscillator.connect(gain);
      gain.connect(this.masterGain);
      const voice = { oscillator, gain };
      voices.add(voice);
      oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); voices.delete(voice); };
      oscillator.start(time);
      oscillator.stop(time + .2);
    }
  }
};

function clearBurst(game, state) {
  clearTimeout(state.soundTimer);
  state.soundTimer = null;
  state.burstCount = 0;
  state.burstPoints = 0;
  stopCoins(game.audio);
}

function scoreGained(game, points) {
  const state = stateFor(game);
  if (game.state !== 'playing' || !enabled(game, 'scoreReels')) return;
  state.root.hidden = false;
  setScore(game, game.player.score, true);
  state.burstCount++;
  state.burstPoints += points;
  state.gain.hidden = false;
  state.gain.textContent = `+${state.burstPoints.toLocaleString()}`;
  state.gainAnimation?.cancel();
  state.gainAnimation = animate(state, state.gain, [
    { opacity: 1, transform: 'translateY(8px) scale(.85)' },
    { opacity: 1, transform: 'translateY(-4px) scale(1.25)', offset: .2 },
    { opacity: 0, transform: 'translateY(-34px) scale(1)' },
  ], { duration: 850, easing: 'ease-out' }, () => { state.gain.hidden = true; });
  state.scoreAnimation?.cancel();
  state.scoreAnimation = animate(state, state.root, [
    { transform: 'scale(1)', filter: 'brightness(1)' },
    { transform: 'scale(1.14)', filter: 'brightness(1.8)', offset: .22 },
    { transform: 'scale(1)', filter: 'brightness(1)' },
  ], { duration: 420, easing: 'ease-out' });
  // Collect simultaneous kills and rapid destruction into one bounded cascade.
  if (state.soundTimer === null) state.soundTimer = setTimeout(() => {
    const count = state.burstCount;
    state.soundTimer = null;
    state.burstCount = 0;
    state.burstPoints = 0;
    if (game.state === 'playing' && enabled(game, 'scoreReels')) game.audio.playScoreCoins(count);
  }, 100);
}

const addScore = Player.prototype.addScore;
Player.prototype.addScore = function (...args) {
  const before = this.score;
  const result = addScore.apply(this, args);
  const game = gamesByScene.get(this.scene);
  if (game && this.score > before) scoreGained(game, this.score - before);
  return result;
};

const updateKillStreak = UI.prototype.updateKillStreak;
UI.prototype.updateKillStreak = function (streak, ...args) {
  const result = updateKillStreak.call(this, streak, ...args);
  const game = gamesByUI.get(this);
  if (!game) return result;
  const state = stateFor(game);
  if (streak > 0 && streak !== state.streak && game.state === 'playing' && enabled(game, 'streakPulse')) {
    const element = document.getElementById('kill-streak-display');
    if (element) {
      state.streakAnimation?.cancel();
      element.style.transformOrigin = 'right top';
      const scale = window.innerWidth < 500 ? 1.45 : 1.85;
      state.streakAnimation = animate(state, element, [
        { transform: 'scale(1) rotate(0deg)', filter: 'brightness(1)' },
        { transform: `scale(${scale}) rotate(-4deg)`, filter: 'brightness(2.3) drop-shadow(0 0 12px #ffb83d)', offset: .16 },
        { transform: 'scale(1.25) rotate(3deg)', filter: 'brightness(1.7)', offset: .42 },
        { transform: 'scale(1.1) rotate(-1deg)', filter: 'brightness(1.3)', offset: .65 },
        { transform: 'scale(1) rotate(0deg)', filter: 'brightness(1)' },
      ], { duration: 570, easing: 'ease-out' });
    }
  }
  state.streak = streak;
  return result;
};

function removeMarker(state, element) {
  state.markers.get(element)?.animation.cancel();
  state.markers.delete(element);
  element.remove();
}

function showDamage(game, x, y, damage, weapon = 'gun', kind = 'boss') {
  if (game.state !== 'playing' || !Number.isFinite(damage) || damage <= 0) return;
  if (kind === 'enemy' && !enabled(game, 'enemyDamage')) return;
  if (kind === 'street' && !enabled(game, 'streetDamage')) return;
  const state = stateFor(game);
  // Bound DOM work even during large blasts and sustained automatic fire.
  if (state.markers.size >= 96) removeMarker(state, state.markers.keys().next().value);
  const styled = enabled(game, 'damageStyle');
  const duration = CONFIG.effects.hitMarkerDuration * 1000 * (enabled(game, 'shortDamage') ? .5 : 1);
  const element = document.createElement('div');
  element.className = `hit-marker patch15-damage${styled ? ' patch15-damage--styled' : ''}`;
  element.dataset.weapon = weapon;
  element.dataset.target = kind;
  element.setAttribute('aria-hidden', 'true');
  element.textContent = String(Math.max(1, Math.round(damage)));
  element.style.left = `${x}px`;
  element.style.top = `${y}px`;
  if (styled) element.style.color = COLORS[weapon] || COLORS.gun;
  document.body.appendChild(element);
  const lateral = styled ? (Math.random() < .5 ? -1 : 1) * (18 + Math.random() * 42) : 0;
  const rise = styled ? 40 + Math.random() * 26 : 30;
  const frames = styled ? [
    { opacity: 1, transform: 'translate(-50%, -50%) scale(.8)' },
    { opacity: 1, transform: `translate(calc(-50% + ${lateral * .3}px), calc(-50% - ${rise * .35}px)) scale(1.12)`, offset: .28 },
    { opacity: 0, transform: `translate(calc(-50% + ${lateral}px), calc(-50% - ${rise}px)) scale(.95)` },
  ] : [{ opacity: 1, transform: 'translateY(0)' }, { opacity: 0, transform: 'translateY(-30px)' }];
  const animation = animate(state, element, frames, { duration, easing: 'ease-out' }, () => removeMarker(state, element));
  state.markers.set(element, { animation, kind });
}

function showWorldDamage(game, position, damage, weapon, kind) {
  if (!position) return;
  const projected = position.clone().project(game.camera);
  if (projected.z < -1 || projected.z > 1 || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1) return;
  const rect = game.renderer.domElement.getBoundingClientRect();
  showDamage(game, rect.left + (projected.x + 1) * rect.width / 2,
    rect.top + (1 - projected.y) * rect.height / 2, damage, weapon, kind);
}

const takeDamage = Enemy.prototype.takeDamage;
Enemy.prototype.takeDamage = function (damage, ...args) {
  const alive = this.alive;
  const hp = this.hp;
  const result = takeDamage.call(this, damage, ...args);
  const game = damageContext?.game || gamesByScene.get(this.scene);
  if (alive && this.hp < hp && game) {
    const weapon = damageContext?.weapon || 'gun';
    const kind = BOSS_TYPES.has(this.type) ? 'boss' : 'enemy';
    // The normal gun path already supplies the exact hit coordinates afterwards.
    if (damageContext?.weapon === 'gun') damageContext.enemyHit = { damage, weapon, kind };
    else showWorldDamage(game, this.boundingSphere?.center || this.mesh.position, damage, weapon, kind);
  }
  return result;
};

const showHitMarker = Effects.prototype.showHitMarker;
Effects.prototype.showHitMarker = function (x, y, damage) {
  const game = damageContext?.game || gamesByEffects.get(this);
  if (!game) return showHitMarker.call(this, x, y, damage);
  const hit = damageContext?.enemyHit;
  showDamage(game, x, y, damage, hit?.weapon || damageContext?.weapon || 'gun', hit?.kind || 'boss');
};

const damageAtPoint = Stage.prototype.damageAtPoint;
Stage.prototype.damageAtPoint = function (target, damage = 1, ...args) {
  const hp = target.hp;
  const result = damageAtPoint.call(this, target, damage, ...args);
  const game = damageContext?.game || gamesByScene.get(this.scene);
  if (result && hp > 0 && target.hp < hp && game) {
    showWorldDamage(game, result.point, damage, damageContext?.weapon || 'gun', 'street');
  }
  return result;
};

// Patch3 updates air missiles inside _updateMissiles; its nested rocket
// detonation gets its own context. Always restore it, including on exceptions.
for (const [method, weapon] of [['_handleShoot', 'gun'], ['_updateMissiles', 'missile'], ['_detonateMissile', 'rocket']]) {
  const original = Game.prototype[method];
  Game.prototype[method] = function (...args) {
    bindGame(this);
    const previous = damageContext;
    damageContext = { game: this, weapon };
    try { return original.apply(this, args); } finally { damageContext = previous; }
  };
}

function resetFeedback(game) {
  const state = feedback.get(game);
  if (!state) return;
  clearBurst(game, state);
  for (const animation of state.animations) animation.cancel();
  state.animations.clear();
  for (const element of state.markers.keys()) element.remove();
  state.markers.clear();
  state.gain.hidden = true;
  state.streak = 0;
  state.score = null;
  state.root.hidden = true;
  setScore(game, game.player.score);
}

function updateFeedback(game) {
  const state = stateFor(game);
  const active = game.state === 'playing' || game.state === 'paused';
  const wasHidden = state.root.hidden;
  state.root.hidden = !active || !enabled(game, 'scoreReels');
  if (!active) {
    if (state.animations.size || state.soundTimer !== null || state.markers.size) resetFeedback(game);
    return;
  }
  if (state.root.hidden) {
    clearBurst(game, state);
    state.gain.hidden = true;
    state.gainAnimation?.cancel();
    state.scoreAnimation?.cancel();
    if (!wasHidden || state.score !== game.player.score) setScore(game, game.player.score);
  } else if (state.score !== game.player.score) setScore(game, game.player.score);
  if (!enabled(game, 'streakPulse')) state.streakAnimation?.cancel();
  for (const [element, marker] of state.markers) {
    if ((marker.kind === 'enemy' && !enabled(game, 'enemyDamage'))
      || (marker.kind === 'street' && !enabled(game, 'streetDamage'))) removeMarker(state, element);
  }
  for (const animation of state.animations) {
    if (game.state === 'paused' && animation.playState === 'running') animation.pause();
    else if (game.state === 'playing' && animation.playState === 'paused') animation.play();
  }
  if (game.state === 'paused') clearBurst(game, state);
}

const resetHelp = Help.prototype.resetMissileReward;
Help.prototype.resetMissileReward = function (...args) {
  const result = resetHelp.apply(this, args);
  const game = gamesByHelp.get(this);
  if (game) resetFeedback(game);
  return result;
};
const disposeEffects = Effects.prototype.dispose;
Effects.prototype.dispose = function (...args) {
  const result = disposeEffects.apply(this, args);
  const game = gamesByEffects.get(this);
  if (game) resetFeedback(game);
  return result;
};
const startGame = Game.prototype._startGame;
Game.prototype._startGame = function (...args) {
  bindGame(this);
  const result = startGame.apply(this, args);
  resetFeedback(this);
  updateFeedback(this);
  return result;
};
const animateGame = Game.prototype._animate;
Game.prototype._animate = function (...args) {
  bindGame(this);
  const result = animateGame.apply(this, args);
  updateFeedback(this);
  return result;
};
