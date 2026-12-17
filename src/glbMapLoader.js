import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export function disposeGlbMap(root) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  root.traverse(object => {
    if (object.geometry) geometries.add(object.geometry);
    for (const material of (Array.isArray(object.material) ? object.material : [object.material])) {
      if (!material) continue;
      materials.add(material);
      for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
    }
  });
  textures.forEach(texture => texture.dispose());
  materials.forEach(material => material.dispose());
  geometries.forEach(geometry => geometry.dispose());
}

function namespaceFeatures(root, offset) {
  const remapped = new Map();
  let next = offset;
  root.traverse(mesh => {
    if (!mesh.isMesh) return;
    const geometry = mesh.geometry;
    const key = ['_feature_id_0', '_FEATURE_ID_0', 'feature_id_0'].find(name => geometry?.getAttribute(name));
    if (!key) return;
    const ids = geometry.getAttribute(key);
    let uniqueIds = remapped.get(ids);
    if (!uniqueIds) {
      uniqueIds = new THREE.Float32BufferAttribute(new Float32Array(ids.count), 1);
      for (let index = 0; index < ids.count; index++) {
        const id = Math.round(ids.getX(index));
        const value = Number.isFinite(id) && id >= 0 ? id + offset : -1;
        uniqueIds.setX(index, value);
        if (value >= 0) next = Math.max(next, value + 1);
      }
      remapped.set(ids, uniqueIds);
      // Some primitives share the same geometry, so recognize the replacement too.
      remapped.set(uniqueIds, uniqueIds);
    }
    geometry.setAttribute(key, uniqueIds);
  });
  return next;
}

export async function loadGlbMap(urls, yOffset = 0, loader = new GLTFLoader()) {
  const results = await Promise.allSettled(urls.map(url => loader.loadAsync(url)));
  const failedIndex = results.findIndex(result => result.status === 'rejected');
  if (failedIndex >= 0) {
    for (const result of results) if (result.status === 'fulfilled') disposeGlbMap(result.value.scene);
    throw new Error(`${urls[failedIndex]} could not be loaded: ${results[failedIndex].reason?.message || results[failedIndex].reason}`);
  }
  const roots = results.map(result => result.value.scene);
  const model = roots.length === 1 ? roots[0] : new THREE.Group();
  if (roots.length > 1) {
    let nextFeatureId = 0;
    roots.forEach((root, index) => {
      nextFeatureId = namespaceFeatures(root, nextFeatureId);
      root.name = urls[index].split('/').at(-1);
      model.add(root);
    });
  }
  model.position.y = yOffset;
  model.updateMatrixWorld(true);
  return model;
}
