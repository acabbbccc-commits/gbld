// Patch41: replace regular tanks with the animated Naxeex F80 Guard.
//
// This patch is intentionally independent from Patch38 so the two tank model
// experiments can be enabled/disabled without changing one another. Only the
// regular type === 'tank' is replaced; boss tanks and Patch19 ship/platform
// models retain their existing implementations.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { Enemy } from './Enemy.js';
import { EnemyManager } from './EnemyManager.js';

export const TANK_ROSTER = Object.freeze([
  { modelId: 'naxeex_f80guard_model_animated', file: 'naxeex_f80guard_model_animated.glb', attackPattern: { shotCounts: [1, 2], shotInterval: 0.12 } },
  { modelId: 'low_cost_mt-111_ironclad_animated', file: 'low_cost_mt-111_ironclad_animated.glb', attackPattern: { shotCounts: [3], shotInterval: 0.08 } },
]);
export const NAXEEX_TANK_MODEL = TANK_ROSTER[0];

// The source model is larger than the primitive tank. This keeps its hull at
// roughly the established regular-tank footprint while preserving proportions.
export const NAXEEX_TANK_MODEL_SCALE = 0.33;

const modelLoader = new GLTFLoader();
const modelPromises = new Map();
const cachedModels = new Map();

function loadModel(profile) {
  if (cachedModels.has(profile.modelId)) return Promise.resolve(cachedModels.get(profile.modelId));
  if (!modelPromises.has(profile.modelId)) {
    modelPromises.set(profile.modelId, modelLoader.loadAsync(`./new_scale/${profile.file}`).catch(() =>
      modelLoader.loadAsync(`./3d_edit/${profile.file}`)
    ).then(gltf => {
      if (!gltf.animations.length) {
        throw new Error(`${profile.file} contains no animation clips`);
      }
      const model = { scene: gltf.scene, clips: gltf.animations };
      cachedModels.set(profile.modelId, model);
      return model;
    }));
  }
  return modelPromises.get(profile.modelId);
}

export async function preloadNaxeexTankModel() {
  await Promise.all(TANK_ROSTER.map(profile => loadModel(profile).catch(error => {
    console.warn(`[Patch41] ${profile.file} failed to load; retaining tank fallback`, error);
    return null;
  })));
}

function cloneMaterials(root) {
  const materials = new Set();
  root.traverse(part => {
    if (!part.isMesh) return;
    const source = Array.isArray(part.material) ? part.material : [part.material];
    const cloned = source.map(material => {
      const copy = material?.clone?.() || material;
      if (copy) materials.add(copy);
      return copy;
    });
    part.material = Array.isArray(part.material) ? cloned : cloned[0];
  });
  return materials;
}

