import * as THREE from 'three';
import { Stage } from './Stage.js';
import { Game } from './Game.js';
import { Help } from './Help.js';
import { localizeElement } from './patchText.js';

// Rollback: remove only the Patch16 import in main.js, then reload/rebuild.
// Load after Patch7/Patch9/Patch15. No direct imports of other patches.
// All four layouts (positions, matrices, atlas UVs and motion) are prepared
// before stage.ready resolves. During play, only copy pooled instance data on
// destruction/compaction; the vertex shader handles flight and rotation.
const SETTINGS_KEY = 'aerial-assault-patch16-collapse-settings';
const DIFFICULTIES = ['tutorial', 'easy', 'hard', 'hell'];
const ENABLED = 'buildingCollapseSubdivision';
const MODES = [
  { id: 'buildingCollapseFace4', pieces: 4, columns: 2, rows: 2 },
  { id: 'buildingCollapseFace6', pieces: 6, columns: 3, rows: 2 },
  { id: 'buildingCollapseFace8', pieces: 8, columns: 4, rows: 2 },
  { id: 'buildingCollapseFaceWhole', pieces: 1, columns: 1, rows: 1 },
];
const SETTING_IDS = new Set([ENABLED, ...MODES.map(({ id }) => id)]);
const FACES = 5;
const MAX_PIECES = 8;
const LEGACY_DURATION = 2.5;
const loadedHelp = new WeakSet();
const gamesByScene = new WeakMap();
const gamesByHelp = new WeakMap();

function loadSettings(help) {
  if (loadedHelp.has(help)) return;
  let saved;
  try { saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'); } catch { /* Use defaults. */ }
  for (const difficulty of DIFFICULTIES) {
    const settings = help.settingsByDifficulty[difficulty] ??= {};
    settings[ENABLED] = typeof saved?.[difficulty]?.enabled === 'boolean' ? saved[difficulty].enabled : true;
    const pieces = MODES.some(mode => mode.pieces === saved?.[difficulty]?.pieces) ? saved[difficulty].pieces : 8;
    for (const mode of MODES) settings[mode.id] = mode.pieces === pieces;
  }
  loadedHelp.add(help);
}

function selectedPieces(help, difficulty) {
  loadSettings(help);
  const settings = help.settingsByDifficulty[difficulty];
  if (!settings?.[ENABLED]) return 1;
  return MODES.find(mode => settings[mode.id])?.pieces ?? 8;
}

function refreshInputs(help) {
  const settings = help.settingsByDifficulty[help.settingsDifficulty];
  for (const mode of MODES) {
    const input = help.settingsInputs.get(mode.id);
    if (input) {
      input.checked = settings[mode.id];
      input.disabled = !settings[ENABLED];
    }
  }
}

const setSettingsDifficulty = Help.prototype.setSettingsDifficulty;
Help.prototype.setSettingsDifficulty = function (...args) {
  loadSettings(this);
  const result = setSettingsDifficulty.apply(this, args);
  refreshInputs(this);
  return result;
};

const createSettingsPanel = Help.prototype._createSettingsPanel;
Help.prototype._createSettingsPanel = function (...args) {
  loadSettings(this);
  const result = createSettingsPanel.apply(this, args);
  const options = this.settingsPanel.querySelector('.help-settings__options');
  const addInput = (id, type) => {
    const option = document.createElement('label');
    option.className = 'help-settings__option';
    const input = document.createElement('input');
    input.type = type;
    input.dataset.helpSetting = id;
    if (type === 'radio') input.name = 'patch16-collapse-face-pieces';
    input.addEventListener('change', () => {
      const settings = this.settingsByDifficulty[this.settingsDifficulty];
      if (type === 'radio') {
        if (!input.checked) return;
        for (const mode of MODES) settings[mode.id] = mode.id === id;
      } else settings[id] = input.checked;
      refreshInputs(this);
      this._saveSettings();
    });
    const label = document.createElement('span');
    label.dataset.i18n = `patch.collapse.${id}`;
    localizeElement(label);
    option.append(input, label);
    options.appendChild(option);
    this.settingsInputs.set(id, input);
  };
  addInput(ENABLED, 'checkbox');
  for (const mode of MODES) addInput(mode.id, 'radio');
  this.setSettingsDifficulty(this.settingsDifficulty);
  return result;
};

const saveSettings = Help.prototype._saveSettings;
Help.prototype._saveSettings = function (...args) {
  const result = saveSettings.apply(this, args);
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(Object.fromEntries(DIFFICULTIES.map(difficulty => {
      const settings = this.settingsByDifficulty[difficulty];
      const pieces = MODES.find(mode => settings[mode.id])?.pieces ?? 8;
      return [difficulty, { enabled: settings[ENABLED], pieces }];
    }))));
  } catch { /* Keep settings usable without storage. */ }
  const game = gamesByHelp.get(this);
  game?.stage.patch7Collapse?.patch16?.syncMode();
  return result;
};

