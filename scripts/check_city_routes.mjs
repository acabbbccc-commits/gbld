import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_STAGE_FILES, GPU_STAGE_FILES, loadStageData, parseRouteDataJson, createStageConfig } from '../src/stageData.js';
import { DAIBA_STAGE_SOURCE, parseDaibaRouteDataJson } from '../daiba/stageData.js';
import { UI } from '../src/UI.js';
import { Stage } from '../src/Stage.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as THREE from 'three';

const makeData = (stageId, x) => ({ stageId, routes: [{
  name: stageId + ' route', pathPoints: [[x, 4, 20], [x + 30, 4, 50]],
  useDefaultEngagements: false, engagementStops: [],
  bossRoute: { pathPoints: [[x + 30, 4, 50], [x + 60, 4, 80]] },
}] });
const shibuyaData = makeData('shibuya', 100);
const shinjukuData = makeData('shinjuku', -100);
const originalFetch = globalThis.fetch;
const originalWarn = console.warn;
let files = new Map();
const requested = [];
globalThis.fetch = async (url, options) => {
  requested.push(url);
  assert.equal(options.cache, 'no-store');
  const data = files.get(url);
  return { ok: Boolean(data), status: data ? 200 : 404, statusText: data ? 'OK' : 'Not Found',
    json: async () => structuredClone(data) };
};
console.warn = () => {};
try {
  assert.deepEqual(DEFAULT_STAGE_FILES, ['./route_shibuya.json', './route_shinjuku.json']);
  files = new Map([['./route_shibuya.json', shibuyaData], ['./route_shinjuku.json', shinjukuData]]);
  const stages = await loadStageData();
  assert.deepEqual(stages.map(stage => stage.id), ['shibuya', 'shinjuku']);
  assert.deepEqual(requested, [
    ...DEFAULT_STAGE_FILES, DAIBA_STAGE_SOURCE.routeUrl,
    ...GPU_STAGE_FILES, DAIBA_STAGE_SOURCE.gpuRouteUrl, './route-files.json',
  ]);
  for (const stage of stages) {
    assert.equal(stage.routes[0].id, `${stage.id}-route-1`);
    const config = createStageConfig(stage, stage.routes[0]);
    assert.equal(config.glbUrl, `./${stage.id}.glb`);
    assert.equal(config.pathPoints[0][0], stage.id === 'shibuya' ? 100 : -100);
    assert.deepEqual(config.bossRoute, files.get(stage.routeUrl).routes[0].bossRoute);
    assert.equal(config.mapType, 'glb');
  }
  assert.equal(createStageConfig(stages[0], stages[0].routes[0], 'glb').mapType, 'glb');
  assert.equal(parseRouteDataJson(shinjukuData, 'shibuya'), null, 'Reject routes tagged for the other city');
  files.delete('./route_shibuya.json');
  assert.deepEqual((await loadStageData()).map(stage => stage.id), ['shinjuku']);
  files.set('./route.json', { routes: shibuyaData.routes });
  assert.deepEqual((await loadStageData()).map(stage => stage.id), ['shibuya', 'shinjuku']);
  files.set('./route_shinjuku.json', { routes: [{ pathPoints: [[0, 0, 0]] }] });
  assert.deepEqual((await loadStageData()).map(stage => stage.id), ['shibuya']);
  files.clear();
  await assert.rejects(loadStageData(), /index5.html/);
  const daibaData = makeData('daiba', 400);
  files.set(DAIBA_STAGE_SOURCE.routeUrl, daibaData);
  const daibaStages = await loadStageData();
  assert.deepEqual(daibaStages.map(stage => stage.id), ['daiba']);
  const daibaConfig = createStageConfig(daibaStages[0], daibaStages[0].routes[0]);
  assert.deepEqual(daibaConfig.glbUrls, ['./daiba/assets/daiba_building.glb', './daiba/assets/daiba_bridge.glb']);
  assert.equal(daibaConfig.mapType, 'glb');
  assert.equal(daibaConfig.alignBuildingBases, false);
  for (const stageId of ['shibuya', 'shinjuku', 'daiba']) {
    const filename = stageId === 'daiba' ? 'daiba_route.json' : `route_${stageId}.json`;
    const sourceDir = stageId === 'daiba' ? 'daiba/routes/generated/gpu' : 'artifacts/routes-gpu';
    const sourcePath = `${sourceDir}/${filename}`;
    const data = JSON.parse(await readFile(sourcePath, 'utf8'));
    files.set(`./${sourcePath}`, data);
    files.set(stageId === 'daiba' ? DAIBA_STAGE_SOURCE.routeUrl : `./${filename}`, data); // Exercise duplicate IDs across normal/GPU files.
  }
  const combined = await loadStageData();
  for (const stage of combined) {
    const normal = stage.id === 'daiba'
      ? parseDaibaRouteDataJson(files.get(stage.routeUrl))
      : parseRouteDataJson(files.get(stage.routeUrl));
    assert.equal(stage.routes.length, normal.routes.length * 2);
    assert.equal(new Set(stage.routes.map(route => route.id)).size, stage.routes.length);
    const gpu = stage.routes.slice(normal.routes.length);
    assert(gpu.every(route => route.generationSource === 'gpu' && route.name.includes('GPU generation')));
    assert.deepEqual(createStageConfig(stage, gpu[0]).pathPoints, normal.routes[0].pathPoints);
    const originalDocument = globalThis.document;
    try {
      globalThis.document = { createElement: () => ({}) };
      const ui = Object.create(UI.prototype);
      ui.routeSelect = { replaceChildren(...options) { this.options = options; } };
      ui._setRouteOptions(stage, gpu[0].id);
      assert.equal(ui.routeSelect.value, gpu[0].id);
      assert(ui.routeSelect.options.slice(0, gpu.length).every(option => option.textContent.includes('GPU generation')));
    } finally {
      if (originalDocument === undefined) delete globalThis.document;
      else globalThis.document = originalDocument;
    }
  }
  const timestampFiles = ['./route_shibuya20261014145758.json', './artifacts/routes-gpu/route_shibuya20261014145759.json'];
  files.set('./route-files.json', timestampFiles);
  for (const file of timestampFiles) files.set(file, shibuyaData);
  const expanded = (await loadStageData()).find(stage => stage.id === 'shibuya');
  const extraRoutes = expanded.routes.filter(route => timestampFiles.includes(route.routeUrl));
  assert.equal(extraRoutes.length, 2);
  assert.equal(new Set(expanded.routes.map(route => route.id)).size, expanded.routes.length);
  assert(extraRoutes[0].name.includes('2026/10/14 14:57:58'));
  assert(extraRoutes[1].name.includes('2026/10/14 14:57:59'));
  files.delete('./route-files.json');
  files.delete('./route_shibuya.json');
  files.delete('./route.json');
  const gpuOnly = (await loadStageData()).find(stage => stage.id === 'shibuya');
  assert(gpuOnly.routes.every(route => route.generationSource === 'gpu'));
  files.set(GPU_STAGE_FILES[0], { stageId: 'shibuya', routes: [] });
  assert(!(await loadStageData()).some(stage => stage.id === 'shibuya'));
} finally {
  globalThis.fetch = originalFetch;
  console.warn = originalWarn;
}

