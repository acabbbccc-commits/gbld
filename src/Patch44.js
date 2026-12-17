// Boss B MT-111 variant: use the same Ironclad asset as the regular roster,
// but scale it as a dedicated giant boss and keep Boss B's existing firing path.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { Enemy } from './Enemy.js';
import { EnemyManager } from './EnemyManager.js';

const FILE = 'low_cost_mt-111_ironclad_animated.glb';
const URLS = [`./new_scale/${FILE}`, `./3d_edit/${FILE}`];
const SCALE = 4.8;
const loader = new GLTFLoader();
let modelPromise;
let model;

function loadModel() {
  if (model) return Promise.resolve(model);
  if (!modelPromise) modelPromise = loader.loadAsync(URLS[0]).catch(() => loader.loadAsync(URLS[1])).then(gltf => {
    model = { scene: gltf.scene, clips: gltf.animations };
    return model;
  });
  return modelPromise;
}

export async function preloadBossBModel() {
  await loadModel().catch(error => console.warn('[Patch44] Boss B MT-111 failed to load', error));
}

function install(enemy) {
  if (!model || !enemy.alive || !enemy.mesh?.parent || enemy.type !== 'bossB') return;
  const old = enemy.mesh;
  const replacement = cloneSkeleton(model.scene);
  replacement.scale.setScalar(SCALE);
  replacement.position.copy(old.position);
  replacement.rotation.copy(old.rotation);
  replacement.updateMatrixWorld(true);
  replacement.userData = { ...old.userData, bossBModelId: 'low_cost_mt-111_ironclad_animated' };
  replacement.traverse(part => {
    if (part.isMesh && part.material) part.material = Array.isArray(part.material)
      ? part.material.map(material => material.clone()) : part.material.clone();
  });
  const muzzleL = new THREE.Object3D();
  const muzzleR = new THREE.Object3D();
  muzzleL.position.set(-1.1, 2.1, 3.4);
  muzzleR.position.set(1.1, 2.1, 3.4);
  replacement.add(muzzleL, muzzleR);
  replacement.userData.muzzles = [muzzleL, muzzleR];
  const mixer = new THREE.AnimationMixer(replacement);
  const actions = new Map(model.clips.map(clip => {
    const action = mixer.clipAction(clip); action.play(); return [clip.name, action];
  }));
  enemy.patchBossBMT111 = { mixer, actions, materials: [] };
  replacement.traverse(part => { if (part.isMesh) enemy.patchBossBMT111.materials.push(...(Array.isArray(part.material) ? part.material : [part.material])); });
  enemy.scene.remove(old); enemy.scene.add(replacement); enemy.mesh = replacement;
  enemy.mesh.updateMatrixWorld(true);
}

const originalSpawn = EnemyManager.prototype._spawnEncounter;
EnemyManager.prototype._spawnEncounter = function (...args) {
  const before = new Set(this.enemies);
  const result = originalSpawn.apply(this, args);
  for (const enemy of this.enemies) if (!before.has(enemy) && enemy.type === 'bossB') install(enemy);
  return result;
};

const originalUpdate = EnemyManager.prototype.update;
EnemyManager.prototype.update = function (...args) {
  const result = originalUpdate.apply(this, args);
  for (const enemy of this.enemies) {
    if (enemy.type === 'bossB' && !enemy.patchBossBMT111 && model) install(enemy);
    if (enemy.patchBossBMT111?.mixer && enemy.alive) enemy.patchBossBMT111.mixer.update(Math.max(0, args[0] || 0));
  }
  return result;
};

window.PATCH44_BOSS_B_MODEL = 'low_cost_mt-111_ironclad_animated';