const isEnabled = Help.prototype.isEnabled;
Help.prototype.isEnabled = function (difficulty, setting) {
  if (SETTING_IDS.has(setting)) loadSettings(this);
  return isEnabled.call(this, difficulty, setting);
};

// Shared normalized grids are also created once, never inside the game loop.
const grids = new Map(MODES.map(mode => [mode.pieces, Array.from({ length: mode.pieces }, (_, i) => ({
  u: (i % mode.columns) / mode.columns,
  v: Math.floor(i / mode.columns) / mode.rows,
  du: 1 / mode.columns,
  dv: 1 / mode.rows,
}))]));

function prepareLayouts(state) {
  const byShape = new WeakMap();
  const matrix = new THREE.Matrix4();
  const basis = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion();
  const horizontal = new THREE.Vector3();
  const vertical = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const origin = new THREE.Vector3();
  const center = new THREE.Vector3();
  const scale = new THREE.Vector3();
  for (const shape of state.shapes.values()) {
    const { x, z, ux, uz, vx, vz, width, depth, height, base } = shape;
    // Same face ordering and axes as Patch7 / the offline Patch9 atlas baker.
    const faces = [
      [x, base + height, z, ux, uz, 0, vx, vz, width, depth],
      [x - vx * depth / 2, base + height / 2, z - vz * depth / 2, ux, uz, 1, 0, 0, width, height],
      [x - ux * width / 2, base + height / 2, z - uz * width / 2, vx, vz, 1, 0, 0, depth, height],
      [x + vx * depth / 2, base + height / 2, z + vz * depth / 2, ux, uz, 1, 0, 0, width, height],
      [x + ux * width / 2, base + height / 2, z + uz * width / 2, vx, vz, 1, 0, 0, depth, height],
    ];
    const sourceRects = state.patch9?.byShape.get(shape);
    const layouts = new Map();
    for (const mode of MODES) {
      const count = FACES * mode.pieces;
      const layout = { count, matrices: new Float32Array(count * 16), rectangles: new Float32Array(count * 4),
        motion: new Float32Array(count * 4), spin: new Float32Array(count * 2) };
      for (let face = 0; face < FACES; face++) {
        const [px, py, pz, hx, hz, vy, vX, vZ, w, h] = faces[face];
        horizontal.set(hx, 0, hz);
        vertical.set(vX, vy, vZ);
        normal.crossVectors(horizontal, vertical);
        basis.makeBasis(horizontal, vertical, normal);
        quaternion.setFromRotationMatrix(basis);
        origin.set(px, py, pz);
        const rect = sourceRects?.[face] ?? [0, 0, 1, 1];
        for (let part = 0; part < mode.pieces; part++) {
          const cell = grids.get(mode.pieces)[part];
          const i = face * mode.pieces + part;
          center.copy(origin).addScaledVector(horizontal, (cell.u + cell.du / 2 - .5) * w)
            .addScaledVector(vertical, (cell.v + cell.dv / 2 - .5) * h);
          scale.set(w * cell.du, h * cell.dv, 1);
          matrix.compose(center, quaternion, scale).toArray(layout.matrices, i * 16);
          layout.rectangles.set([rect[0] + cell.u * rect[2], rect[1] + cell.v * rect[3],
            rect[2] * cell.du, rect[3] * cell.dv], i * 4);
          layout.motion[i * 4] = (Math.random() - .5) * 10;
          layout.motion[i * 4 + 1] = 3 + Math.random() * 8;
          layout.motion[i * 4 + 2] = (Math.random() - .5) * 10;
          layout.spin[i * 2] = mode.pieces === 1 ? 3 : 2 + Math.random() * 2;
          layout.spin[i * 2 + 1] = mode.pieces === 1 ? 2 : 1 + Math.random() * 2;
        }
      }
      layouts.set(mode.pieces, layout);
    }
    byShape.set(shape, layouts);
  }
  return byShape;
}

