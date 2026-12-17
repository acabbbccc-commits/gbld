import { Game } from './Game.js';
import { Enemy } from './Enemy.js';
import { EnemyManager } from './EnemyManager.js';
import { ReplayRecording, ReplayPlayback } from './Replay.js';
import { localizeElement, t } from './patchText.js';

const sessions = new WeakMap();
let updating = null;
function session(game) {
  let value = sessions.get(game);
  if (!value) { value = {}; sessions.set(game, value); }
  return value;
}
function clear(game) {
  const s = session(game);
  s.playback?.dispose(); s.recording?.dispose();
  s.playback = s.recording = null;
  s.controls?.remove(); s.button?.remove();
  s.controls = s.button = null;
  if (typeof document !== 'undefined') document.body.classList.remove('gbld-replay');
}
function capture(game, recording, force = false) {
  if (!recording?.available) return;
  try { recording.capture(game, 0, force); }
  catch (error) {
    recording.dispose(); recording.available = false;
    console.warn('[Replay] Recording stopped:', error);
  }
}
function protectedButton(key, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.i18n = `patch.replay.${key}`;
  localizeElement(button);
  button.style.cssText = 'padding:10px;margin:4px;cursor:pointer;background:#17344c;color:white;border:1px solid #83b1d0;border-radius:4px';
  for (const name of ['mousedown', 'mouseup', 'keydown', 'keyup']) button.addEventListener(name, event => event.stopPropagation());
  button.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); action(); });
  return button;
}
function closeReplay(game) {
  const s = session(game);
  s.playback?.dispose(); s.playback = null;
  s.controls?.remove(); s.controls = null;
  game.state = s.resultState;
  game.ui.gameOverScreen.style.display = s.resultDisplay;
  document.body.classList.remove('gbld-replay');
  game.clock.getDelta();
}
function openReplay(game) {
  const s = session(game);
  if (!['victory', 'gameover'].includes(game.state) || !s.recording?.frames.length) return;
  s.resultState = game.state;
  s.resultDisplay = game.ui.gameOverScreen.style.display;
  s.playback = new ReplayPlayback(s.recording, game.camera.aspect);
  // Only buildings obstruct the camera; soldiers and props do not pull it in.
  const buildingIds = new Set();
  for (const building of game.stage.buildings || []) building.traverse(node => buildingIds.add(node.uuid));
  s.playback.obstacles = [...buildingIds].map(id => s.recording.templates.get(id)).filter(Boolean);
  game.state = 'replay';
  document.body.style.cursor = 'default';
  document.body.classList.add('gbld-replay');
  if (!document.getElementById('gbld-replay-style')) {
    const style = document.createElement('style'); style.id = 'gbld-replay-style';
    style.textContent = 'body.gbld-replay > :not(canvas):not([data-replay-controls]):not(script):not(style) { visibility:hidden !important; }';
    document.head.append(style);
  }
  game.ui.gameOverScreen.style.display = 'none';
  const controls = document.createElement('aside');
  controls.dataset.replayControls = '';
  controls.style.cssText = 'position:fixed;bottom:20px;left:50%;transform:translateX(-50%);z-index:1000;background:#0a172bea;color:white;padding:12px;width:min(850px,95vw);text-align:center;pointer-events:auto';
  for (const name of ['click', 'mousedown', 'mouseup', 'keydown', 'keyup']) controls.addEventListener(name, e => e.stopPropagation());
  const label = document.createElement('div'); label.setAttribute('aria-live', 'polite');
  s.label = label;
  controls.append(label, protectedButton('playPause', () => { s.playback.paused = !s.playback.paused; }),
    protectedButton('restart', () => { s.playback.time = s.recording.frames[0].time; s.playback.paused = false; }));
  for (const view of ['front', 'side', 'overhead', 'enemy']) {
    controls.append(protectedButton(view, () => { s.playback.view = view; }));
  }
  controls.append(protectedButton('changePosition', () => { s.playback.variant = (s.playback.variant + 1) % 3; }),
    protectedButton('nextEnemy', () => { s.playback.enemyIndex++; s.playback.view = 'enemy'; }),
    protectedButton('back', () => closeReplay(game)));
  document.body.append(controls); s.controls = controls;
}

