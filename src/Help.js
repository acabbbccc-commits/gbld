import * as THREE from 'three';
import { isEnemyMarkerInRange } from './enemyMarkerRange.js';
import { localizedGameMode } from './gameplayText.js';
import { localizeElement, onLanguageChange, t } from './i18n.js';

const STREET_OBJECT_MARKER_MAX_DISTANCE = 35;
const STREET_OBJECT_REWARD_MAX_DISTANCE = 75;
const HELP_SETTINGS_KEY = 'aerial-assault-help-settings';
const HELP_SETTING_GROUPS = [
  'missileClick', 'streetObjectMarkers', 'missileRewardAnimation', 'killStreakAnimation',
  'enemyMarkerHeli', 'enemyMarkerGround', 'enemyMarkerTank', 'enemyMarkerBossA', 'enemyMarkerBossB',
  'offscreenEngagementEnemyIndicators', 'guidanceEvents', 'guidanceActions',
];
const HELP_DIFFICULTIES = ['tutorial', 'easy', 'hard', 'hell'];

function defaultHelpSettings(difficulty) {
  if (difficulty === 'tutorial') return Object.fromEntries(HELP_SETTING_GROUPS.map(id => [id, true]));
  if (difficulty === 'easy') {
    return Object.fromEntries(HELP_SETTING_GROUPS.map(id => [
      id,
      id === 'offscreenEngagementEnemyIndicators' || id.startsWith('enemyMarker'),
    ]));
  }
  return Object.fromEntries(HELP_SETTING_GROUPS.map(id => [
    id,
    id === 'enemyMarkerHeli' || id === 'enemyMarkerGround' || id === 'enemyMarkerTank'
      || id === 'offscreenEngagementEnemyIndicators',
  ]));
}

function loadHelpSettings() {
  try {
    const stored = JSON.parse(localStorage.getItem(HELP_SETTINGS_KEY) || 'null');
    return Object.fromEntries(HELP_DIFFICULTIES.map(difficulty => {
      const defaults = defaultHelpSettings(difficulty);
      const saved = stored?.[difficulty];
      return [difficulty, Object.fromEntries(HELP_SETTING_GROUPS.map(id => [
        id, typeof saved?.[id] === 'boolean' ? saved[id] : defaults[id],
      ]))];
    }));
  } catch {
    return Object.fromEntries(HELP_DIFFICULTIES.map(difficulty => [difficulty, defaultHelpSettings(difficulty)]));
  }
}

