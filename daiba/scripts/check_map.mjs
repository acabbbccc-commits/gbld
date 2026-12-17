import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadGlbMap, disposeGlbMap } from '../../src/glbMapLoader.js';
import { DAIBA_GLB_Y_OFFSET, parseDaibaRouteDataJson } from '../stageData.js';
import { extractGlbBuildingFootprints } from '../../src/glbBuildingData.js';
import { createRouteGenerator } from '../../src/routeGenerator.js';
import { createDaibaBridgePassage } from '../patch/bridgePassage.js';
import { updateAltitudeMotion } from '../../src/altitudeMotion.js';

const makeScene = x => {
  const scene = new THREE.Group();
  const geometry = new THREE.BoxGeometry(10, 10, 10);
  geometry.setAttribute('_feature_id_0', new THREE.Float32BufferAttribute(new Float32Array(geometry.attributes.position.count), 1));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  mesh.position.x = x;
  scene.add(mesh);
  return scene;
};
const first = makeScene(-60), second = makeScene(60);
second.add(new THREE.Mesh(second.children[0].geometry, second.children[0].material));
second.children[1].position.x = 60;
const synthetic = await loadGlbMap(['building.glb', 'bridge.glb'], 8, {
  loadAsync: async url => ({ scene: url === 'building.glb' ? first : second }),
});
const independent = extractGlbBuildingFootprints(synthetic);
assert.equal(independent.length, 2, 'Feature 0 from each file must remain independent');
assert.deepEqual(independent.map(feature => feature.featureId), [0, 1]);
assert(independent.every(feature => feature.maxX - feature.minX === 10), 'Merging must not create a giant hull between files');
assert.equal(synthetic.position.y, 8);
disposeGlbMap(synthetic);

const partial = makeScene(0);
let geometryDisposed = false, materialDisposed = false;
partial.children[0].geometry.addEventListener('dispose', () => { geometryDisposed = true; });
partial.children[0].material.addEventListener('dispose', () => { materialDisposed = true; });
await assert.rejects(loadGlbMap(['building.glb', 'bridge.glb'], 0, {
  loadAsync: async url => {
    if (url === 'bridge.glb') throw new Error('Missing bridge');
    return { scene: partial };
  },
}), /bridge.glb/);
assert(geometryDisposed && materialDisposed, 'Failed paired load must release the other model');

const loader = new GLTFLoader().register(() => ({ name: 'geometry-only-test',
  loadMaterial: () => Promise.resolve(new THREE.MeshBasicMaterial()) }));
