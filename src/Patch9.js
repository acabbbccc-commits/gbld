import * as THREE from 'three';
import { Stage } from './Stage.js';
import { GLB_COLLAPSE_TEXTURE_SOURCES } from './glbCollapseTextureAssets.js';

// Rollback: remove only the Patch9 import from main.js and rebuild/reload.
// Optional enhancement of Patch7. No Patch7 import here: disabling that patch
// makes this one a no-op as well. Baking runs offline, never on a hit or death.
const cached = new Map();

async function loadAssets(stageId) {
  const assetsUrl = GLB_COLLAPSE_TEXTURE_SOURCES[stageId].assetsUrl;
  const response = await fetch(assetsUrl + 'faces.json');
  if (!response.ok) throw new Error(`Face manifest HTTP ${response.status}`);
  const data = await response.json();
  if (data.version !== 1 || data.atlasSize !== 4096 || !data.manifest) throw new Error('Invalid face manifest');
  if (data.stageId && data.stageId !== stageId) throw new Error('Face manifest belongs to another stage');
  const texture = await new THREE.TextureLoader().loadAsync(assetsUrl + 'atlas.jpg');
  if (texture.image.width !== data.atlasSize || texture.image.height !== data.atlasSize) {
    texture.dispose(); throw new Error('Atlas dimensions do not match manifest');
  }
  texture.flipY = false; texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  // The source is already reduced per face. Avoid mipmap levels that
  // mix adjacent faces, and bound this extra atlas to 64MiB of base RGBA texels.
  texture.generateMipmaps = false;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return { data, texture };
}

function acquire(stageId) {
  if (!cached.has(stageId)) {
    const entry = { stageId, users: 0, assets: null, promise: null };
    entry.promise = loadAssets(stageId).then(assets => {
      entry.assets = assets;
      if (!entry.users) assets.texture.dispose();
      return assets;
    });
    cached.set(stageId, entry);
  }
  const entry = cached.get(stageId);
  entry.users++;
  return entry;
}

function release(stage) {
  const entry = stage.patch9Lease;
  if (!entry) return;
  stage.patch9Lease = null;
  if (--entry.users === 0) {
    entry.assets?.texture.dispose();
    if (cached.get(entry.stageId) === entry) cached.delete(entry.stageId);
  }
}

function install(state, assets) {
  const byShape = new WeakMap();
  for (const [id, shape] of state.shapes) {
    const source = assets.data.manifest[id];
    const keys = ['x', 'z', 'ux', 'uz', 'width', 'depth', 'height'];
    if (!source?.shape || keys.some(key => !Number.isFinite(source.shape[key]) || Math.abs(source.shape[key] - shape[key]) > .03)
      || source.rectangles?.length !== 5 || source.rectangles.some(rect => rect.length !== 4
        || rect.some(value => !Number.isFinite(value)))) throw new Error(`Face data mismatch for ${id}`);
    byShape.set(shape, source.rectangles);
  }
  const rects = new THREE.InstancedBufferAttribute(new Float32Array(state.capacity * 5 * 4), 4);
  rects.setUsage(THREE.DynamicDrawUsage);
  state.geometry.setAttribute('patch9UvRect', rects);
  // The .8 source color factor is already baked into the atlas: use white here.
  state.material.color.setHex(0xffffff);
  state.material.map = assets.texture;
  state.material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute vec4 patch9UvRect;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>',
      '#include <uv_vertex>\n#ifdef USE_MAP\n vMapUv = patch9UvRect.xy + uv * patch9UvRect.zw;\n#endif');
  };
  state.material.customProgramCacheKey = () => 'Patch9PhotographicCollapse-v1';
  state.material.needsUpdate = true;
  const writeBuilding = state.writeBuilding;
  state.writeBuilding = function (index) {
    writeBuilding.call(this, index);
    const faces = byShape.get(this.slots[index].shape);
    for (let panel = 0; panel < 5; panel++) rects.array.set(faces[panel], (index * 5 + panel) * 4);
  };
  const commit = state.commit;
  state.commit = function () {
    commit.call(this);
    if (!this.activeCount) return;
    rects.clearUpdateRanges(); rects.addUpdateRange(0, this.mesh.count * 4); rects.needsUpdate = true;
  };
  state.patch9 = { texture: assets.texture, rectangles: rects, byShape,
    sourceSha256: assets.data.sourceSha256, tileSize: assets.data.tileSize,
    atlasBytes: assets.data.atlasSize ** 2 * 4 };
}

const buildGlb = Stage.prototype._buildGlbStage;
Stage.prototype._buildGlbStage = function (...args) {
  const stageId = this.config.stageId || 'shibuya';
  if (!Object.hasOwn(GLB_COLLAPSE_TEXTURE_SOURCES, stageId)) return buildGlb.apply(this, args);
  // Delay map-ready/first shader compilation until the optional photos decode.
  // Texture failure must leave the original gray Patch7 working and playable.
  this.ready = this.ready.then(async loaded => {
    const state = this.patch7Collapse;
    if (!loaded || !this.scene || !state) return loaded;
    this.patch9Lease = acquire(stageId);
    try {
      const assets = await this.patch9Lease.promise;
      if (this.scene && this.patch7Collapse === state) install(state, assets);
    } catch (error) {
      release(this);
      if (this.scene) console.warn('[Patch9] Using gray collapse panels:', error.message);
    }
    return loaded;
  });
  return buildGlb.apply(this, args);
};

const dispose = Stage.prototype.dispose;
Stage.prototype.dispose = function (...args) {
  release(this);
  return dispose.apply(this, args);
};
