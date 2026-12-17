import * as THREE from 'three';
import { Stage } from './Stage.js';
import { Game } from './Game.js';
import { localizeElement } from './patchText.js';

// Rollback: remove only the Patch4 import in main.js and reload/rebuild.
// A fixed light pool keeps the shader/light count independent of map size.
const stages = new WeakMap();
const games = new WeakSet();
const enabledScenes = new WeakMap(); // No saved preference: every launch starts OFF.
const LIGHT_COUNT = 3;
const UPDATE_INTERVAL = 150; // milliseconds; stationary cameras need no reselection
const OFF_ROAD_SPACING = 64;
const createProp = Stage.prototype._createStreetProp;
Stage.prototype._createStreetProp = function (x, z, type) {
  const count = this.destructibles.length;
  const result = createProp.call(this, x, z, type);
  if (!enabledScenes.get(this.scene)) return result;
  if (this.destructibles.length === count || !['streetlight', 'trafficLight'].includes(type)) return result;
  const prop = this.destructibles.at(-1);
  const bulbs = [];
  prop.group.traverse(part => {
    if (part.isMesh && part.material.emissive?.getHex()) bulbs.push(part);
  });
  const bulb = bulbs[0];
  if (bulb) {
    bulbs.forEach((part, index) => { part.material.emissiveIntensity = index === 0 ? 3 : 0.025; });
    prop.group.userData.patch4Bulb = bulb;
    prop.group.userData.patch4Color = type === 'streetlight' ? 0xffd89a : 0x40db85;
  }
  return result;
};

const populate = Stage.prototype._populateStreetProps;
Stage.prototype._populateStreetProps = function () {
  populate.call(this);
  if (this.mode === 'no-object-easy') return;
  if (!enabledScenes.get(this.scene)) return;
  // Cover the full surveyed map with sparse courtyard/plaza lamps, not just the route.
  const bounds = this._buildingBounds;
  if (!bounds.length) return;
  const minX = Math.min(...bounds.map(b => b.minX));
  const maxX = Math.max(...bounds.map(b => b.maxX));
  const minZ = Math.min(...bounds.map(b => b.minZ));
  const maxZ = Math.max(...bounds.map(b => b.maxZ));
  const route = Array.from({ length: 401 }, (_, i) => this.curve.getPointAt(i / 400));
  let added = 0;
  for (let x = minX + 12; x < maxX; x += OFF_ROAD_SPACING) {
    for (let z = minZ + 12; z < maxZ; z += OFF_ROAD_SPACING) {
      if (this.isInsideBuilding(x, z, 2)) continue;
      if (route.some(p => Math.hypot(p.x - x, p.z - z) < 14)) continue;
      if (this.destructibles.some(p => Math.hypot(p.group.position.x - x, p.group.position.z - z) < 12)) continue;
      this._createStreetProp(x, z, 'streetlight');
      this.destructibles.at(-1).group.userData.patch4OffRoad = true;
      added++;
    }
  }
  this.patch4OffRoadCount = added;
  // Lamps are stationary. Cache their final transforms after roadside rotations.
  this.patch4Sources = this.destructibles.filter(p => p.group.userData.patch4Bulb).map(prop => ({
    prop,
    position: prop.group.userData.patch4Bulb.getWorldPosition(new THREE.Vector3())
      .add(new THREE.Vector3(0, -0.12, 0)),
  }));
  const state = stages.get(this);
  if (state) state.dirty = true;
  if (this.destructiblePlacementStats) {
    this.destructiblePlacementStats.totalSpawned = this.destructibles.length;
    this.destructiblePlacementStats.streetlights = this.destructibles.filter(p => p.type === 'streetlight').length;
  }
  // Photographic city materials may carry daytime self-illumination.
  this._glbModel?.traverse(part => {
    for (const material of (Array.isArray(part.material) ? part.material : [part.material])) {
      if (material?.emissive) material.emissiveIntensity = 0;
    }
  });
};

