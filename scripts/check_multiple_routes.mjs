import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadStageData, getRouteDefinition, createStageConfig } from '../src/stageData.js';
import { UI } from '../src/UI.js';

const stored = JSON.parse(await readFile(new URL('../route.json', import.meta.url), 'utf8'));
const routes = Array.from({ length: 3 }, (_, index) => ({
  ...structuredClone(stored.routes[0]),
  id: `multiple-route-test-${index + 1}`,
  name: `Test route ${index + 1}`,
  pathPoints: stored.routes[0].pathPoints.map(([x, y, z]) => [x + index, y, z]),
}));
const html = await readFile(new URL('../index3.html', import.meta.url), 'utf8');
const exportBody = html.split("document.getElementById('exportBtn').addEventListener('click', async () => {")[1]
  .split('\n        });')[0];
let saved;
const button = { disabled: false };
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
await new AsyncFunction('generatedRoutes', 'document', 'fetch', 'setStatus', exportBody)(
  routes,
  { getElementById: () => button },
  async (url, options) => {
    assert.equal(url, '/__save-route');
    assert.equal(options.method, 'POST');
    saved = JSON.parse(options.body);
    return { ok: true };
  },
  () => {},
);
assert.equal(saved.routes.length, 3);
assert.equal(button.disabled, false);

const originalFetch = globalThis.fetch;
globalThis.fetch = async url => {
  assert.equal(url, './route.json');
  return { ok: true, json: async () => structuredClone(saved) };
};
let stages;
try {
  stages = await loadStageData('./route.json');
} finally {
  globalThis.fetch = originalFetch;
}
assert.equal(stages.length, 1);
assert.equal(stages[0].routes.length, 3);

const originalDocument = globalThis.document;
globalThis.document = { createElement: () => ({}) };
try {
  const ui = Object.create(UI.prototype);
  ui.routeSelect = { replaceChildren(...options) { this.options = options; } };
  ui._setRouteOptions(stages[0], routes[2].id);
  assert.deepEqual(ui.routeSelect.options.map(option => option.value), routes.map(route => route.id).reverse());
  assert.equal(ui.routeSelect.value, routes[2].id);
  ui._setRouteOptions(stages[0]);
  assert.equal(ui.routeSelect.value, routes[2].id, 'Initial route selection uses the newest route');
  for (const route of routes) {
    const selected = getRouteDefinition(stages[0], route.id);
    const config = createStageConfig(stages[0], selected);
    assert.equal(config.id, route.id);
    assert.deepEqual(config.pathPoints, route.pathPoints);
    assert.equal(config.playerHeight, route.playerHeight);
    assert.equal(config.engagements.length, route.engagementStops.length);
  }
} finally {
  if (originalDocument === undefined) delete globalThis.document;
  else globalThis.document = originalDocument;
}
console.log('Passed: index3 exports 3 routes; game loads all routes, lists all options, and selects each route with its own path and encounters.');

const gameSource = await readFile(new URL('../src/Game.js', import.meta.url), 'utf8');
const refreshBody = gameSource.split('  async _refreshRoutes() {')[1]
  .split('\n  _selectStageRoute(')[0].replace(/\n  }\s*$/, '');
const oldStage = { ...stages[0], routes: [stages[0].routes[0]] };
let currentStages = [oldStage];
let refreshCount = 0;
const game = {
  state: 'start',
  stageDefinition: oldStage,
  routeDefinition: oldStage.routes[0],
  ui: {
    stageSelect: { value: oldStage.id },
    routeSelect: { value: oldStage.routes[0].id },
    setStageOptions(updated) { assert.equal(updated[0].routes.length, 3); },
  },
  _selectStageRoute(stageId, routeId, force) {
    assert.equal(stageId, oldStage.id);
    assert.equal(routeId, oldStage.routes[0].id);
    assert.equal(force, true);
    refreshCount++;
  },
};
const refresh = new AsyncFunction('loadStageData', 'getStages',
  refreshBody.replaceAll('STAGE_DEFINITIONS', 'getStages()'));
const reload = async () => (currentStages = stages);
await refresh.call(game, reload, () => currentStages);
assert.equal(refreshCount, 1);
await refresh.call(game, reload, () => currentStages);
assert.equal(refreshCount, 1, 'Unchanged data should not rebuild the stage');
game.state = 'playing';
await refresh.call(game, () => { assert.fail('Do not reload during play'); }, () => currentStages);
console.log('Passed: start-screen refresh updates all routes and preserves selection; unchanged data and active play do not rebuild the stage.');