const MISSILE_HELP_STYLE = `
  .help-missile-click {
    position: fixed;
    z-index: 15;
    width: 40px;
    height: 54px;
    padding: 0;
    border: 0;
    background: transparent;
    color: #fff;
    cursor: pointer;
    pointer-events: auto;
    transform: translate(-50%, -50%);
    filter: drop-shadow(0 0 3px rgba(0, 0, 0, .95));
  }
  .help-missile-click[hidden] { display: none; }
  .help-missile-click svg { display: block; width: 100%; height: 100%; overflow: visible; }
  .help-missile-click .mouse-left-button { opacity: .55; }
  .help-missile-click .mouse-click-rays { opacity: .45; }
  .help-missile-click.is-pressed .mouse-left-button,
  .help-missile-click.is-pressed .mouse-click-rays { opacity: 1; }
  .help-missile-click:focus-visible { outline: 1px solid #fff; outline-offset: 3px; }
  .help-street-marker-layer {
    position: fixed;
    inset: 0;
    z-index: 5;
    overflow: hidden;
    pointer-events: none;
  }
  .help-street-marker {
    position: absolute;
    display: flex;
    justify-content: center;
    align-items: center;
    width: 60px;
    height: 60px;
    border: 3px solid #29cfff;
    border-radius: 50%;
    opacity: 0;
    transform: translate(-50%, -50%);
    transition: opacity 100ms linear;
    box-shadow: 0 0 10px #29cfff, inset 0 0 10px #29cfff;
    animation: help-street-marker-pulse 630ms ease-in-out infinite alternate;
  }
  .help-street-marker.is-visible { opacity: 1; }
  .help-street-marker__core {
    width: 20px;
    height: 20px;
    border: 2px solid #29cfff;
    border-radius: 50%;
  }
  .help-street-marker-flight {
    position: fixed;
    z-index: 16;
    display: flex;
    justify-content: center;
    align-items: center;
    width: 44px;
    height: 44px;
    border: 3px solid #29cfff;
    border-radius: 50%;
    color: #29cfff;
    pointer-events: none;
    box-shadow: 0 0 10px #29cfff, inset 0 0 10px #29cfff;
    animation: help-street-marker-flight 720ms cubic-bezier(.35, 0, .8, .35) both;
  }
  .help-streak-flight {
    position: fixed;
    z-index: 17;
    display: grid;
    place-items: center;
    width: 88px;
    height: 88px;
    box-sizing: border-box;
    border: 4px solid #fff;
    border-radius: 50%;
    background: radial-gradient(circle, #fff 0 13%, #ff6a00 16% 40%, #ff1717 68% 100%);
    color: #fff;
    font: 900 22px 'Courier New', monospace;
    pointer-events: none;
    box-shadow: 0 0 18px #fff, 0 0 36px #ff1717, 0 0 64px rgba(255, 35, 0, .95), inset 0 0 20px #fff;
    animation: help-streak-flight 900ms cubic-bezier(.2, .05, .65, .15) both;
  }
  .help-streak-flight::before {
    content: '';
    position: absolute;
    z-index: -1;
    width: 42px;
    height: 100px;
    border-radius: 50%;
    background: linear-gradient(to bottom, transparent, rgba(255, 76, 20, .88));
    filter: blur(4px);
    transform: translateY(48px);
  }
  .help-streak-flight::after {
    content: '';
    position: absolute;
    inset: -10px;
    border: 2px solid rgba(255, 255, 255, .95);
    border-radius: 50%;
    animation: help-streak-flight-ring 360ms ease-out infinite alternate;
  }
  .help-reward-notice {
    position: fixed;
    z-index: 19;
    min-width: 310px;
    padding: 14px 20px;
    border: 3px solid currentColor;
    border-radius: 12px;
    background: rgba(12, 5, 5, .92);
    color: #fff;
    font: 900 26px 'Courier New', monospace;
    letter-spacing: 1.5px;
    text-align: center;
    text-shadow: 0 0 9px currentColor;
    box-shadow: 0 0 28px currentColor, 0 0 54px currentColor, inset 0 0 20px rgba(255, 255, 255, .25);
    pointer-events: none;
    transform: translate(-50%, -50%);
    animation: help-reward-notice 1200ms cubic-bezier(.15, .75, .25, 1) both;
  }
  .help-reward-notice.is-streak { color: #ff3c32; }
  .help-reward-notice.is-life { color: #ffae36; font-size: 31px; }
  .help-reward-notice.is-life-arrival { color: #7dff75; font-size: 29px; }
  .help-guidance {
    position: fixed;
    left: 50%;
    z-index: 21;
    width: min(900px, 90vw);
    box-sizing: border-box;
    padding: 14px 24px 17px;
    border: 2px solid currentColor;
    border-radius: 12px;
    background: rgba(4, 13, 24, .9);
    text-align: center;
    pointer-events: none;
    transform: translateX(-50%);
    box-shadow: 0 0 22px currentColor, inset 0 0 18px rgba(255, 255, 255, .08);
  }
  .help-guidance[hidden] { display: none; }
  .help-guidance--event { top: 27%; color: #ffd166; }
  .help-guidance--action { top: 64%; color: #7feaff; }
  .help-guidance__label {
    display: block;
    margin-bottom: 5px;
    font: 700 13px 'Courier New', monospace;
    letter-spacing: 2px;
    text-transform: uppercase;
    opacity: .85;
  }
  .help-guidance__message {
    display: block;
    font: 900 clamp(21px, 3.2vw, 38px) 'Courier New', monospace;
    line-height: 1.2;
    letter-spacing: .5px;
    color: #fff;
    text-shadow: 0 0 12px currentColor, 0 2px 5px #000;
  }
  .help-guidance--event .help-guidance__message { color: #fff1bd; }
  .help-life-flight {
    position: fixed;
    z-index: 18;
    display: grid;
    place-items: center;
    width: 166px;
    height: 72px;
    border: 5px solid #fff1bd;
    border-radius: 38px;
    background: linear-gradient(135deg, #ffeb87, #ff8a19 58%, #f45100);
    color: #281000;
    font: 900 22px 'Courier New', monospace;
    text-shadow: 0 1px 0 rgba(255, 255, 255, .75);
    box-shadow: 0 0 24px #fff, 0 0 48px #ff6a00, 0 0 82px rgba(255, 125, 0, .95), inset 0 0 18px #fff5c4;
    pointer-events: none;
    animation: help-life-flight 900ms cubic-bezier(.2, .05, .65, .15) both;
  }
  .help-life-flight::before {
    content: '';
    position: absolute;
    z-index: -1;
    width: 56px;
    height: 148px;
    border-radius: 50%;
    background: linear-gradient(to bottom, transparent, rgba(255, 145, 25, .95));
    filter: blur(5px);
    transform: translateY(66px);
  }
  .help-streak-ring::after {
    content: '';
    position: absolute;
    inset: -18px -25px;
    border: 5px solid #ff2424;
    border-radius: 50%;
    pointer-events: none;
    animation: help-streak-ring 520ms ease-out 2;
  }
  .help-life-count-flash { display: inline-block; animation: help-life-count-flash 1400ms ease-in-out; }
  .help-lives-reward { animation: help-lives-reward 1400ms ease-in-out; }
  .help-street-marker-flight::after {
    content: '';
    width: 14px;
    height: 14px;
    border: 2px solid currentColor;
    border-radius: 50%;
  }
  .missile-pip.is-new { animation: help-missile-ammo-blink 900ms ease-in-out 3; }
  @keyframes help-street-marker-flight {
    from {
      left: var(--flight-start-x);
      top: var(--flight-start-y);
      transform: translate(-50%, -50%) scale(.85);
      opacity: 1;
    }
    to {
      left: var(--flight-end-x);
      top: var(--flight-end-y);
      transform: translate(-50%, -50%) scale(.25);
      opacity: .15;
    }
  }
  @keyframes help-street-marker-pulse {
    from { transform: translate(-50%, -50%) scale(.8); }
    to { transform: translate(-50%, -50%) scale(1.2); }
  }
  @keyframes help-streak-flight {
    0% { left: var(--flight-start-x); top: var(--flight-start-y); transform: translate(-50%, -50%) scale(.35) rotate(-12deg); opacity: 0; }
    12% { opacity: 1; }
    78% { opacity: 1; }
    100% { left: var(--flight-end-x); top: var(--flight-end-y); transform: translate(-50%, -50%) scale(.4) rotate(12deg); opacity: .1; }
  }
  @keyframes help-life-flight {
    0% { left: var(--flight-start-x); top: var(--flight-start-y); transform: translate(-50%, -50%) scale(.3); opacity: 0; }
    12% { opacity: 1; }
    78% { opacity: 1; }
    100% { left: var(--flight-end-x); top: var(--flight-end-y); transform: translate(-50%, -50%) scale(1.4); opacity: .15; }
  }
  @keyframes help-streak-flight-ring {
    from { transform: scale(.8); opacity: .4; }
    to { transform: scale(1.25); opacity: 1; }
  }
  @keyframes help-reward-notice {
    0% { opacity: 0; transform: translate(-50%, -50%) scale(.25); }
    12%, 76% { opacity: 1; transform: translate(-50%, -50%) scale(1.12); }
    24%, 64% { transform: translate(-50%, -50%) scale(1); }
    100% { opacity: 0; transform: translate(-50%, -90%) scale(.9); }
  }
  @keyframes help-streak-ring {
    0%, 100% { opacity: 0; transform: scale(.8); filter: drop-shadow(0 0 0 #ff1717); }
    35%, 70% { opacity: 1; transform: scale(1.08); filter: drop-shadow(0 0 8px #ff1717); }
  }
  @keyframes help-life-count-flash {
    0%, 100% { transform: scale(1); filter: none; }
    12%, 34%, 56%, 78% { transform: scale(2.1); filter: brightness(2.5) drop-shadow(0 0 15px #7dff75); }
    23%, 45%, 67%, 89% { transform: scale(1.25); filter: brightness(1.65); }
  }
  @keyframes help-lives-reward {
    0%, 100% { transform: scale(1); filter: none; text-shadow: 0 0 10px #0f0; }
    18%, 55%, 82% { transform: scale(1.2); filter: brightness(2.4); text-shadow: 0 0 18px #9fff92, 0 0 34px #16ff00; }
    36%, 72% { transform: scale(1.08); filter: brightness(1.6); }
  }
  @keyframes help-missile-ammo-blink {
    0%, 100% { background: #f4f2df; border-color: #f4f2df; box-shadow: 0 0 3px rgba(0, 0, 0, .9); }
    50% { background: #29cfff; border-color: #a6f0ff; box-shadow: 0 0 12px #29cfff, 0 0 22px #00aaff; }
  }
`;