const start = Game.prototype._startGame;
Game.prototype._startGame = function(...args) {
  const was = this.state;
  const result = start.apply(this, args);
  if (was === 'start' && this.state === 'playing') {
    clear(this);
    const s = session(this);
    s.recording = new ReplayRecording();
    s.recording.metadata = { difficulty: this.difficulty, stage: this.stageDefinition.id,
      route: this.routeDefinition.id, map: this.mapType, parts: this.getSortieParts?.()?.equipped || [] };
    this.replayRecording = s.recording;
    capture(this, s.recording, true);
  }
  return result;
};

const update = Game.prototype._update;
Game.prototype._update = function(dt) {
  const s = session(this);
  updating = s.recording;
  try {
    if (dt > 0 && s.recording) s.recording.time += dt;
    const result = update.call(this, dt);
    if (dt > 0 && s.recording) {
      capture(this, s.recording, this.state !== 'playing');
      if (!s.recording.available) { s.button?.remove(); s.button = null; }
    }
    return result;
  } finally { updating = null; }
};

const showResults = Game.prototype._showResults;
Game.prototype._showResults = function(...args) {
  const result = showResults.apply(this, args);
  const s = session(this);
  s.button?.remove();
  if (s.recording?.frames.length && typeof document !== 'undefined') {
    s.button = protectedButton('start', () => openReplay(this));
    s.button.dataset.replayStart = '';
    this.ui.gameOverScreen.append(s.button);
  }
  return result;
};

const animate = Game.prototype._animate;
Game.prototype._animate = function() {
  const s = session(this);
  if (this.state !== 'replay' || !s.playback) return animate.call(this);
  requestAnimationFrame(() => this._animate());
  const dt = Math.min(this.clock.getDelta(), .05);
  s.playback.camera.aspect = this.camera.aspect;
  s.playback.camera.updateProjectionMatrix();
  s.playback.update(dt);
  const begin = s.recording.frames[0].time, end = s.recording.frames.at(-1).time;
  s.label.textContent = t('patch.replay.status', {
    time: (s.playback.time - begin).toFixed(1),
    duration: (end - begin).toFixed(1),
    view: t(`patch.replay.${s.playback.view}`),
    position: s.playback.variant + 1,
    paused: s.playback.paused ? t('patch.replay.paused') : '',
  });
  this.renderer.render(s.playback.scene, s.playback.camera);
};

const restart = Game.prototype._restartGame;
Game.prototype._restartGame = function(...args) { clear(this); this.replayRecording = null; return restart.apply(this, args); };
const keyDown = Game.prototype._onKeyDown;
Game.prototype._onKeyDown = function(event) {
  if (this.state === 'replay') {
    if (event.code === 'Escape' && !event.repeat) { event.preventDefault(); closeReplay(this); }
    return;
  }
  return keyDown.call(this, event);
};

for (const name of ['_handleShoot', '_fireMissile', '_detonateMissile', '_recordObjectDestroyed']) {
  const original = Game.prototype[name];
  Game.prototype[name] = function(...args) {
    const result = original.apply(this, args);
    if (this.state === 'playing') sessions.get(this)?.recording?.event(name);
    return result;
  };
}
const projectile = EnemyManager.prototype._createProjectile;
EnemyManager.prototype._createProjectile = function(attack) {
  const result = projectile.call(this, attack);
  if (result) updating?.event('enemy-shot', { weapon: attack.weaponId, pattern: attack.patternId });
  return result;
};
const damage = Enemy.prototype.takeDamage;
Enemy.prototype.takeDamage = function(...args) {
  const alive = this.alive;
  const result = damage.apply(this, args);
  updating?.event(alive && !this.alive ? 'enemy-destroyed' : 'enemy-hit', { id: this.mesh.uuid });
  return result;
};
