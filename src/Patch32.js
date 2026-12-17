// Patch32: replace the two regular infantry variants with the supplied HECU
// GLBs. Patch34 selects the normal Walk/Shoot states; this module owns the
// mixer and the Shoot/Death hooks. Removing this module's import restores the
// primitive infantry.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { Enemy } from './Enemy.js';
import { EnemyManager } from './EnemyManager.js';

export const INFANTRY_ROSTER = Object.freeze({
  mobile: Object.freeze({
    modelId: 'hecu_hgrunt_mask_ld_half-life',
    file: 'hecu_hgrunt_mask_ld_half-life_animated.glb',
    color: 0x9fbe9b,
  }),
  steady: Object.freeze({
    modelId: 'hecu_half-life',
    file: 'hecu_half-life_animated.glb',
    color: 0xc3a675,
  }),
});

// Browser size comparison against lowpoly_ka-52.glb showed that the GLB
// root scale is not preserved as an effective scene scale by GLTFLoader here:
// the loaded infantry measured about 80.7 m tall. 0.0355 brings the two
// variants to about 2.86 m, matching the original ground infantry.
export const INFANTRY_MODEL_SCALE = 0.0355;

const REQUIRED_CLIPS = ['Shoot', 'Death'];
const MODEL_URL = entry => `./new_scale/${entry.file}`;
const modelCache = new Map();
const modelLoading = new Map();
const loader = new GLTFLoader();

function loadModel(variant) {
  const entry = INFANTRY_ROSTER[variant];
  if (!entry) return Promise.reject(new Error(`Unknown infantry variant: ${variant}`));
  if (modelCache.has(variant)) return Promise.resolve(modelCache.get(variant));
  if (!modelLoading.has(variant)) {
    modelLoading.set(variant, loader.loadAsync(MODEL_URL(entry)).catch(() =>
      // Vite/dev serves the repository root; the production build copies the
      // same files to dist/new_scale. Support both locations so development
      // play cannot silently fall back to the old primitive infantry.
      loader.loadAsync(`./3d_edit/new_scale/${entry.file}`)
    ).then(gltf => {
      const clips = new Map(gltf.animations.map(clip => [clip.name, clip]));
      const missing = REQUIRED_CLIPS.filter(name => !clips.has(name));
      if (missing.length) throw new Error(`${entry.file} is missing animation clips: ${missing.join(', ')}`);
      const model = { scene: gltf.scene, clips };
      modelCache.set(variant, model);
      return model;
    }));
  }
  return modelLoading.get(variant);
}

export async function preloadInfantryModels() {
  await Promise.all(Object.keys(INFANTRY_ROSTER).map(variant =>
    loadModel(variant).catch(error => {
      console.warn(`[Patch32] GLB model failed: ${variant}`, error);
      return null;
    })
  ));
}

function cloneMaterialsAndGeometry(root, color) {
  const tint = new THREE.Color(color);
  root.traverse(part => {
    if (!part.isMesh) return;
    // SkeletonUtils intentionally shares geometry. Each enemy owns its copy so
    // Enemy.dispose() can release it without invalidating the cached template.
    part.geometry = part.geometry?.clone();
    const sourceMaterials = Array.isArray(part.material) ? part.material : [part.material];
    const materials = sourceMaterials.map(material => {
      const copy = material?.clone?.() || material;
      if (copy?.color) copy.color.multiply(tint);
      return copy;
    });
    part.material = Array.isArray(part.material) ? materials : materials[0];
  });
}

function disposeObjectResources(root) {
  const geometries = new Set();
  const materials = new Set();
  root.traverse(part => {
    if (!part.isMesh) return;
    if (part.geometry) geometries.add(part.geometry);
    for (const material of Array.isArray(part.material) ? part.material : [part.material]) {
      if (material) materials.add(material);
    }
  });
  geometries.forEach(geometry => geometry.dispose());
  materials.forEach(material => material.dispose());
}

function playAction(enemy, name, loop = THREE.LoopRepeat) {
  const state = enemy.patchInfantryAnimation;
  if (!state || state.name === name && state.action?.isRunning()) return;
  for (const action of state.actions.values()) action.stop();
  const action = state.actions.get(name);
  if (!action) return;
  action.reset();
  action.setLoop(loop, loop === THREE.LoopOnce ? 1 : Infinity);
  action.clampWhenFinished = loop === THREE.LoopOnce;
  action.play();
  state.name = name;
  state.action = action;
}

