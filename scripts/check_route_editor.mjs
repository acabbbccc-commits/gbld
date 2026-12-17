import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { createRouteEditor } from '../route/editor.js';
import { getModelDefinition, getModelUrls } from '../route/models.js';
import { createRoutePreview } from '../route/routePreview.js';
import { saveRouteSet } from '../route/routeExport.js';
import { createRouteGenerator } from '../src/routeGenerator.js';

const html = await readFile('route/index6.html', 'utf8');
assert(html.includes('<script type="module" src="./main.js"></script>'));
assert(html.includes('<link rel="stylesheet" href="./index6.css">'));
assert(!html.includes('<script type="module">'), 'Application code must live in JS modules');
assert(html.includes('value="shinjuku.glb" selected'));
for (const [id, expected, selected] of [
  ['routeCount', [1, 3, 5, 8, 10, 15, 20], 5],
  ['stopCount', [0, ...Array.from({ length: 11 }, (_, i) => i + 2)], 4],
]) {
  const select = html.split(`id="${id}"`)[1].split('</select>')[0];
  assert.deepEqual([...select.matchAll(/value="(\d+)"/g)].map(match => Number(match[1])), expected);
  assert(select.includes(`value="${selected}" selected`));
}

const fixture = JSON.parse(await readFile('investigations/boss-routes/index4-routes.json', 'utf8')).routes.slice(0, 1);
for (const key of ['shibuya.glb', 'shinjuku.glb', 'daiba']) {
  const definition = getModelDefinition(key);
  assert(getModelUrls(definition).every(url => !new URL(url).pathname.includes('/route/')),
    'Nested editor must load GLBs from the project root');
  for (const mode of ['success', 'http-error', 'network-error', 'notification-error']) {
    let posted, link, blob, notified = 0, revoked = false;
    const message = await saveRouteSet(definition, fixture, {
      fetch: async (url, options) => {
        assert.equal(url, '/__save-route');
        assert.equal(options.method, 'POST');
        posted = JSON.parse(options.body);
        if (mode === 'network-error') throw new Error('Connection lost');
        return { ok: mode !== 'http-error', status: mode === 'http-error' ? 404 : 200 };
      },
      document: { createElement(tag) {
        assert.equal(tag, 'a');
        return link = { clicked: false, click() { this.clicked = true; } };
      } },
      url: {
        createObjectURL(value) { blob = value; return 'blob:test'; },
        revokeObjectURL(value) { assert.equal(value, 'blob:test'); revoked = true; },
      },
      schedule(callback, delay) { assert.equal(delay, 1000); callback(); },
      notifySaved() { notified++; if (mode === 'notification-error') throw new Error('Storage denied'); },
      logger: { warn() {} },
    });
    assert.deepEqual(posted, { stageId: definition.stageId, routes: fixture, timestamped: true });
    assert(message.includes(definition.exportFileName.replace('.json', '')));
    const downloaded = mode === 'http-error' || mode === 'network-error';
    if (downloaded) {
      assert(new RegExp('^' + definition.exportFileName.replace('.json', '') + '\\d{14}\\.json$').test(link.download));
      assert.equal(link.clicked, true);
      assert.equal(blob.type, 'application/json');
      assert.deepEqual(JSON.parse(await blob.text()), posted);
      assert.equal(revoked, true);
      assert.equal(notified, 0);
    } else {
      assert.equal(link, undefined, 'Storage failure must not download a second copy');
      assert.equal(notified, 1);
    }
  }
}
assert.throws(() => getModelDefinition('__proto__'), /Unknown/);