const source = await readFile('vite.config.js', 'utf8');
const writerBody = source.slice(source.indexOf('function routeJsonWriter()'), source.indexOf('export default'));
const written = new Map();
const writer = new Function('writeFile', 'path', 'projectRoot', 'parseRouteDataJson', 'getStageSources', writerBody + '\nreturn routeJsonWriter();')(
    async (filename, contents) => written.set(path.basename(filename), JSON.parse(contents)), path, process.cwd(), parseRouteDataJson,
    async () => [
      { id: 'shibuya', routeUrl: './route_shibuya.json' },
      { id: 'shinjuku', routeUrl: './route_shinjuku.json' },
      DAIBA_STAGE_SOURCE,
    ]);
let middleware;
writer.configureServer({ middlewares: { use(url, handler) { middleware = handler; } } });
const send = data => new Promise(resolve => {
  const request = new EventEmitter();
  request.method = 'POST'; request.setEncoding = () => {}; request.resume = () => {};
  const response = { statusCode: 200, setHeader() {}, end(body) { resolve({ status: this.statusCode, body }); } };
  middleware(request, response);
  request.emit('data', JSON.stringify(data)); request.emit('end');
});
assert.equal((await send(shibuyaData)).status, 200);
assert.equal((await send(shinjukuData)).status, 200);
assert.deepEqual(written.get('route_shibuya.json'), shibuyaData);
assert.deepEqual(written.get('route_shinjuku.json'), shinjukuData);
const daibaData = makeData('daiba', 400);
assert.equal((await send(daibaData)).status, 200);
assert.deepEqual(written.get('daiba_route.json'), daibaData);
assert.equal(written.has('route.json'), false);
const snapshot = JSON.stringify([...written]);
assert.equal((await send({ ...shinjukuData, stageId: '../outside' })).status, 400);
const invalid = structuredClone(shinjukuData);
invalid.routes[0].bossRoute.pathPoints[0] = [0, 0, 0];
assert.equal((await send(invalid)).status, 400);
assert.equal(JSON.stringify([...written]), snapshot, 'Rejected saves must preserve both cities');
assert.equal((await send({ routes: shibuyaData.routes })).status, 200);
assert(written.has('route.json'), 'Older generators retain their save endpoint');

