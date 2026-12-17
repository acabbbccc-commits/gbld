import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { extractGlbBuildingFootprints } from '../src/glbBuildingData.js';

const html = await readFile(new URL('../index3.html', import.meta.url), 'utf8');
const source = html.split('<script type="module">')[1].split('</script>')[0];
const minimumLength = Number(source.match(/if \(totalLength < (\d+)\)/)[1]);
const constants = source.slice(source.indexOf('const ROUTE_HEIGHT'), source.indexOf('const scene ='));
let functions = source.slice(source.indexOf('function isCityCorridor'), source.indexOf('function clearRenderedRoutes'));
if (process.argv.includes('--diagnose')) {
  functions = functions.replace(/return anchors.length >= (\d+) \? routePath : null;/,
    "console.log('anchor attempt', anchors.length, 'raw length', makeCurve(routePath)?.getLength()); return anchors.length >= $1 ? routePath : null;");
  functions = functions.replace('if (!curveIsClear(curve) || !curveDoesNotRetrace(curve)) continue;',
    "if (!curveIsClear(curve) || !curveDoesNotRetrace(curve)) { console.log('curve rejected', { clear: curveIsClear(curve), unique: curveDoesNotRetrace(curve) }); continue; }");
}
const buffer = await readFile(new URL('../shibuya.glb', import.meta.url));
const loader = new GLTFLoader().register(() => ({
  name: 'geometry-only-test',
  loadMaterial: () => Promise.resolve(new THREE.MeshBasicMaterial()),
}));
const gltf = await loader.parseAsync(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength), '');
console.log('Loaded city geometry.');
// Run in the native context: proxying Math through a vm context makes the
// hundreds of thousands of geometric checks unnecessarily slow.
const api = new Function('THREE', 'extractGlbBuildingFootprints', constants + `
let buildingBounds = [], buildingCells = new Map(), worldBounds = null, safeAnchors = [];
const corridorCache = new Map();
` + functions + `
return { prepareBuildingData, createRoute, curveIsClear, curveDoesNotRetrace, makeCurve, simplifyPath, densifyPath,
  isBlocked, isCityCorridor, segmentIsClear,
  data: () => ({ worldBounds, safeAnchors, buildings: buildingBounds.length }) };
`)(THREE, extractGlbBuildingFootprints);
console.time('prepare');
api.prepareBuildingData(gltf.scene);
console.timeEnd('prepare');
const { worldBounds, safeAnchors, buildings } = api.data();
console.log(JSON.stringify({ buildings, anchors: safeAnchors.length, worldBounds }));

if (process.argv.includes('--stored')) {
  const stored = JSON.parse(await readFile(new URL('../route.json', import.meta.url), 'utf8'));
  for (const route of stored.routes) {
    const path = route.pathPoints.map(p => [p[0], p[2]]);
    const simplified = api.simplifyPath(path);
    const curve = api.makeCurve(api.densifyPath(simplified, 3));
    if (curve.getLength() < minimumLength || !api.curveIsClear(curve) || !api.curveDoesNotRetrace(curve)) {
      throw new Error(`Stored route ${route.id} failed straightening validation`);
    }
    console.log(JSON.stringify({ storedRoute: route.id, originalPoints: path.length,
      simplifiedPoints: simplified.length, length: curve.getLength(),
      clear: api.curveIsClear(curve), unique: api.curveDoesNotRetrace(curve) }));
  }
}

if (process.argv.includes('--compare')) {
  const counts = { blocked: 0, oldPassable: 0, narrowPassable: 0, corridorRejected: 0 };
  for (let x = Math.ceil(worldBounds.minX / 2) * 2; x <= worldBounds.maxX; x += 2) {
    for (let z = Math.ceil(worldBounds.minZ / 2) * 2; z <= worldBounds.maxZ; z += 2) {
      if (api.isBlocked(x, z, 0.75)) { counts.blocked++; continue; }
      if (!api.isCityCorridor(x, z)) { counts.corridorRejected++; continue; }
      counts.narrowPassable++;
      if (!api.isBlocked(x, z, 3)) counts.oldPassable++;
    }
  }
  console.log(JSON.stringify(counts));
}
if (process.argv.includes('--generate') || process.argv.includes('--city')) {
  for (let i = 1; i <= 3; i++) {
    console.time(`route ${i}`);
    const route = await api.createRoute(i, 4);
    console.timeEnd(`route ${i}`);
    if (!route) throw new Error(`Failed to generate city route ${i}`);
    const curve = api.makeCurve(route.pathPoints.map(p => [p[0], p[2]]));
    if (route.totalLength < minimumLength || !api.curveIsClear(curve) || !api.curveDoesNotRetrace(curve)) {
      throw new Error(`Invalid exported city route ${i}`);
    }
    console.log(JSON.stringify({ route: i, length: route.totalLength, stops: route.engagementStops.length }));
  }
}