const generator = createRouteGenerator(THREE);
const scene = new THREE.Scene();
const preview = createRoutePreview(scene);
const entries = preview.render(fixture, generator);
assert.equal(preview.group.children.length, 5);
assert.equal(preview.group.children[0].material.type, 'LineBasicMaterial');
assert.equal(preview.group.children[1].material.type, 'LineDashedMaterial');
assert(preview.group.children[1].geometry.hasAttribute('lineDistance'));
assert.deepEqual(preview.group.children.slice(2).map(marker => marker.position.toArray()), [
  fixture[0].pathPoints[0], fixture[0].pathPoints.at(-1), fixture[0].bossRoute.pathPoints.at(-1),
]);
assert.deepEqual(preview.group.children.slice(2).map(marker => marker.material.color.getHex()), [0x35d0ba, 0xffcf33, 0xffffff]);
assert.equal(entries.length, fixture.length);
let disposedGeometries = 0, disposedMaterials = 0;
for (const object of preview.group.children) {
  object.geometry.addEventListener('dispose', () => disposedGeometries++);
  object.material.addEventListener('dispose', () => disposedMaterials++);
}
preview.clear();
assert.equal(preview.group.children.length, 0);
assert.equal(disposedGeometries, 5);
assert.equal(disposedMaterials, 5);
preview.clear();

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
let selected = 'daiba', requested = 3, stopCount = 4;
let buttons, status, result, loading, legend, actions;
let loadCalls = 0, generateCalls = 0, saveCalls = 0;
let pendingLoad, pendingGeneration, pendingSave;
const disposed = [], visible = new Set(), logged = [];
const ui = {
  selectedModel: () => selected,
  generationOptions: () => ({ requested, stopCount }),
  bindActions(value) { actions = value; },
  syncButtons(value) { buttons = value; },
  setStatus(value) { status = value; },
  setResult(value) { result = value; },
  showLoading(value) { loading = value; },
  hideLoading() { loading = null; },
  setLegend(value) { legend = value; },
};
const editor = createRouteEditor({
  ui, preview,
  view: { addModel(object) { visible.add(object); }, removeModel(object) { visible.delete(object); } },
  loadModel(definition, onProgress) {
    loadCalls++;
    onProgress('Preparing test map');
    pendingLoad = deferred();
    pendingLoad.definition = definition;
    return pendingLoad.promise;
  },
  disposeModel(model) { disposed.push(model.definition.key); },
  generateRoutes(snapshot, count, stops, { onProgress }) {
    generateCalls++;
    assert.equal(count, requested);
    assert.equal(stops, stopCount);
    pendingGeneration = deferred();
    onProgress(1);
    return pendingGeneration.promise;
  },
  saveRoutes(definition, routes) {
    saveCalls++;
    assert.equal(definition.key, editor.snapshot().model.definition.key);
    assert.deepEqual(routes, fixture);
    pendingSave = deferred();
    return pendingSave.promise;
  },
  logger: { error(error) { logged.push(error.message); } },
});
assert.deepEqual(buttons, { busy: false, hasModel: false, hasRoutes: false });
assert.equal(actions.load, editor.load);
await editor.generate();
await editor.save();
assert.equal(generateCalls + saveCalls, 0, 'No generation or export before a model is ready');

const resolveModel = () => pendingLoad.resolve({
  definition: pendingLoad.definition, object: new THREE.Group(), generator, stats: { structures: 614, anchors: 120 },
});
let task = editor.load();
assert.equal(editor.snapshot().phase, 'loading');
assert.equal(buttons.busy, true);
await editor.load(); await editor.generate(); await editor.save();
assert.equal(loadCalls, 1, 'Loading cannot be reentered');
resolveModel(); await task;
assert.equal(editor.snapshot().model.definition.key, 'daiba');
assert.equal(loading, null);
assert.equal(visible.size, 1);
assert.deepEqual(buttons, { busy: false, hasModel: true, hasRoutes: false });

task = editor.generate();
assert.equal(buttons.busy, true);
await editor.generate(); await editor.load(); await editor.save();
assert.equal(generateCalls, 1, 'Generation cannot overlap another editor operation');
pendingGeneration.resolve(fixture); await task;
assert.equal(preview.group.children.length, 5);
assert.equal(legend.length, 1);
assert.match(status, /2 routes skipped because no safe path was found/);
assert.equal(buttons.hasRoutes, true);

selected = 'shibuya.glb';
task = editor.save();
assert.equal(editor.snapshot().model.definition.key, 'daiba', 'Changing selection alone must not change export metadata');
await editor.load(); await editor.generate(); await editor.save();
assert.equal(saveCalls, 1);
assert.equal(loadCalls, 1);
assert.equal(generateCalls, 1, 'Saving locks generation so the exported set stays stable');
pendingSave.resolve('Saved daiba_route.json'); await task;
assert.equal(buttons.busy, false);

task = editor.generate();
assert.equal(preview.group.children.length, 0);
assert.equal(legend.length, 0);
assert.equal(editor.snapshot().routes.length, 0, 'Old routes disappear as soon as a new generation begins');
pendingGeneration.reject(new Error('Worker failed')); await task;
assert.match(status, /Route generation failed/);
assert.match(result, /Route generation failed/);
assert.equal(buttons.busy, false);
assert.equal(buttons.hasRoutes, false);
task = editor.generate();
pendingGeneration.resolve([]); await task;
assert.match(result, /No safe route could be generated/);
assert.equal(buttons.hasRoutes, false);
task = editor.generate();
pendingGeneration.resolve(fixture); await task;
task = editor.save();
pendingSave.reject(new Error('Download failed')); await task;
assert.equal(buttons.busy, false);
assert.equal(buttons.hasRoutes, true, 'A save failure leaves generated routes available for retry');

task = editor.load();
assert.deepEqual(disposed, ['daiba']);
assert.equal(visible.size, 0);
assert.equal(preview.group.children.length, 0);
pendingLoad.reject(new Error('Missing GLB')); await task;
assert.equal(editor.snapshot().model, null);
assert.equal(buttons.hasModel, false);
assert.equal(buttons.hasRoutes, false);
assert.equal(buttons.busy, false);
assert.match(loading, /GBLD in the project root: shibuya.glb/);
task = editor.load();
resolveModel(); await task;
assert.equal(editor.snapshot().model.definition.key, 'shibuya.glb');
assert.equal(buttons.hasModel, true);
assert.deepEqual(logged, ['Worker failed', 'Download failed', 'Missing GLB']);
console.log('PASS: route defaults, asset paths, city exports/fallback, preview/disposal, operation locks, failure recovery and model switching.');