function illuminate(game) {
  const { stage, scene, camera } = game;
  if (!enabledScenes.get(scene)) return;
  let state = stages.get(stage);
  if (!state) {
    const originalBackground = scene.background.clone();
    const originalFog = scene.fog?.color.clone();
    const originalLights = scene.children.filter(object => object.isAmbientLight
      || object.isHemisphereLight || object.isDirectionalLight)
      .map(light => ({ light, intensity: light.intensity }));
    scene.background.setHex(0x000001);
    if (scene.fog) scene.fog.color.setHex(0x000001);
    for (const object of scene.children) {
      if (object.isAmbientLight || object.isHemisphereLight) object.intensity = 0.006;
      if (object.isDirectionalLight) object.intensity = 0;
    }
    const group = new THREE.Group();
    group.name = 'patch4-local-lights';
    const lights = Array.from({ length: LIGHT_COUNT }, () => {
      const light = new THREE.PointLight(0xffd89a, 0, 26, 2);
      group.add(light);
      return light;
    });
    // One broad, shadow-free searchlight lights the player's view at low cost.
    const searchlight = new THREE.SpotLight(0xe5f1ff, 900, 160, Math.PI / 5, 0.55, 1);
    searchlight.name = 'patch4-heli-searchlight';
    searchlight.castShadow = false;
    const target = new THREE.Object3D();
    target.name = 'patch4-heli-searchlight-target';
    searchlight.target = target;
    group.add(searchlight, target);
    scene.add(group);
    state = { group, lights, searchlight, target, direction: new THREE.Vector3(),
      originalBackground, originalFog, originalLights,
      assigned: [], lastPosition: new THREE.Vector3(Infinity, Infinity, Infinity),
      lastUpdate: -Infinity, dirty: true, nearest: [], distances: [] };
    stages.set(stage, state);
  }
  // Run before the stationary-lamp throttle: aiming while hovering must track immediately.
  const helicopter = game.player.mesh;
  helicopter.updateWorldMatrix(true, false);
  state.searchlight.position.set(0, -0.9, 0.5);
  helicopter.localToWorld(state.searchlight.position);
  state.searchlight.position.y = Math.max(state.searchlight.position.y, stage.config.groundLevel + 0.5);
  camera.getWorldDirection(state.direction);
  state.target.position.copy(camera.position).addScaledVector(state.direction, 100);
  // Only the three assigned lamps are checked each frame, including while paused.
  for (let i = 0; i < state.assigned.length; i++) {
    if (state.assigned[i] && state.assigned[i].hp <= 0) {
      state.lights[i].intensity = 0;
      state.assigned[i] = null;
      state.dirty = true;
    }
  }
  const now = performance.now();
  if (!state.dirty && (now - state.lastUpdate < UPDATE_INTERVAL
    || camera.position.distanceToSquared(state.lastPosition) < 4 ** 2)) return;
  state.lastUpdate = now;
  state.lastPosition.copy(camera.position);
  state.dirty = false;
  const { nearest, distances } = state;
  nearest.length = LIGHT_COUNT;
  nearest.fill(null);
  distances.length = LIGHT_COUNT;
  distances.fill(110 ** 2);
  // Keep only the closest three; no full list allocation or full sort.
  for (const source of stage.patch4Sources || []) {
    if (source.prop.hp <= 0 || !source.prop.group.parent) continue;
    const distance = source.position.distanceToSquared(camera.position);
    for (let i = 0; i < LIGHT_COUNT; i++) {
      if (distance >= distances[i]) continue;
      for (let j = LIGHT_COUNT - 1; j > i; j--) {
        nearest[j] = nearest[j - 1];
        distances[j] = distances[j - 1];
      }
      nearest[i] = source;
      distances[i] = distance;
      break;
    }
  }
  state.lights.forEach((light, i) => {
    const source = nearest[i];
    const prop = source?.prop;
    state.assigned[i] = prop || null;
    light.intensity = prop ? (prop.type === 'streetlight' ? 520 : 70) : 0;
    if (!prop) return;
    light.position.copy(source.position);
    light.color.setHex(prop.group.userData.patch4Color);
    light.distance = prop.type === 'streetlight' ? 26 : 12;
  });
}

const animate = Game.prototype._animate;
Game.prototype._animate = function (...args) {
  if (!games.has(this)) {
    games.add(this);
    installModeSelector(this);
    const render = this.renderer.render.bind(this.renderer);
    this.renderer.render = (scene, camera) => {
      if (scene === this.scene) illuminate(this);
      return render(scene, camera);
    };
  }
  return animate.apply(this, args);
};

const dispose = Stage.prototype.dispose;
Stage.prototype.dispose = function (...args) {
  const state = stages.get(this);
  if (state) {
    this.scene.background.copy(state.originalBackground);
    if (this.scene.fog && state.originalFog) this.scene.fog.color.copy(state.originalFog);
    state.originalLights.forEach(({ light, intensity }) => { light.intensity = intensity; });
    state.group.removeFromParent();
    state.lights.forEach(light => light.dispose());
    state.searchlight.dispose();
    stages.delete(this);
  }
  this.patch4Sources = null;
  return dispose.apply(this, args);
};

function installModeSelector(game) {
  const field = document.createElement('label');
  field.className = 'selection-field';
  field.htmlFor = 'patch4-lighting-mode';
  const caption = document.createElement('span');
  caption.dataset.i18n = 'patch.lighting.label';
  localizeElement(caption);
  const select = document.createElement('select');
  select.id = 'patch4-lighting-mode';
  for (const value of ['off', 'on']) {
    const option = document.createElement('option');
    option.value = value;
    option.dataset.i18n = `patch.lighting.${value}`;
    localizeElement(option);
    select.appendChild(option);
  }
  select.value = 'off';
  select.disabled = true;
  game.stage.ready.then(() => { if (game.state === 'start') select.disabled = false; }, () => {});
  field.append(caption, select);
  game.ui.startScreen.querySelector('#stage-route-options').appendChild(field);
  select.addEventListener('change', () => {
    if (game.state !== 'start') return;
    enabledScenes.set(game.scene, select.value === 'on');
    // Rebuild through the existing route loader: OFF contains no extra lamps or
    // modified city materials, and ON never duplicates destructible objects.
    game._selectStageRoute(game.stageDefinition.id, game.routeDefinition.id, true);
  });
  game.patch4ModeSelect = select;
}

const waitForStage = Game.prototype._waitForStage;
Game.prototype._waitForStage = function (stage) {
  if (this.patch4ModeSelect) this.patch4ModeSelect.disabled = true;
  const result = waitForStage.call(this, stage);
  stage.ready.then(() => {
    if (this.stage === stage && this.patch4ModeSelect) this.patch4ModeSelect.disabled = false;
  }, () => {});
  return result;
};

const restart = Game.prototype._restartGame;
Game.prototype._restartGame = function (...args) {
  // Returning to the start screen resets every difficulty to the default OFF.
  enabledScenes.set(this.scene, false);
  if (this.patch4ModeSelect) this.patch4ModeSelect.value = 'off';
  const result = restart.apply(this, args);
  this._waitForStage(this.stage);
  return result;
};