export class Help {
  constructor(onLeftClick) {
    this.hints = [];
    this.missileDisplay = document.getElementById('missile-display');
    this.streetObjectMarkers = new Map();
    this.projectedStreetObjectPosition = new THREE.Vector3();
    this.pendingRewardPositions = [];
    this.rewardFlights = new Set();
    this.streakFlights = new Set();
    this.lifeFlights = new Set();
    this.feedbackNotices = new Set();
    this.streakDisplay = document.getElementById('kill-streak-display');
    this.streakBar = document.getElementById('kill-streak-bar');
    this.livesDisplay = document.getElementById('lives');
    this.currentContext = null;
    this.guidanceEventTimer = null;
    this.settingsByDifficulty = loadHelpSettings();
    this.settingsDifficulty = 'easy';
    this.settingsPanel = document.getElementById('help-settings');
    this.settingsPanel?.replaceChildren();
    this.settingsInputs = new Map();
    if (this.settingsPanel) this._createSettingsPanel();

    const style = document.createElement('style');
    style.textContent = MISSILE_HELP_STYLE;
    document.head.appendChild(style);

    this.guidanceEventElement = this._createGuidanceElement('event');
    this.guidanceActionElement = this._createGuidanceElement('action');

    const mouseButton = document.createElement('button');
    mouseButton.type = 'button';
    mouseButton.className = 'help-missile-click';
    mouseButton.dataset.i18nAriaLabel = this.usesSharedAmmo ? 'gameplay.help.rocketAria' : 'gameplay.help.missileAria';
    if (this.usesSharedAmmo) mouseButton.dataset.i18nTitle = 'gameplay.help.rocketTitle';
    localizeElement(mouseButton);
    mouseButton.innerHTML = `
      <svg viewBox="0 0 48 64" aria-hidden="true" focusable="false">
        <path d="M28 6C28-3 25-12 14-19" fill="none" stroke="currentColor" stroke-width="4.2" stroke-linecap="round"/>
        <g class="mouse-click-rays" fill="currentColor">
          <path d="M14 20 4 17.5q-2-.5-2.5 1.5t1.5 2.5l10 2.5Z"/>
          <path d="m13 29-10 1q-2 .2-2 2t2 1.8l10-1Z"/>
          <path d="m15 37-9 4q-2 1-1 2.8t2.8.8l9-4Z"/>
        </g>
        <path class="mouse-left-button" d="M24 5C14 5 8 12 8 23v16q7 3 14 3h2Z" fill="currentColor"/>
        <path d="M26 5c10 0 16 7 16 18v16q-7 3-14 3h-2Z" fill="currentColor"/>
        <path d="M8 46q16 6 32 0v1c0 10-7 16-16 16S8 57 8 47Z" fill="currentColor"/>
      </svg>`;
    // Prevent the hint's click from also reaching the game's global mouse input;
    // the button invokes the same missile action directly on click.
    mouseButton.addEventListener('pointerdown', event => event.stopPropagation());
    mouseButton.addEventListener('mousedown', event => event.stopPropagation());
    mouseButton.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      onLeftClick?.();
    });
    document.body.appendChild(mouseButton);

    this.hints.push({
      element: mouseButton,
      shouldShow: ({ difficulty, state, missileAmmo }) =>
        this.isEnabled(difficulty, 'missileClick') && state === 'playing' && missileAmmo >= 3,
      update: () => this._centerOnMissileDisplay(mouseButton),
      animate: pressed => mouseButton.classList.toggle('is-pressed', pressed),
    });

    const streetMarkerLayer = document.createElement('div');
    streetMarkerLayer.className = 'help-street-marker-layer';
    streetMarkerLayer.setAttribute('aria-hidden', 'true');
    document.body.appendChild(streetMarkerLayer);
    this.addHint(
      streetMarkerLayer,
      ({ difficulty, state }) => this.isEnabled(difficulty, 'streetObjectMarkers') && state === 'playing',
      context => this._updateStreetObjectMarkers(streetMarkerLayer, context)
    );
    onLanguageChange(() => {
      this._localizeSettingsDifficulty();
      if (this.currentContext) this._updateActionGuidance(this.currentContext);
      if (!this.guidanceEventElement.hidden) this._localizeEventGuidance();
    });
  }

  _createGuidanceElement(type) {
    const element = document.createElement('div');
    element.className = `help-guidance help-guidance--${type}`;
    element.hidden = true;
    element.setAttribute('aria-live', 'polite');
    const heading = document.createElement('span');
    heading.className = 'help-guidance__label';
    heading.dataset.i18n = `gameplay.help.guidance.${type}`;
    localizeElement(heading);
    const message = document.createElement('span');
    message.className = 'help-guidance__message';
    element.append(heading, message);
    element.messageElement = message;
    document.body.appendChild(element);
    return element;
  }

  showEventGuidance(key, difficulty = this.currentContext?.difficulty, params) {
    if (!this.isEnabled(difficulty, 'guidanceEvents') || this.currentContext?.state !== 'playing') return;
    this.eventGuidance = { key, params };
    this._localizeEventGuidance();
    this.guidanceEventElement.hidden = false;
    clearTimeout(this.guidanceEventTimer);
    this.guidanceEventTimer = setTimeout(() => {
      this.guidanceEventElement.hidden = true;
    }, 4200);
  }

  _localizeEventGuidance() {
    const { key, params } = this.eventGuidance;
    this.guidanceEventElement.messageElement.textContent = t(key, params);
  }

  _updateActionGuidance(context) {
    const { difficulty, state, missileAmmo, streetObjects = [], enemies = [], camera } = context;
    const element = this.guidanceActionElement;
    if (state !== 'playing' || !this.isEnabled(difficulty, 'guidanceActions')) {
      element.hidden = true;
      return;
    }

    if (missileAmmo > 0) {
      element.messageElement.textContent = t(this.usesSharedAmmo ? 'gameplay.help.action.sharedAmmo' : 'gameplay.help.action.missiles');
      element.hidden = false;
      return;
    }

    const visibleEnemy = camera && enemies.some(enemy => {
      if (!enemy.alive || !this.isEnemyMarkerEnabled(enemy.type, difficulty) || !enemy.mesh?.position) return false;
      if (!isEnemyMarkerInRange(enemy.mesh.position, camera)) return false;
      const screenPos = this.projectedStreetObjectPosition.copy(enemy.mesh.position).project(camera);
      return screenPos.z >= -1 && screenPos.z <= 1
        && screenPos.x >= -1 && screenPos.x <= 1
        && screenPos.y >= -1 && screenPos.y <= 1;
    });
    if (visibleEnemy) {
      element.messageElement.textContent = t('gameplay.help.action.enemies');
      element.hidden = false;
      return;
    }
    if (this.isEnabled(difficulty, 'streetObjectMarkers') && streetObjects.some(object => object.hp > 0)) {
      element.messageElement.textContent = t(this.usesSharedAmmo ? 'gameplay.help.action.resupplyShared' : 'gameplay.help.action.resupplyMissiles');
      element.hidden = false;
      return;
    }
    element.hidden = true;
  }

  _createSettingsPanel() {
    const difficultyLabel = document.createElement('label');
    difficultyLabel.className = 'help-settings__difficulty';
    const difficultyCaption = document.createElement('span');
    difficultyCaption.dataset.i18n = 'gameplay.help.settings.difficulty';
    localizeElement(difficultyCaption);
    difficultyLabel.append(difficultyCaption);
    const difficultySelect = document.createElement('select');
    difficultySelect.dataset.i18nAriaLabel = 'gameplay.help.settings.difficultyAria';
    localizeElement(difficultySelect);
    for (const difficulty of HELP_DIFFICULTIES) {
      const option = document.createElement('option');
      option.value = difficulty;
      option.dataset.i18n = `gameplay.mode.${difficulty}`;
      localizeElement(option);
      difficultySelect.appendChild(option);
    }
    difficultySelect.addEventListener('change', () => this.setSettingsDifficulty(difficultySelect.value));
    this.settingsDifficultySelect = difficultySelect;
    difficultyLabel.appendChild(difficultySelect);

    const title = document.createElement('h2');
    title.className = 'help-settings__title';
    this.settingsTitle = title;
    const options = document.createElement('div');
    options.className = 'help-settings__options';
    for (const id of HELP_SETTING_GROUPS) {
      const option = document.createElement('label');
      option.className = 'help-settings__option';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset.helpSetting = id;
      input.addEventListener('change', () => {
        this.settingsByDifficulty[this.settingsDifficulty][id] = input.checked;
        this._saveSettings();
      });
      const caption = document.createElement('span');
      const sharedAmmoLabel = this.usesSharedAmmo && (id === 'missileClick' || id === 'missileRewardAnimation');
      caption.dataset.i18n = `gameplay.help.settings.${id}${sharedAmmoLabel ? '.sharedAmmo' : ''}`;
      localizeElement(caption);
      option.append(input, caption);
      options.appendChild(option);
      this.settingsInputs.set(id, input);
    }
    this.settingsPanel.append(difficultyLabel, title, options);
    this.setSettingsDifficulty('easy');
  }

  _saveSettings() {
    try {
      localStorage.setItem(HELP_SETTINGS_KEY, JSON.stringify(this.settingsByDifficulty));
    } catch {
      // Keep the current session's settings usable when storage is unavailable.
    }
  }

  setSettingsDifficulty(difficulty) {
    if (!HELP_DIFFICULTIES.includes(difficulty)) return;
    this.settingsDifficulty = difficulty;
    if (this.settingsDifficultySelect) this.settingsDifficultySelect.value = difficulty;
    this._localizeSettingsDifficulty();
    for (const [id, input] of this.settingsInputs) {
      input.checked = this.settingsByDifficulty[difficulty][id];
    }
  }

  _localizeSettingsDifficulty() {
    if (this.settingsTitle) {
      this.settingsTitle.textContent = t('gameplay.help.settings.title', { difficulty: localizedGameMode(this.settingsDifficulty) });
    }
  }

  isEnabled(difficulty, setting) {
    return Boolean(this.settingsByDifficulty[difficulty]?.[setting]);
  }

  isEnemyMarkerEnabled(enemyType, difficulty = this.currentContext?.difficulty) {
    const setting = {
      bossD: 'enemyMarkerBossB',
      heli: 'enemyMarkerHeli', ground: 'enemyMarkerGround', tank: 'enemyMarkerTank',
      bossA: 'enemyMarkerBossA', bossE: 'enemyMarkerBossA', bossF: 'enemyMarkerBossA', bossB: 'enemyMarkerBossB', boss: 'enemyMarkerBossA',
    }[enemyType];
    return setting ? this.isEnabled(difficulty, setting) : false;
  }

  addHint(element, shouldShow, update = null) {
    this.hints.push({ element, shouldShow, update, animate: null });
  }

  update(context) {
    this.currentContext = context;
    this._updateActionGuidance(context);
    const framePressed = Math.floor(performance.now() / 500) % 2 === 1;
    for (const hint of this.hints) {
      const visible = Boolean(hint.shouldShow(context));
      hint.element.hidden = !visible;
      if (!visible) continue;
      hint.update?.(context);
      hint.animate?.(framePressed, context);
    }
  }

  _centerOnMissileDisplay(element) {
    if (!this.missileDisplay) return;
    const bounds = this.missileDisplay.getBoundingClientRect();
    element.style.left = `${bounds.left + bounds.width / 2}px`;
    element.style.top = `${bounds.top + bounds.height / 2}px`;
  }

  recordStreetObjectDestroyed(position, difficulty) {
    if (!this.isEnabled(difficulty, 'missileRewardAnimation') || !position?.isVector3) return;
    this.pendingRewardPositions.push(position.clone());
  }

  notifyMissileReward(difficulty, gained) {
    const key = this.usesSharedAmmo ? 'gameplay.help.event.earnedSharedAmmo'
      : gained > 1 ? 'gameplay.help.event.earnedMissiles' : 'gameplay.help.event.earnedMissile';
    this.showEventGuidance(key, difficulty, { gained });
  }

  notifyKillStreak(difficulty, streak, gainedLives) {
    if (gainedLives > 0) {
      const key = gainedLives === 1 ? 'gameplay.help.event.earnedLife' : 'gameplay.help.event.earnedLives';
      this.showEventGuidance(key, difficulty, { gainedLives });
    } else if (streak === 1) {
      this.showEventGuidance('gameplay.help.event.streakStart', difficulty);
    } else {
      this.showEventGuidance('gameplay.help.event.streakContinue', difficulty);
    }
  }

  animateKillStreak(position, gainedLives, difficulty, streak) {
    if ((difficulty !== 'tutorial' && difficulty !== 'easy')
      || !this.isEnabled(difficulty, 'killStreakAnimation') || !position?.isVector3) return;
    const { camera, state } = this.currentContext || {};
    if (state !== 'playing' || !camera || !this.streakBar) return;

    const screenPos = this.projectedStreetObjectPosition.copy(position).project(camera);
    const onScreen = screenPos.z >= -1 && screenPos.z <= 1
      && screenPos.x >= -1 && screenPos.x <= 1
      && screenPos.y >= -1 && screenPos.y <= 1;
    if (!onScreen) return;

    const targetBounds = this.streakBar.getBoundingClientRect();
    const targetX = targetBounds.left + targetBounds.width / 2;
    const targetY = targetBounds.top + targetBounds.height / 2;
    const marker = document.createElement('div');
    marker.className = 'help-streak-flight';
    marker.textContent = '+1';
    marker.style.setProperty('--flight-start-x', `${(screenPos.x * 0.5 + 0.5) * window.innerWidth}px`);
    marker.style.setProperty('--flight-start-y', `${(-screenPos.y * 0.5 + 0.5) * window.innerHeight}px`);
    marker.style.setProperty('--flight-end-x', `${targetX}px`);
    marker.style.setProperty('--flight-end-y', `${targetY}px`);
    marker.addEventListener('animationend', () => {
      marker.remove();
      this.streakFlights.delete(marker);
      this.streakDisplay?.classList.remove('help-streak-ring');
      void this.streakDisplay?.offsetWidth;
      this.streakDisplay?.classList.add('help-streak-ring');
      if (gainedLives > 0) {
        this._showRewardNotice(t('gameplay.help.reward.streakLives', { streak, gainedLives }), targetX, targetY + 68, 'is-life');
        this._animateLifeReward(targetX, targetY, gainedLives);
      } else {
        this._showRewardNotice(t('gameplay.help.reward.streakPlus', { streak }), targetX, targetY + 68, 'is-streak');
      }
    }, { once: true });
    document.body.appendChild(marker);
    this.streakFlights.add(marker);
  }

  _showRewardNotice(text, x, y, variant) {
    const notice = document.createElement('div');
    notice.className = `help-reward-notice ${variant}`;
    notice.textContent = text;
    notice.style.left = `${x}px`;
    notice.style.top = `${y}px`;
    notice.addEventListener('animationend', () => {
      notice.remove();
      this.feedbackNotices.delete(notice);
    }, { once: true });
    document.body.appendChild(notice);
    this.feedbackNotices.add(notice);
  }

  _animateLifeReward(startX, startY, gainedLives) {
    if (!this.livesDisplay) return;
    const bounds = this.livesDisplay.getBoundingClientRect();
    const marker = document.createElement('div');
    marker.className = 'help-life-flight';
    marker.textContent = t('gameplay.help.reward.lifeFlight', { gainedLives });
    marker.style.setProperty('--flight-start-x', `${startX}px`);
    marker.style.setProperty('--flight-start-y', `${startY}px`);
    marker.style.setProperty('--flight-end-x', `${bounds.left + bounds.width / 2}px`);
    marker.style.setProperty('--flight-end-y', `${bounds.top + bounds.height / 2}px`);
    marker.addEventListener('animationend', () => {
      marker.remove();
      this.lifeFlights.delete(marker);
      this._showRewardNotice(t('gameplay.help.reward.lifeArrival', { gainedLives }), bounds.left + bounds.width / 2, bounds.top - 32, 'is-life-arrival');
      const livesHud = this.livesDisplay.parentElement;
      livesHud?.classList.remove('help-lives-reward');
      void livesHud?.offsetWidth;
      livesHud?.classList.add('help-lives-reward');
      this.livesDisplay.classList.remove('help-life-count-flash');
      void this.livesDisplay.offsetWidth;
      this.livesDisplay.classList.add('help-life-count-flash');
      this.livesDisplay.addEventListener('animationend', () => {
        this.livesDisplay.classList.remove('help-life-count-flash');
      }, { once: true });
      livesHud?.addEventListener('animationend', () => livesHud.classList.remove('help-lives-reward'), { once: true });
    }, { once: true });
    document.body.appendChild(marker);
    this.lifeFlights.add(marker);
  }

  playMissileReward(gained, objectsPerMissile, difficulty) {
    const objectCount = gained * objectsPerMissile;
    const positions = this.pendingRewardPositions.splice(0, objectCount);
    if (!this.isEnabled(difficulty, 'missileRewardAnimation') || !positions.length) return;

    const { camera, state } = this.currentContext || {};
    if (state !== 'playing' || !camera || !this.missileDisplay) return;

    const targetBounds = this.missileDisplay.getBoundingClientRect();
    const targetX = targetBounds.left + targetBounds.width / 2;
    const targetY = targetBounds.top + targetBounds.height / 2;
    let flightIndex = 0;
    for (const position of positions) {
      if (camera.position.distanceToSquared(position) > STREET_OBJECT_REWARD_MAX_DISTANCE ** 2) continue;
      const screenPos = this.projectedStreetObjectPosition.copy(position).project(camera);
      const onScreen = screenPos.z >= -1 && screenPos.z <= 1
        && screenPos.x >= -1 && screenPos.x <= 1
        && screenPos.y >= -1 && screenPos.y <= 1;
      if (!onScreen) continue;

      const marker = document.createElement('div');
      marker.className = 'help-street-marker-flight';
      marker.style.setProperty('--flight-start-x', `${(screenPos.x * 0.5 + 0.5) * window.innerWidth}px`);
      marker.style.setProperty('--flight-start-y', `${(-screenPos.y * 0.5 + 0.5) * window.innerHeight}px`);
      marker.style.setProperty('--flight-end-x', `${targetX}px`);
      marker.style.setProperty('--flight-end-y', `${targetY}px`);
      marker.style.animationDelay = `${flightIndex * 65}ms`;
      marker.addEventListener('animationend', () => {
        marker.remove();
        this.rewardFlights.delete(marker);
      }, { once: true });
      document.body.appendChild(marker);
      this.rewardFlights.add(marker);
      flightIndex += 1;
    }
  }

  flashMissileAmmo(gained, difficulty = this.currentContext?.difficulty) {
    if (!this.isEnabled(difficulty, 'missileRewardAnimation')) return;
    const pips = [...(this.missileDisplay?.querySelectorAll('.missile-pip') || [])].slice(-gained);
    for (const pip of pips) {
      pip.classList.remove('is-new');
      void pip.offsetWidth;
      pip.classList.add('is-new');
      pip.addEventListener('animationend', () => pip.classList.remove('is-new'), { once: true });
    }
  }

  resetMissileReward() {
    clearTimeout(this.guidanceEventTimer);
    this.guidanceEventElement.hidden = true;
    this.guidanceActionElement.hidden = true;
    this.pendingRewardPositions = [];
    for (const marker of this.rewardFlights) marker.remove();
    this.rewardFlights.clear();
    for (const marker of this.streakFlights) marker.remove();
    this.streakFlights.clear();
    for (const marker of this.lifeFlights) marker.remove();
    this.lifeFlights.clear();
    for (const notice of this.feedbackNotices) notice.remove();
    this.feedbackNotices.clear();
    this.streakDisplay?.classList.remove('help-streak-ring');
    this.livesDisplay?.classList.remove('help-life-count-flash');
    this.livesDisplay?.parentElement?.classList.remove('help-lives-reward');
  }

  _updateStreetObjectMarkers(layer, { streetObjects = [], camera }) {
    if (!camera) return;
    const intactObjects = new Set(streetObjects.filter(object => object.hp > 0));

    for (const [object, markerEntry] of this.streetObjectMarkers) {
      if (intactObjects.has(object)) continue;
      markerEntry.element.remove();
      this.streetObjectMarkers.delete(object);
    }

    for (const object of intactObjects) {
      let markerEntry = this.streetObjectMarkers.get(object);
      if (!markerEntry) {
        const marker = document.createElement('div');
        marker.className = 'help-street-marker';
        marker.innerHTML = '<span class="help-street-marker__core"></span>';
        const bounds = new THREE.Box3().setFromObject(object.group);
        markerEntry = { element: marker, position: bounds.getCenter(new THREE.Vector3()) };
        layer.appendChild(marker);
        this.streetObjectMarkers.set(object, markerEntry);
      }

      const { element: marker } = markerEntry;
      const nearEnough = camera.position.distanceToSquared(markerEntry.position)
        <= STREET_OBJECT_MARKER_MAX_DISTANCE ** 2;
      if (!nearEnough) {
        marker.classList.remove('is-visible');
        continue;
      }

      const screenPos = this.projectedStreetObjectPosition.copy(markerEntry.position).project(camera);
      const onScreen = screenPos.z >= -1 && screenPos.z <= 1
        && screenPos.x >= -1 && screenPos.x <= 1
        && screenPos.y >= -1 && screenPos.y <= 1;
      if (!onScreen) {
        marker.classList.remove('is-visible');
        continue;
      }

      marker.style.left = `${(screenPos.x * 0.5 + 0.5) * window.innerWidth}px`;
      marker.style.top = `${(-screenPos.y * 0.5 + 0.5) * window.innerHeight}px`;
      marker.classList.add('is-visible');
    }
  }
}
