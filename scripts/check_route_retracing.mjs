import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import * as THREE from 'three';
import { extractGlbBuildingFootprints } from '../src/glbBuildingData.js';

const html = await readFile(new URL('../index3.html', import.meta.url), 'utf8');
const source = html.split('<script type="module">')[1].split('</script>')[0];
// Exercise the page's functions without creating a WebGL renderer.
const constants = source.slice(source.indexOf('const ROUTE_HEIGHT'), source.indexOf('const scene ='));
const functions = source.slice(source.indexOf('function isCityCorridor'), source.indexOf('function clearRenderedRoutes'));
const context = vm.createContext({ THREE, extractGlbBuildingFootprints, setTimeout, console });
vm.runInContext(constants + `
let buildingBounds = [], buildingCells = new Map(), worldBounds = null, safeAnchors = [];
const corridorCache = new Map();
` + functions, context);
vm.runInContext(`
assert(curveDoesNotRetrace(makeCurve([[0, 0], [40, 0], [40, 40], [80, 40]])));
assert(!curveDoesNotRetrace(makeCurve([[0, 0], [40, 0], [0, 0]])));
worldBounds = { minX: 0, minZ: 0, maxX: 8, maxZ: 0 };
`, Object.assign(context, { assert }));
// In a one-cell-wide corridor, reusing a visited cell must fail instead of
// accepting the only available route with an added cost.
vm.runInContext(`
const originalBlocked = isBlocked, originalCorridor = isCityCorridor;
isBlocked = (x, z) => z !== 0 || x < 0 || x > 8;
isCityCorridor = () => true;
assert(findClearPath([0, 0], [8, 0]));
assert.equal(findClearPath([0, 0], [8, 0], new Set(['2,0'])), null);
assert(findClearPath([0, 0], [8, 0], new Set(['0,0'])));
isBlocked = originalBlocked;
isCityCorridor = originalCorridor;
`, context);
console.log('Passed: clean curve, retraced curve, blocked reuse, shared leg endpoint.');

await vm.runInContext(`(async () => {
  const originalAnchors = chooseRouteAnchors;
  const originalBlocked = isBlocked, originalCorridor = isCityCorridor;
  isBlocked = () => false;
  isCityCorridor = () => true;
  const staircase = Array.from({length: 81}, (_, i) => [Math.floor(i / 2), Math.ceil(i / 2)]);
  const straight = simplifyPath(staircase);
  assert(straight.length <= 3, 'Straight diagonal road must lose its grid staircase');
  assert.deepEqual(straight[0], staircase[0]);
  assert.deepEqual(straight.at(-1), staircase.at(-1));
  const corner = simplifyPath(densifyPath([[0, 0], [40, 0], [40, 40]], 1));
  assert(corner.some(p => p[0] === 40 && p[1] === 0), 'Keep the actual road corner');
  chooseRouteAnchors = async () => densifyPath([[0, 0], [200, 0], [200, 200], [400, 200], [400, 400], [600, 400]], 2);
  const longRoute = await createRoute(1, 4);
  assert(longRoute && longRoute.totalLength >= 900);
  assert.equal(longRoute.engagementStops.length, 4);
  assert.equal(longRoute.playerHeight, 2);
  chooseRouteAnchors = async () => [[0, 0], [50, 0]];
  assert.equal(await createRoute(1, 4), null);
  chooseRouteAnchors = originalAnchors;
  isBlocked = originalBlocked;
  isCityCorridor = originalCorridor;
})()`, context);
console.log('Passed: straight staircase removal, preserved road corner, long-route export, stop count, route height, short-route rejection.');

vm.runInContext(`
const savedBounds = worldBounds;
const wall = (minX, maxX) => ({ minX, maxX, minZ: -10, maxZ: 10,
  ring: [[minX, -10], [maxX, -10], [maxX, 10], [minX, 10]] });
buildingBounds = [wall(-4, -1), wall(1, 4)];
buildingCells = new Map();
for (const building of buildingBounds) {
  for (let x = -1; x <= 0; x++) for (let z = -1; z <= 0; z++) {
    const key = nodeKey(x, z);
    if (!buildingCells.has(key)) buildingCells.set(key, []);
    buildingCells.get(key).push(building);
  }
}
corridorCache.clear();
worldBounds = { minX: -4, maxX: 4, minZ: -10, maxZ: 10 };
assert(isBlocked(0, 0, 3), 'Old clearance closes the 2 m alley');
assert(!isBlocked(0, 0), 'New clearance admits the 2 m alley');
assert(isBlocked(0.8, 0), 'Route cannot hug or enter the building');
const alleyPath = findClearPath([0, -8], [0, 8]);
assert(alleyPath, 'Narrow alley must be connected');
assert(curveIsClear(makeCurve(alleyPath)), 'Alley curve must retain building clearance');
assert(!segmentIsClear([0, 0], [2, 0]), 'Crossing a building must stay forbidden');
buildingBounds = [];
buildingCells = new Map();
corridorCache.clear();
worldBounds = savedBounds;
`, context);
console.log('Passed: 2 m alley, curve clearance, building collision rejection.');

if (process.argv.includes('--city')) {
  await import('./check_route_corridors.mjs');
}