const map = await loadGlbMap(['./daiba/assets/daiba_building.glb', './daiba/assets/daiba_bridge.glb'], DAIBA_GLB_Y_OFFSET, {
  loadAsync: async url => {
    const buffer = await readFile(url);
    return loader.parseAsync(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength), '');
  },
});
try {
  const buildings = extractGlbBuildingFootprints(map.children[0]);
  const bridges = extractGlbBuildingFootprints(map.children[1]);
  const all = extractGlbBuildingFootprints(map);
  assert.equal(map.children.length, 2);
  assert.equal(all.length, buildings.length + bridges.length);
  assert(Math.min(...bridges.map(feature => feature.featureId)) > Math.max(...buildings.map(feature => feature.featureId)));
  assert(Math.min(...all.map(feature => feature.minY)) > -0.001);
  let createGenerator = createRouteGenerator;
  if (process.argv.includes('--diagnose')) {
    let functions = (await readFile('src/routeGenerator.js', 'utf8'))
      .replace('export const CURVE_CLEARANCE', 'const CURVE_CLEARANCE')
      .replace('export function createRouteGenerator', 'function createRouteGenerator');
    functions = functions.replace('return anchors.length >= (isDaibaMap ? 12 : 19) ? routePath : null;',
      "console.log('outbound anchors:', anchors.length, 'points:', routePath.length); return anchors.length >= (isDaibaMap ? 12 : 19) ? routePath : null;");
    functions = functions.replace('if (totalLength < 900) continue;',
      "if (totalLength < 900) { console.log('outbound too short:', totalLength); continue; }");
    functions = functions.replace('if (!bossRoute) continue;',
      "if (!bossRoute) { console.log('boss route unavailable'); continue; }");
    createGenerator = new Function(functions + '\nreturn createRouteGenerator;')();
  }
  const requiredBridge = createDaibaBridgePassage(THREE, map);
  const api = createGenerator(THREE, { isDaibaMap: true, requiredBridge });
  await api.prepareBuildingData(all.map(building => ({ ...building, ring: building.footprint[0] })));
  console.log('Daiba map:', JSON.stringify({ buildings: buildings.length, bridges: bridges.length, ...api.stats() }));
  const originalRandom = Math.random;
  let seed = 20261012;
  Math.random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  let route;
  try {
    route = await api.createRoute(1, 4);
  } finally { Math.random = originalRandom; }
  assert(route, 'The real combined Daiba map must generate a complete route pair');
  assert.equal(route.engagementStops.length, 4);
  assert.deepEqual(route.pathPoints.at(-1), route.bossRoute.pathPoints[0]);
  const exported = parseDaibaRouteDataJson({ stageId: 'daiba', routes: [route] });
  assert.deepEqual(exported.routes[0].altitudeMotion, route.altitudeMotion);
  assert(api.curvePassesRequiredBridge(api.makeCurve(route.pathPoints)), 'Daiba must cross the central Rainbow Bridge above its deck');
  const belowBridge = api.makeCurve(route.pathPoints.map(([x, , z]) => [x, 2, z]));
  assert(!api.curvePassesRequiredBridge(belowBridge), 'A route below the bridge does not count as a passage');
  assert(!api.curveIsClear(belowBridge), 'The bridge deck is still an obstacle to ground-level flight');
  const bridgePoints = requiredBridge.samples.slice(0, 140);
  assert(!api.curveIsClear(api.makeCurve(bridgePoints.map(({ x, z, deckY, ceilingY }) =>
    [x, ceilingY === null ? deckY + 2 : ceilingY + 0.25, z]))),
    'Bridge tower crossbeams must remain obstacles');
  const workerApi = createRouteGenerator(THREE, { isDaibaMap: true, snapshot: structuredClone(api.snapshot()) });
  assert(workerApi.curvePassesRequiredBridge(workerApi.makeCurve(route.pathPoints)), 'Worker snapshots preserve the bridge requirement');
  assert(!workerApi.curvePassesRequiredBridge(belowBridge));
  const cityApi = createRouteGenerator(THREE, { isDaibaMap: false, snapshot: api.snapshot() });
  assert.equal(cityApi.snapshot().requiredBridge, null);
  assert(cityApi.curvePassesRequiredBridge(belowBridge), 'Other maps have no mandatory bridge passage');
  const road = requiredBridge.samples.find(sample => sample.x >= -750);
  const position = new THREE.Vector3(road.x, road.deckY + 8, road.z);
  const motion = exported.routes[0].altitudeMotion;
  assert.equal(updateAltitudeMotion({}, motion, position.y, position.y, false, 0.05, position), position.y,
    'The saved bridge rail must not be clamped down to 15 m above ground');
  const hover = {};
  let height = position.y;
  for (let i = 0; i < 240; i++) {
    height = updateAltitudeMotion(hover, motion, position.y, height, true, 0.05, position);
    assert(height >= road.deckY + 2 && height <= road.deckY + 15, 'Bridge engagement hover stays above the road');
  }
  assert.equal(updateAltitudeMotion({}, motion, 8, 8, false, 0.05, new THREE.Vector3(500, 8, 500)), 8,
    'Flight outside the bridge keeps the ground-level height range');
  assert.equal(updateAltitudeMotion({}, { minHeight: 2, maxHeight: 15, hoverPeriod: 12 }, 60, 60, false, 0.05, position), 15,
    'Existing city routes retain their original altitude limits');
  for (const points of [route.pathPoints, route.bossRoute.pathPoints]) {
    const curve = api.makeCurve(points);
    assert(api.curveIsClear(curve), 'Both curves must avoid the real buildings and bridges');
    assert(api.curveDoesNotRetrace(curve));
  }
  const horizontalLength = route.pathPoints.slice(1).reduce((sum, point, index) =>
    sum + Math.hypot(point[0] - route.pathPoints[index][0], point[2] - route.pathPoints[index][2]), 0);
  const cycles = Math.max(2, Math.min(4, Math.floor(horizontalLength / 450)));
  const cycleLength = horizontalLength / cycles;
  let bossDistance = 0, checked = 0;
  for (let i = 1; i < route.bossRoute.pathPoints.length; i++) {
    const point = route.bossRoute.pathPoints[i], previous = route.bossRoute.pathPoints[i - 1];
    bossDistance += Math.hypot(point[0] - previous[0], point[2] - previous[2]);
    // The bridge adds the road elevation to the shared flight cycle.
    if (point[1] > 15) continue;
    const expected = 15 * (1 - Math.cos((horizontalLength + bossDistance) / cycleLength * Math.PI * 2)) / 2;
    assert(Math.abs(point[1] - expected) < 0.02,
      'Boss travel must continue the outbound altitude cycle at the same horizontal interval');
    checked++;
  }
  assert(checked > 100, 'Check the shared cycle along the actual generated boss rail');
  const bossCurve = api.makeCurve(route.bossRoute.pathPoints);
  const movingHeights = Array.from({ length: 1001 }, (_, i) => {
    const point = bossCurve.getPointAt(i / 1000);
    return updateAltitudeMotion({}, motion, point.y, point.y, false, 0.05, point);
  });
  assert(Math.max(...movingHeights) - Math.min(...movingHeights) > 10,
    'Moving on the boss rail must visibly change player altitude');
  assert(movingHeights.some((height, i) => i && height > movingHeights[i - 1] + 0.01));
  assert(movingHeights.some((height, i) => i && height < movingHeights[i - 1] - 0.01));
  console.log('Daiba generated routes:', JSON.stringify({ length: route.totalLength, bossLength: route.bossRoute.totalLength }));
  console.log('PASS: paired Daiba loading, unique feature IDs, shared coordinates, partial-load cleanup and real route generation.');
} finally { disposeGlbMap(map); }
