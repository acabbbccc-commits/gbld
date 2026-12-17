// Patch38: replace regular low-poly tanks with the animated MT-111 Ironclad.
//
// The model is intentionally limited to type === 'tank'. Boss tanks and the
// Daiba ship/platform models keep their existing implementations. The GLB
// does not contain a death clip, so Patch8 is opted out of for these enemies:
// the Ironclad remains visible through the normal short `burst` death window
// and is then removed without switching to another 3D model.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { Enemy } from './Enemy.js';
import { EnemyManager } from './EnemyManager.js';

export const TANK_MODEL = Object.freeze({
  modelId: 'mt-111_ironclad_animated',
  file: 'mt-111_ironclad_animated.glb',
});

// The source GLB is approximately 2.51 m long. This keeps the regular tank
// close to the previous 4.4 m low-poly hull while retaining the model's
// original proportions.
export const TANK_MODEL_SCALE = 1.78;

const MODEL_URL = `./new_scale/${TANK_MODEL.file}`;
const DEV_MODEL_URL = `./3d_edit/${TANK_MODEL.file}`;
const modelLoader = new GLTFLoader();
let modelPromise = null;
let cachedModel = null;

function loadModel() {
  if (cachedModel) return Promise.resolve(cachedModel);
  if (!modelPromise) {
    modelPromise = modelLoader.loadAsync(MODEL_URL).catch(() =>
      // Vite serves the repository root during development; build.mjs copies
      // the same source file to dist/new_scale for packaged builds.
      modelLoader.loadAsync(DEV_MODEL_URL)
    ).then(gltf => {
      if (!gltf.animations.length) {
        throw new Error(`${TANK_MODEL.file} contains no animation clips`);
      }
      cachedModel = { scene: gltf.scene, clips: gltf.animations };
      return cachedModel;
    });
  }
  return modelPromise;
}

export async function preloadTankModel() {
  await loadModel().catch(error => {
    // Retaining the primitive fallback is safer than preventing the game from
    // starting when a development server has not exposed the asset yet.
    console.warn('[Patch38] MT-111 Ironclad failed to load; retaining tank fallback', error);
    return null;
  });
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

function installModel(enemy, model) {
  if (!enemy.alive || !enemy.mesh?.parent) return false;
  const old = enemy.mesh;
  const replacement = cloneSkeleton(model.scene);
  replacement.scale.setScalar(TANK_MODEL_SCALE);
  replacement.updateMatrixWorld(true);

  const bounds = new THREE.Box3().setFromObject(replacement);
  replacement.position.copy(old.position);
  replacement.position.y -= bounds.min.y;
  replacement.rotation.copy(old.rotation);
  replacement.userData = {
    ...old.userData,
    tankModelId: TANK_MODEL.modelId,
  };

  // Geometry remains shared with the cached template to avoid duplicating the
  // 19 MB GLB for every patrol. Materials are per-enemy because Enemy's hit
  // flash changes emissive values.
  const materials = cloneMaterials(replacement);
  const mixer = new THREE.AnimationMixer(replacement);
  const actions = new Map(model.clips.map(clip => {
    const action = mixer.clipAction(clip);
    action.setLoop(THREE.LoopRepeat, Infinity);
    action.play();
    return [clip.name, action];
  }));

  enemy.patchTankModel = {
    modelId: TANK_MODEL.modelId,
    mixer,
    actions,
    materials,
  };
  // Patch8 sees this flag and deliberately does not install its baked wreck.
  enemy.patchAnimatedDeath = true;
  captureMaterials(enemy, replacement);

  enemy.scene.remove(old);
  disposePrimitive(old);
  enemy.scene.add(replacement);
  enemy.mesh = replacement;

  // Keep the original tank hit radius so the visual replacement does not
  // change the established weapon feel or marker range.
  enemy.mesh.updateMatrixWorld(true);
  return true;
}

function isReplaceableTank(enemy) {
  return enemy?.type === 'tank' &&
    !enemy.patchTankModel && !enemy.patchTankModelPending &&
    !enemy.patch19Ship && !enemy.patch19Platform;
}

function assign(enemy) {
  if (!isReplaceableTank(enemy)) return;
  enemy.patchTankModelPending = true;

  // main.js preloads the model before Game is constructed. Use the decoded
  // template synchronously in that normal path; waiting on an already
  // resolved Promise still yields to a later microtask and exposes the
  // primitive tank for one rendered frame.
  if (cachedModel) {
    enemy.patchTankModelPending = false;
    installModel(enemy, cachedModel);
    return;
  }

  loadModel().then(model => {
    enemy.patchTankModelPending = false;
    if (!enemy.alive || !enemy.mesh?.parent ||
        enemy.patch19Ship || enemy.patch19Platform) return;
    installModel(enemy, model);
  }).catch(error => {
    enemy.patchTankModelPending = false;
    console.warn('[Patch38] Tank fallback retained', error);
  });
}

// Patch8 is loaded before Patch38. Marking the tank before damage returns lets
// Patch8 leave the Ironclad in place while the base Enemy logic still records
// HP, score and destruction callbacks normally.
const takeDamage = Enemy.prototype.takeDamage;
Enemy.prototype.takeDamage = function (...args) {
  const wasAlive = this.alive;
  const score = takeDamage.apply(this, args);
  if (wasAlive && !this.alive && this.patchTankModel) {
    this.patchTankModel.mixer.stopAllAction();
  }
  return score;
};

const updateEnemy = Enemy.prototype.update;
Enemy.prototype.update = function (dt, ...args) {
  const result = updateEnemy.call(this, dt, ...args);
  if (this.alive && this.patchTankModel) {
    this.patchTankModel.mixer.update(Math.max(0, dt));
  }
  return result;
};

const disposeEnemy = Enemy.prototype.dispose;
Enemy.prototype.dispose = function (...args) {
  if (!this.patchTankModel) return disposeEnemy.apply(this, args);

  this.patchTankModel.mixer.stopAllAction();
  this.patchTankModel.materials.forEach(material => material.dispose());
  this.patchTankModel = null;
  this.patchTankModelPending = false;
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
  window.PATCH38_TANK_MODEL = TANK_MODEL.modelId;
  window.PATCH38_TANK_MODEL_SCALE = TANK_MODEL_SCALE;
}