// The modular route/index6 editor's exports and operation state are checked by
// check_route_editor.mjs; retain this legacy inline-handler check for index5.
for (const editor of ['index5.html']) {
const html = await readFile(editor, 'utf8');
const exportBody = html.split("document.getElementById('exportBtn').addEventListener('click', async () => {")[1].split('\n        });')[0];
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const exportRoutes = new AsyncFunction('generatedRoutes', 'loadedModelFileName', 'document', 'fetch',
  'setStatus', 'localStorage', 'setModelSelectionDisabled', 'URL', 'setTimeout', 'console', exportBody);
for (const stageId of ['shibuya', 'shinjuku']) {
  for (const download of [false, true]) {
    const button = { disabled: false };
    let saved, link, message, locked = false;
    // The selector can have changed since the model was opened. Save by loaded model.
    const document = { getElementById(id) { return id === 'modelSelect' ? { value: stageId === 'shibuya' ? 'shinjuku.glb' : 'shibuya.glb' } : button; },
      createElement() { return link = { click() {} }; } };
    const routeFilename = stageId === 'daiba' ? 'daiba_route.json' : `route_${stageId}.json`;
    await exportRoutes(makeData(stageId, 0).routes, stageId === 'daiba' ? 'daiba' : `${stageId}.glb`, document, async (url, options) => {
      saved = JSON.parse(options.body);
      return { ok: !download, status: download ? 404 : 200 };
    }, value => { message = value; }, { setItem() {} }, value => { locked = value; },
    { createObjectURL: () => 'blob:test', revokeObjectURL() {} }, () => {}, { warn() {} });
    assert.equal(saved.stageId, stageId);
    assert(message.includes(routeFilename));
    if (download) assert.equal(link.download, routeFilename);
    assert.equal(button.disabled, false);
    assert.equal(locked, false);
  }
}
}

const originalLoad = GLTFLoader.prototype.load;
const loadedMaps = [];
GLTFLoader.prototype.load = function (url, onLoad) {
  loadedMaps.push(url);
  const geometry = new THREE.BoxGeometry(10, 10, 10);
  geometry.setAttribute('_feature_id_0', new THREE.Float32BufferAttribute(new Float32Array(geometry.attributes.position.count), 1));
  const scene = new THREE.Group();
  scene.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial()));
  queueMicrotask(() => onLoad({ scene }));
};
try {
  for (const stageId of ['shibuya', 'shinjuku']) {
    const definition = parseRouteDataJson(makeData(stageId, 50));
    const config = createStageConfig(definition, definition.routes[0], 'glb');
    config.routeStreetObjects = [];
    const stage = new Stage(new THREE.Scene(), 'easy', config);
    assert.equal(await stage.ready, true);
    assert.equal(stage._glbModel.position.y, definition.glbYOffset);
    stage.dispose();
  }
  assert.deepEqual(loadedMaps, ['./shibuya.glb', './shinjuku.glb']);
} finally {
  GLTFLoader.prototype.load = originalLoad;
}
console.log('PASS: separate city exports/API files, stage routes/models, download fallback, missing-file handling and legacy compatibility.');