function install(stage) {
  const state = stage.patch7Collapse;
  if (!state || state.patch16) return;
  const byShape = prepareLayouts(state);
  const count = state.capacity * FACES * MAX_PIECES;
  const geometry = new THREE.PlaneGeometry(1, 1);
  const attribute = size => new THREE.InstancedBufferAttribute(new Float32Array(count * size), size)
    .setUsage(THREE.DynamicDrawUsage);
  const rectangles = attribute(4), motion = attribute(4), spin = attribute(2);
  geometry.setAttribute('patch9UvRect', rectangles);
  geometry.setAttribute('patch16Motion', motion);
  geometry.setAttribute('patch16Spin', spin);
  const mesh = new THREE.InstancedMesh(geometry, state.material, count);
  mesh.name = 'Patch16BuildingCollapse';
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0;
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.castShadow = mesh.receiveShadow = false;
  state.mesh.removeFromParent();
  state.mesh.dispose();
  state.geometry.dispose();
  state.geometry = geometry;
  state.mesh = mesh;
  if (state.patch9) state.patch9.rectangles = rectangles;
  stage.scene.add(mesh);
  const clock = { value: 0 };
  state.material.onBeforeCompile = shader => {
    shader.uniforms.patch16Time = clock;
    shader.vertexShader = `attribute vec4 patch9UvRect;
attribute vec4 patch16Motion;
attribute vec2 patch16Spin;
uniform float patch16Time;
` + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>',
      '#include <uv_vertex>\n#ifdef USE_MAP\n vMapUv = patch9UvRect.xy + uv * patch9UvRect.zw;\n#endif');
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `
float patch16Age = max(0.0, patch16Time - patch16Motion.w) * ${(LEGACY_DURATION / state.duration).toFixed(8)};
vec3 patch16Point = mat3(instanceMatrix) * transformed;
float patch16X = patch16Spin.x * patch16Age;
float patch16Z = patch16Spin.y * patch16Age;
float cx = cos(patch16X), sx = sin(patch16X), cz = cos(patch16Z), sz = sin(patch16Z);
patch16Point.yz = mat2(cx, sx, -sx, cx) * patch16Point.yz;
patch16Point.xy = mat2(cz, sz, -sz, cz) * patch16Point.xy;
patch16Point += instanceMatrix[3].xyz + patch16Motion.xyz * patch16Age;
patch16Point.y -= 9.0 * patch16Age * patch16Age;
vec4 mvPosition = modelViewMatrix * vec4(patch16Point, 1.0);
gl_Position = projectionMatrix * mvPosition;
`);
  };
  state.material.customProgramCacheKey = () => 'Patch16PrecomputedCollapse-v1';
  state.material.needsUpdate = true;
  const patch = state.patch16 = { byShape, pieces: 8, clock, rectangles, motion, spin,
    dirtyFrom: state.capacity, dirtyTo: 0, syncMode: null };
  patch.syncMode = () => {
    const game = gamesByScene.get(stage.scene);
    const pieces = game?.help ? selectedPieces(game.help, game.difficulty) : 8;
    if (pieces === patch.pieces) return;
    // Existing fragments have a different stride: clear just the short effect.
    // Every selectable layout is already prepared, including during pause.
    state.clear();
    patch.pieces = pieces;
  };

  state.writeBuilding = function (index) {
    const slot = this.slots[index], layout = slot.layout;
    const offset = index * layout.count;
    mesh.instanceMatrix.array.set(layout.matrices, offset * 16);
    rectangles.array.set(layout.rectangles, offset * 4);
    motion.array.set(layout.motion, offset * 4);
    spin.array.set(layout.spin, offset * 2);
    for (let i = 0; i < layout.count; i++) motion.array[(offset + i) * 4 + 3] = slot.startTime;
    patch.dirtyFrom = Math.min(patch.dirtyFrom, index);
    patch.dirtyTo = Math.max(patch.dirtyTo, index + 1);
  };
  state.commit = function () {
    mesh.count = this.activeCount * FACES * patch.pieces;
    mesh.visible = this.activeCount > 0;
    if (patch.dirtyTo > patch.dirtyFrom && this.activeCount) {
      const start = patch.dirtyFrom * FACES * patch.pieces;
      const length = (Math.min(patch.dirtyTo, this.activeCount) - patch.dirtyFrom) * FACES * patch.pieces;
      if (length > 0) for (const buffer of [mesh.instanceMatrix, rectangles, motion, spin]) {
        // Merge pending writes so several damage calls before a draw cannot
        // discard one another's ranges. No unchanged buffers upload per frame.
        const prior = buffer.updateRanges[0];
        const first = Math.min(prior?.start ?? Infinity, start * buffer.itemSize);
        const last = Math.max(prior ? prior.start + prior.count : 0, (start + length) * buffer.itemSize);
        buffer.clearUpdateRanges();
        buffer.addUpdateRange(first, last - first);
        buffer.needsUpdate = true;
      }
    }
    patch.dirtyFrom = this.capacity;
    patch.dirtyTo = 0;
  };
  state.emit = function (results) {
    patch.syncMode();
    for (const result of results) {
      if (!result.destroyed) continue;
      const shape = this.shapes.get(result.buildingId);
      this.shapes.delete(result.buildingId);
      if (!shape) continue;
      let index = this.activeCount;
      if (index < this.capacity) this.activeCount++;
      else {
        index = 0;
        for (let i = 1; i < this.capacity; i++) if (this.slots[i].order < this.slots[index].order) index = i;
      }
      const slot = this.slots[index];
      slot.shape = shape;
      slot.layout = byShape.get(shape).get(patch.pieces);
      slot.elapsed = 0;
      slot.startTime = clock.value;
      slot.order = ++this.sequence;
      this.writeBuilding(index);
    }
    this.commit();
  };
  state.update = function (dt) {
    if (!this.activeCount) return;
    clock.value += dt;
    for (let i = 0; i < this.activeCount; i++) {
      const slot = this.slots[i];
      slot.elapsed += dt;
      if (slot.elapsed < this.duration) continue;
      const lastIndex = --this.activeCount;
      const last = this.slots[lastIndex];
      if (i !== lastIndex) {
        slot.shape = last.shape;
        slot.layout = last.layout;
        slot.elapsed = last.elapsed;
        slot.startTime = last.startTime;
        slot.order = last.order;
        this.writeBuilding(i);
      }
      last.shape = last.layout = null;
      i--;
    }
    this.commit();
  };
  state.clear = function () {
    this.activeCount = 0;
    for (const slot of this.slots) slot.shape = slot.layout = null;
    clock.value = 0;
    patch.dirtyFrom = this.capacity;
    patch.dirtyTo = 0;
    this.commit();
  };
  patch.syncMode();
}

const buildGlb = Stage.prototype._buildGlbStage;
Stage.prototype._buildGlbStage = function (...args) {
  const result = buildGlb.apply(this, args);
  // Patch9's atlas installation is part of the prior readiness promise.
  this.ready = this.ready.then(loaded => {
    if (loaded && this.scene) install(this);
    return loaded;
  });
  return result;
};

const waitForStage = Game.prototype._waitForStage;
Game.prototype._waitForStage = function (...args) {
  gamesByScene.set(this.scene, this);
  gamesByHelp.set(this.help, this);
  return waitForStage.apply(this, args);
};
