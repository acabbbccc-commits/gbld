// Patch30: GLB helicopter roster. Combat behavior stays on the existing heli
// and bossA types; modelId is deliberately separate so weapons/HP/weights can
// be made per-airframe later without changing encounter counts.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Enemy } from './Enemy.js';
import { EnemyManager } from './EnemyManager.js';

export const HELICOPTER_ROSTER = Object.freeze({
  bossA: { modelId: 'boeing_ah-64d_apache_combat_helicopter', role: 'boss', weight: 1, hpProfile: 'bossA', attackProfile: 'bossA' },
  heli: [
    { modelId: 'ah-1w_supercobra_attack_helicopter', role: 'grunt', weight: 1, hpProfile: 'heli', attackProfile: 'heli' },
    { modelId: 'eurocopter_tiger_attack_helicopter', role: 'grunt', weight: 1, hpProfile: 'heli', attackProfile: 'heli' },
    { modelId: 'kamov_ka-60_kasatka', role: 'grunt', weight: 1, hpProfile: 'heli', attackProfile: 'heli' },
    { modelId: 'sh-60b_seahawk_helicopter', role: 'grunt', weight: 1, hpProfile: 'heli', attackProfile: 'heli' },
    { modelId: 'lowpoly_ka-52', role: 'grunt', weight: 1, hpProfile: 'heli', attackProfile: 'heli' },
  ],
});

const MODEL_URLS = new Map([
  ['boeing_ah-64d_apache_combat_helicopter', './new_scale/boeing_ah-64d_apache_combat_helicopter.glb'],
  ...HELICOPTER_ROSTER.heli.map(x => [x.modelId, `./new_scale/${x.modelId}.glb`]),
]);
const cache = new Map();
const loading = new Map();
const loader = new GLTFLoader();
let heliRosterIndex = 0;
// Cycle through the roster instead of relying on a per-spawn random value.
// This guarantees that a wave containing several helicopters cannot appear to
// be locked to one model. The current roster weights are all 1.
const nextHeli = () => {
  const list = HELICOPTER_ROSTER.heli;
  const model = list[heliRosterIndex % list.length];
  heliRosterIndex += 1;
  return model;
};
async function loadModel(modelId) {
  if (cache.has(modelId)) return cache.get(modelId);
  if (!loading.has(modelId)) loading.set(modelId, loader.loadAsync(MODEL_URLS.get(modelId)).catch(() =>
    // Vite/dev serves the repository root; the production build copies these
    // files to dist root. Keep both paths valid so manual play uses the GLBs.
    loader.loadAsync(`./3d_edit/new_scale/${modelId}.glb`)
  ).then(g => {
    cache.set(modelId, g.scene); return g.scene;
  }));
  return loading.get(modelId);
}
// Decode the roster before gameplay so the fallback primitive never appears
// for a frame while the new helicopter GLB is loading.
export async function preloadHelicopterModels() {
  await Promise.all([...MODEL_URLS.keys()].map(modelId => loadModel(modelId)));
}
function installModel(enemy, modelId) {
  const replace = source => {
    if (!enemy.alive || !enemy.mesh?.parent) return;
    const old = enemy.mesh;
    const replacement = source.clone(true);
    // clone(true) shares materials with the cached GLB scene. Enemy disposal
    // releases its materials, so later helicopters would lose their texture
    // and render white. Give every spawned helicopter its own material set.
    replacement.traverse(part => {
      if (!part.isMesh || !part.material) return;
      part.material = Array.isArray(part.material)
        ? part.material.map(material => material.clone())
        : part.material.clone();
    });
    replacement.userData = { ...old.userData, helicopterModelId: modelId };
    const box = new THREE.Box3().setFromObject(replacement);
    const size = box.getSize(new THREE.Vector3());
    const target = enemy.type === 'bossA' ? enemy.size : enemy.size;
    const diameter = Math.max(size.x, size.y, size.z) || 1;
    // Regular GLB helis were visibly undersized; Boss A keeps its current size.
    replacement.scale.multiplyScalar((target / diameter) * (enemy.type === 'heli' ? 2 : 1));
    replacement.position.copy(old.position); replacement.rotation.copy(old.rotation);
    // The constructor captured the fallback primitive's materials. Refresh
    // that snapshot so a hit flash cannot leave the GLB emissive-white.
    enemy.originalMaterials = [];
    replacement.traverse(part => {
      if (!part.isMesh) return;
      const materials = Array.isArray(part.material) ? part.material : [part.material];
      enemy.originalMaterials.push({
        mesh: part,
        color: materials.map(material => material.color?.getHex()),
        emissive: materials.map(material => material.emissive?.getHex()),
      });
    });
    enemy.hitFlashTimer = 0;
    enemy.scene.remove(old); enemy.scene.add(replacement); enemy.mesh = replacement;
    enemy.modelId = modelId;
  };
  if (cache.has(modelId)) replace(cache.get(modelId));
  else loadModel(modelId).then(replace).catch(error => console.warn(`[Patch30] GLB model failed: ${modelId}`, error));
}
function assign(enemy, modelId) {
  // _spawnEnemy and _spawnEncounter can both observe the same new enemy.
  // Assign only once, otherwise the second hook can overwrite the selection.
  if (enemy.modelId) return;
  enemy.modelId = modelId;
  enemy.modelProfile = modelId;
  installModel(enemy, modelId);
}

const enemyCtor = Enemy;
const originalManagerSpawn = EnemyManager.prototype._spawnEncounter;
if (originalManagerSpawn) {
  EnemyManager.prototype._spawnEncounter = function (encounter, ...args) {
    const before = new Set(this.enemies);
    const result = originalManagerSpawn.call(this, encounter, ...args);
    for (const enemy of this.enemies) if (!before.has(enemy) && enemy.type === 'heli') assign(enemy, nextHeli().modelId);
    for (const enemy of this.enemies) if (!before.has(enemy) && enemy.type === 'bossA') assign(enemy, HELICOPTER_ROSTER.bossA.modelId);
    return result;
  };
}
// Patch29 creates chase helis directly, so cover every Enemy construction too.
const managerPush = EnemyManager.prototype._spawnEnemy;
if (managerPush) EnemyManager.prototype._spawnEnemy = function (...args) { const e = managerPush.apply(this, args); if (e?.type === 'heli') assign(e, nextHeli().modelId); return e; };
const originalEnemyCtor = Enemy.prototype.constructor;
// Existing direct constructors remain compatible; callers can opt into the
// roster explicitly with enemy.setHelicopterModel(modelId).
Enemy.prototype.setHelicopterModel = function (modelId) { if (MODEL_URLS.has(modelId)) assign(this, modelId); return this; };
const originalDispose = Enemy.prototype.dispose;
Enemy.prototype.dispose = function (...args) { return originalDispose.apply(this, args); };
const originalManagerUpdate = EnemyManager.prototype.update;
EnemyManager.prototype.update = function (...args) {
  const result = originalManagerUpdate.apply(this, args);
  for (const enemy of this.enemies) {
    if (enemy.type === 'heli' && !enemy.modelId) assign(enemy, nextHeli().modelId);
    else if (enemy.type === 'bossA' && !enemy.modelId) assign(enemy, HELICOPTER_ROSTER.bossA.modelId);
  }
  return result;
};
window.HELICOPTER_ROSTER = HELICOPTER_ROSTER;
