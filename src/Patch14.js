import * as THREE from 'three';
import { Enemy } from './Enemy.js';
import { Game } from './Game.js';
import { onLanguageChange, t } from './patchText.js';

// Rollback: remove only the Patch14 import in main.js, then reload/rebuild.
// Load after the other patches so their damage, death and animation hooks stay active.
const BOSS_TYPES = new Set(['boss', 'bossA', 'bossB', 'bossC', 'bossE', 'bossF']);
const overlays = new WeakMap();
BOSS_TYPES.add('bossD');
const enemyBars = new WeakMap();
const bounds = new THREE.Box3();
const projected = new THREE.Vector3();

function removeBar(bar) {
  bar.element.remove();
  bar.overlay.bars.delete(bar.enemy);
  enemyBars.delete(bar.enemy);
}

// Let the existing damage pipeline handle HP, stagger, score and wrecks. Restore
// the current emissive tint synchronously, before a frame can show the hit flash.
// Snapshot the actual materials: Boss C replaces its model after construction.
const takeDamage = Enemy.prototype.takeDamage;
Enemy.prototype.takeDamage = function (...args) {
  if (!BOSS_TYPES.has(this.type) || !this.alive) return takeDamage.apply(this, args);
  const emissiveColors = new Map();
  this.mesh.traverse(part => {
    if (!part.isMesh) return;
    const materials = Array.isArray(part.material) ? part.material : [part.material];
    for (const material of materials) {
      if (material.emissive && !emissiveColors.has(material)) {
        emissiveColors.set(material, material.emissive.getHex());
      }
    }
  });
  try {
    return takeDamage.apply(this, args);
  } finally {
    for (const [material, color] of emissiveColors) material.emissive.setHex(color);
    this.hitFlashTimer = 0;
    const bar = enemyBars.get(this);
    if (bar) {
      if (this.alive) updateHealth(bar);
      else removeBar(bar);
    }
  }
};

function createOverlay(game) {
  const root = document.createElement('div');
  root.dataset.patch14BossHp = '';
  root.style.cssText = 'position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:10';
  document.body.appendChild(root);
  const overlay = { root, bars: new Map() };
  overlay.stopLocalizing = onLanguageChange(() => {
    for (const bar of overlay.bars.values()) updateLabel(bar);
  });
  overlays.set(game, overlay);
  return overlay;
}

function createBar(overlay, enemy) {
  const element = document.createElement('div');
  element.dataset.patch14BossType = enemy.type;
  element.style.cssText = 'position:absolute;width:156px;transform:translate(-50%,-100%);color:#f1f8ff;font:600 11px/14px monospace;text-shadow:0 1px 3px #000;pointer-events:none';
  const header = document.createElement('div');
  header.style.cssText = 'display:flex;justify-content:space-between;gap:8px;margin-bottom:3px';
  const label = document.createElement('span');
  const health = document.createElement('span');
  header.append(label, health);
  const track = document.createElement('div');
  track.setAttribute('role', 'progressbar');
  track.setAttribute('aria-valuemin', '0');
  track.style.cssText = 'height:10px;padding:1px;border:1px solid #d6e5ed;border-radius:3px;background:rgba(5,12,20,.85);box-shadow:0 1px 5px #000';
  const fill = document.createElement('div');
  fill.style.cssText = 'height:100%;transform-origin:left;border-radius:1px;background:#4ee08b';
  track.appendChild(fill);
  element.append(header, track);
  overlay.root.appendChild(element);

  // Measure once per model, then follow its world transform without traversing
  // every animated part on each frame. DOM bars never enter the hit-test mesh.
  bounds.setFromObject(enemy.mesh);
  const anchor = bounds.getCenter(new THREE.Vector3());
  anchor.y = bounds.max.y;
  enemy.mesh.worldToLocal(anchor);
  const bar = { overlay, enemy, mesh: enemy.mesh, anchor, element, label, health, track, fill };
  overlay.bars.set(enemy, bar);
  enemyBars.set(enemy, bar);
  updateLabel(bar);
  updateHealth(bar);
  return bar;
}

function updateLabel(bar) {
  const letter = bar.enemy.type === 'boss' ? 'A' : bar.enemy.type.slice(-1).toUpperCase();
  const boss = t('patch.bossHealth.name', { letter });
  bar.label.textContent = boss;
  bar.track.setAttribute('aria-label', t('patch.bossHealth.aria', { boss }));
}

function updateHealth(bar) {
  const maximum = Math.max(1, bar.enemy.maxHp);
  const hp = THREE.MathUtils.clamp(bar.enemy.hp, 0, maximum);
  const ratio = hp / maximum;
  bar.fill.style.transform = `scaleX(${ratio})`;
  bar.fill.style.background = ratio > 0.5 ? '#4ee08b' : ratio > 0.25 ? '#ffc857' : '#ff6161';
  bar.health.textContent = `${Math.ceil(hp)} / ${Math.ceil(maximum)}`;
  bar.track.setAttribute('aria-valuemax', String(maximum));
  bar.track.setAttribute('aria-valuenow', String(hp));
}

function updateBars(game) {
  let overlay = overlays.get(game);
  const bosses = ['playing', 'paused'].includes(game.state)
    ? game.enemyManager.enemies.filter(enemy => BOSS_TYPES.has(enemy.type)
      && enemy.alive && !enemy.markedForRemoval && enemy.mesh.parent)
    : [];
  if (!bosses.length) {
    if (overlay) {
      for (const bar of overlay.bars.values()) removeBar(bar);
      overlay.stopLocalizing();
      overlay.root.remove();
      overlays.delete(game);
    }
    return;
  }
  overlay ??= createOverlay(game);
  for (const bar of overlay.bars.values()) {
    if (!bosses.includes(bar.enemy) || bar.mesh !== bar.enemy.mesh) removeBar(bar);
  }
  const rect = game.renderer.domElement.getBoundingClientRect();
  for (const enemy of bosses) {
    const bar = overlay.bars.get(enemy) || createBar(overlay, enemy);
    updateHealth(bar);
    projected.copy(bar.anchor);
    enemy.mesh.localToWorld(projected);
    projected.y += 0.8;
    projected.project(game.camera);
    const visible = enemy.mesh.visible && rect.width > 0 && rect.height > 0
      && projected.z >= -1 && projected.z <= 1
      && Math.abs(projected.x) <= 1 && Math.abs(projected.y) <= 1;
    bar.element.style.display = visible ? '' : 'none';
    if (!visible) continue;
    bar.element.style.left = `${rect.left + (projected.x + 1) * rect.width / 2}px`;
    bar.element.style.top = `${rect.top + (1 - projected.y) * rect.height / 2 - 8}px`;
  }
}

const disposeEnemy = Enemy.prototype.dispose;
Enemy.prototype.dispose = function (...args) {
  const bar = enemyBars.get(this);
  if (bar) removeBar(bar);
  return disposeEnemy.apply(this, args);
};

// Run after the game's render so positions use the final camera and boss poses,
// including Patch2/13's per-instance boss movement and pause/resizing behavior.
const animateGame = Game.prototype._animate;
Game.prototype._animate = function (...args) {
  const result = animateGame.apply(this, args);
  updateBars(this);
  return result;
};