function installModel(enemy, variant, model) {
  if (!enemy.alive || !enemy.mesh?.parent) return false;
  const old = enemy.mesh;
  const replacement = cloneSkeleton(model.scene);
  // Apply the measured runtime scale explicitly. The source GLBs remain
  // untouched; this is the reversible patch's single point of scale control.
  replacement.scale.setScalar(INFANTRY_MODEL_SCALE);
  replacement.updateMatrixWorld(true);
  cloneMaterialsAndGeometry(replacement, INFANTRY_ROSTER[variant].color);
  replacement.userData = {
    ...old.userData,
    infantryModelId: INFANTRY_ROSTER[variant].modelId,
    infantryVariant: variant,
  };

  // Lift the measured model so its feet meet the same ground baseline as the
  // primitive infantry.
  const scaledBounds = new THREE.Box3().setFromObject(replacement);
  replacement.position.copy(old.position);
  replacement.position.y -= scaledBounds.min.y;
  replacement.rotation.copy(old.rotation);

  const mixer = new THREE.AnimationMixer(replacement);
  const actions = new Map([...model.clips.entries()].map(([name, clip]) =>
    [name, mixer.clipAction(clip)]));
  enemy.patchInfantryAnimation = { mixer, actions, name: null, action: null, shootTimer: 0 };
  enemy.patchInfantryVariant = variant;
  enemy.patchInfantryModelId = INFANTRY_ROSTER[variant].modelId;
  enemy.patchAnimatedDeath = true;
  enemy.originalMaterials = [];
  replacement.traverse(child => {
    if (!child.isMesh) return;
    const materials = Array.isArray(child.material) ? child.material : [child.material];
    enemy.originalMaterials.push({
      mesh: child,
      color: materials.map(material => material.color?.getHex()),
      emissive: materials.map(material => material.emissive?.getHex()),
    });
  });
  enemy.scene.remove(old);
  disposeObjectResources(old);
  enemy.scene.add(replacement);
  enemy.mesh = replacement;
  enemy.boundingSphere = new THREE.Box3().setFromObject(replacement)
    .getBoundingSphere(new THREE.Sphere());
  return true;
}

function assign(enemy) {
  if (enemy.type !== 'ground' || enemy.patchInfantryModelId || enemy.patchInfantryModelPending) return;
  const variant = enemy.variant === 'steady' ? 'steady' : 'mobile';
  enemy.patchInfantryModelPending = true;
  loadModel(variant).then(model => {
    enemy.patchInfantryModelPending = false;
    if (!enemy.alive || !enemy.mesh?.parent) return;
    installModel(enemy, variant, model);
  }).catch(error => {
    enemy.patchInfantryModelPending = false;
    console.warn(`[Patch32] Infantry fallback retained: ${variant}`, error);
  });
}

// Patch8 is already installed when this module is imported. Its new hook sees
// patchAnimatedDeath and leaves this GLB intact; this wrapper then starts the
// embedded Death clip after the normal HP/callback bookkeeping completes.
const originalTakeDamage = Enemy.prototype.takeDamage;
Enemy.prototype.takeDamage = function (...args) {
  const wasAlive = this.alive;
  const score = originalTakeDamage.apply(this, args);
  if (!wasAlive || this.alive || !this.patchInfantryAnimation) return score;
  const state = this.patchInfantryAnimation;
  playAction(this, 'Death', THREE.LoopOnce);
  state.mixer.update(0);
  this.deathState = 'patch32-glb-death';
  this.deathTimer = state.actions.get('Death')?.getClip()?.duration || 1.45;
  this.isPassive = true;
  this.attackWarning = false;
  this.pendingInfantryHit = false;
  return score;
};

const originalUpdate = Enemy.prototype.update;
Enemy.prototype.update = function (dt, ...args) {
  const state = this.patchInfantryAnimation;
  if (!this.alive && state && this.deathState === 'patch32-glb-death') {
    const elapsed = Math.max(0, dt);
    state.mixer.update(elapsed);
    this.deathTimer -= elapsed;
    if (this.deathTimer <= 0) this.markedForRemoval = true;
    return null;
  }
  const attack = originalUpdate.call(this, dt, ...args);
  if (!this.alive || !state) return attack;
  state.mixer.update(Math.max(0, dt));
  if (attack) {
    state.shootTimer = state.actions.get('Shoot')?.getClip()?.duration || .78;
    playAction(this, 'Shoot', THREE.LoopOnce);
  } else if (state.name === 'Shoot') {
    state.shootTimer -= Math.max(0, dt);
    if (state.shootTimer <= 0) {
      state.action?.stop();
      state.action = null;
      state.name = null;
    }
  }
  return attack;
};

const originalDispose = Enemy.prototype.dispose;
Enemy.prototype.dispose = function (...args) {
  this.patchInfantryAnimation?.mixer.stopAllAction();
  this.patchInfantryAnimation = null;
  return originalDispose.apply(this, args);
};

const originalSpawnEncounter = EnemyManager.prototype._spawnEncounter;
if (originalSpawnEncounter) {
  EnemyManager.prototype._spawnEncounter = function (...args) {
    const before = new Set(this.enemies);
    const result = originalSpawnEncounter.apply(this, args);
    for (const enemy of this.enemies) if (!before.has(enemy)) assign(enemy);
    return result;
  };
}

const originalManagerUpdate = EnemyManager.prototype.update;
EnemyManager.prototype.update = function (...args) {
  const result = originalManagerUpdate.apply(this, args);
  for (const enemy of this.enemies) assign(enemy);
  return result;
};

if (typeof window !== 'undefined') window.INFANTRY_ROSTER = INFANTRY_ROSTER;