function disposePrimitive(root) {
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

function captureMaterials(enemy, root) {
  enemy.originalMaterials = [];
  root.traverse(part => {
    if (!part.isMesh) return;
    const materials = Array.isArray(part.material) ? part.material : [part.material];
    enemy.originalMaterials.push({
      mesh: part,
      color: materials.map(material => material.color?.getHex()),
      emissive: materials.map(material => material.emissive?.getHex()),
    });
  });
}

function installModel(enemy, profile, model) {
  if (!enemy.alive || !enemy.mesh?.parent) return false;
  const old = enemy.mesh;
  const replacement = cloneSkeleton(model.scene);
  const scale = profile.modelId === NAXEEX_TANK_MODEL.modelId ? NAXEEX_TANK_MODEL_SCALE : 1.78;
  replacement.scale.setScalar(scale);
  replacement.updateMatrixWorld(true);

  const bounds = new THREE.Box3().setFromObject(replacement);
  replacement.position.copy(old.position);
  replacement.position.y -= bounds.min.y;
  replacement.rotation.copy(old.rotation);
  replacement.userData = {
    ...old.userData,
    tankModelId: profile.modelId,
  };

  const materials = cloneMaterials(replacement);
  const mixer = new THREE.AnimationMixer(replacement);
  const actions = new Map(model.clips.map(clip => {
    const action = mixer.clipAction(clip);
    action.setLoop(THREE.LoopRepeat, Infinity);
    action.play();
    return [clip.name, action];
  }));

  enemy.patchNaxeexTankModel = {
    modelId: profile.modelId,
    mixer,
    actions,
    materials,
  };
  // Keep Patch8 from replacing the animated model with its baked wreck.
  enemy.patchAnimatedDeath = true;
  enemy.attackPattern = profile.attackPattern;
  enemy.tankModelProfile = profile;
  captureMaterials(enemy, replacement);

  enemy.scene.remove(old);
  disposePrimitive(old);
  enemy.scene.add(replacement);
  enemy.mesh = replacement;
  enemy.mesh.updateMatrixWorld(true);
  return true;
}

function isReplaceableTank(enemy) {
  return enemy?.type === 'tank' &&
    !enemy.patchNaxeexTankModel && !enemy.patchNaxeexTankModelPending &&
    !enemy.patch19Ship && !enemy.patch19Platform;
}

function assign(enemy) {
  if (!isReplaceableTank(enemy)) return;
  enemy.patchNaxeexTankModelPending = true;

  const profile = TANK_ROSTER[Math.floor(Math.random() * TANK_ROSTER.length)];
  enemy.patchNaxeexTankModelPending = profile.modelId;
  if (cachedModels.has(profile.modelId)) {
    enemy.patchNaxeexTankModelPending = false;
    installModel(enemy, profile, cachedModels.get(profile.modelId));
    return;
  }

  loadModel(profile).then(model => {
    enemy.patchNaxeexTankModelPending = false;
    if (!enemy.alive || !enemy.mesh?.parent || enemy.patch19Ship || enemy.patch19Platform) return;
    installModel(enemy, profile, model);
  }).catch(error => {
    enemy.patchNaxeexTankModelPending = false;
    console.warn('[Patch41] Tank fallback retained', error);
  });
}

const takeDamage = Enemy.prototype.takeDamage;
Enemy.prototype.takeDamage = function (...args) {
  const wasAlive = this.alive;
  const score = takeDamage.apply(this, args);
  if (wasAlive && !this.alive && this.patchNaxeexTankModel) {
    this.patchNaxeexTankModel.mixer.stopAllAction();
  }
  return score;
};

const updateEnemy = Enemy.prototype.update;
Enemy.prototype.update = function (dt, ...args) {
  const result = updateEnemy.call(this, dt, ...args);
  if (this.alive && this.patchNaxeexTankModel) {
    this.patchNaxeexTankModel.mixer.update(Math.max(0, dt));
  }
  return result;
};

const disposeEnemy = Enemy.prototype.dispose;
Enemy.prototype.dispose = function (...args) {
  if (!this.patchNaxeexTankModel) return disposeEnemy.apply(this, args);
  this.patchNaxeexTankModel.mixer.stopAllAction();
  this.patchNaxeexTankModel.materials.forEach(material => material.dispose());
  this.patchNaxeexTankModel = null;
  this.patchNaxeexTankModelPending = false;
  this.originalMaterials = [];
  this.scene.remove(this.mesh);
};

const spawnEncounter = EnemyManager.prototype._spawnEncounter;
EnemyManager.prototype._spawnEncounter = function (...args) {
  const before = new Set(this.enemies);
  const result = spawnEncounter.apply(this, args);
  for (const enemy of this.enemies) if (!before.has(enemy)) assign(enemy);
  return result;
};

const managerUpdate = EnemyManager.prototype.update;
EnemyManager.prototype.update = function (...args) {
  const result = managerUpdate.apply(this, args);
  for (const enemy of this.enemies) assign(enemy);
  return result;
};

if (typeof window !== 'undefined') {
  window.PATCH41_NAXEEX_TANK_MODEL = NAXEEX_TANK_MODEL.modelId;
  window.PATCH41_NAXEEX_TANK_MODEL_SCALE = NAXEEX_TANK_MODEL_SCALE;
}
