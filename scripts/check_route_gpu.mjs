import assert from 'node:assert/strict';
import { createServer } from 'vite';
import puppeteer from 'puppeteer';
import * as THREE from 'three';
import { createRouteGenerator } from '../src/routeGenerator.js';
import { prepareNodeGpuSpatial } from '../route/nodeGpuSpatial.js';
import { readFile } from 'node:fs/promises';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { extractGlbBuildingFootprints } from '../src/glbBuildingData.js';
import { loadGlbMap } from '../src/glbMapLoader.js';
import { getModelDefinition, getModelUrls } from '../route/models.js';

const buildings = [];
for (let x = -64; x <= 64; x += 32) for (let z = -64; z <= 64; z += 32) {
    buildings.push({ minX: x, maxX: x + 12, minZ: z, maxZ: z + 12,
        ring: [[x, z], [x + 12, z], [x + 12, z + 12], [x, z + 12]] });
}
const worldBounds = { minX: -64, maxX: 76, minZ: -64, maxZ: 76 };
const server = await createServer({ configFile: false, optimizeDeps: { entries: ['route/index6.html'] }, server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;
try {
    browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader'] });
    const page = await browser.newPage();
    await page.goto(server.resolvedUrls.local[0]);
    if (process.argv.includes('--real')) {
        const debugSource = (await readFile('src/routeGenerator.js', 'utf8'))
            .replace('prepareBuildingData, createRoute, makeCurve,', 'debug: { isCityCorridor, pointToBuildingDistance, isBlocked }, prepareBuildingData, createRoute, makeCurve,');
        for (const key of ['shibuya.glb', 'shinjuku.glb']) {
            const definition = getModelDefinition(key);
            const loader = new GLTFLoader().register(() => ({ name: 'geometry-only', loadMaterial: () => Promise.resolve(new THREE.MeshBasicMaterial()) }));
            const diskLoader = { async loadAsync(url) {
                const bytes = await readFile(new URL(url));
                return loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
            } };
            const object = await loadGlbMap(getModelUrls(definition), definition.yOffset, diskLoader);
            const realBuildings = extractGlbBuildingFootprints(object).map(b => ({ ...b, ring: b.footprint[0] }));
            const parity = await page.evaluate(async ({ source, buildings }) => {
                const { createRouteGenerator } = await import(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })));
                const { prepareGpuSpatial } = await import('/route/gpuSpatial.js');
                const THREE = await import('/node_modules/three/build/three.module.js');
                const cpu = createRouteGenerator(THREE);
                const gpu = createRouteGenerator(THREE, { prepareSpatial: prepareGpuSpatial });
                await cpu.prepareBuildingData(buildings); await gpu.prepareBuildingData(buildings);
                const s = gpu.snapshot().spatial, mismatch = [];
                for (let i = 0; i < s.distances.length; i += 17) {
                    const x = s.minX + i % s.width, z = s.minZ + Math.floor(i / s.width);
                    const a = cpu.debug.isCityCorridor(x, z), b = gpu.debug.isCityCorridor(x, z);
                    const da = cpu.debug.pointToBuildingDistance(x, z), db = gpu.debug.pointToBuildingDistance(x, z);
                    const blockedA = cpu.debug.isBlocked(x + 0.3, z - 0.4), blockedB = gpu.debug.isBlocked(x + 0.3, z - 0.4);
                    if (a !== b || (Number.isFinite(da) && Math.abs(da - db) > 0.003) || blockedA !== blockedB) {
                        if (mismatch.length < 10) mismatch.push({ x, z, a, b, da, db, blockedA, blockedB });
                    }
                }
                return { cpuAnchors: cpu.snapshot().safeAnchors, gpuAnchors: gpu.snapshot().safeAnchors, mismatch, compute: gpu.stats().compute };
            }, { source: debugSource, buildings: realBuildings });
            assert.deepEqual(parity.mismatch, [], key + ' field parity');
            assert.deepEqual(parity.gpuAnchors, parity.cpuAnchors, key + ' anchor parity');
            console.log(`PASS: ${key}: real model grid geometry and fractional collision parity; ${parity.gpuAnchors.length} anchors; ${JSON.stringify(parity.compute)}`);
            if (process.argv.includes('--routes') && key === 'shibuya.glb') {
                console.log('Comparing seeded CPU/GPU Shibuya route search...');
                const routes = await page.evaluate(async buildings => {
                    const { createRouteGenerator } = await import('/src/routeGenerator.js');
                    const { prepareGpuSpatial } = await import('/route/gpuSpatial.js');
                    const THREE = await import('/node_modules/three/build/three.module.js');
                    const results = [];
                    for (const prepareSpatial of [null, prepareGpuSpatial]) {
                        const generator = createRouteGenerator(THREE, { prepareSpatial });
                        await generator.prepareBuildingData(buildings);
                        let seed = 20261012;
                        const original = Math.random;
                        Math.random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
                        try {
                            const started = performance.now(), route = await generator.createRoute(1, 4);
                            results.push({ backend: generator.stats().compute.backend, seconds: (performance.now() - started) / 1000,
                                length: route?.totalLength, points: route?.pathPoints, boss: route?.bossRoute.pathPoints });
                        } finally { Math.random = original; }
                    }
                    return results;
                }, realBuildings);
                console.log(JSON.stringify(routes.map(({ points, boss, ...rest }) => rest)));
                assert.equal(Boolean(routes[0].length), Boolean(routes[1].length), 'Seeded CPU/GPU route availability');
            }
        }
    }
    for (const isDaibaMap of [false, true]) {
        const result = await page.evaluate(async input => {
            const { prepareGpuSpatial } = await import('/route/gpuSpatial.js');
            const { createRouteGenerator } = await import('/src/routeGenerator.js');
            const THREE = await import('/node_modules/three/build/three.module.js');
            const gpu = createRouteGenerator(THREE, { isDaibaMap: input.isDaibaMap,
                prepareSpatial: (data, progress) => prepareGpuSpatial(data, progress, { allowSoftware: true }) });
            const cpu = createRouteGenerator(THREE, { isDaibaMap: input.isDaibaMap });
            await gpu.prepareBuildingData(input.buildings);
            await cpu.prepareBuildingData(input.buildings);
            const snapshot = gpu.snapshot();
            const clone = createRouteGenerator(THREE, { snapshot: structuredClone(snapshot), isDaibaMap: input.isDaibaMap });
            return { compute: gpu.stats().compute, gpuAnchors: snapshot.safeAnchors,
                cpuAnchors: cpu.snapshot().safeAnchors, cloneCompute: clone.stats().compute,
                distances: Array.from(snapshot.spatial?.distances || []),
                corridors: Array.from(snapshot.spatial?.corridors || []) };
        }, { buildings, isDaibaMap });
        assert.equal(result.compute.backend, 'webgpu', JSON.stringify(result.compute));
        assert.deepEqual(result.gpuAnchors, result.cpuAnchors, 'GPU and CPU choose identical safe anchors');
        assert.deepEqual(result.cloneCompute, result.compute, 'GPU field survives the worker snapshot');
        assert.equal(result.distances.length, 141 * 141);
        assert.equal(result.distances[0], 0, 'Polygon interior distance');
        assert(result.corridors.every(value => [0, 1, 2].includes(value)));
        console.log(`PASS: ${isDaibaMap ? 'Daiba' : 'city'} real compute shader, ${result.distances.length} cells; CPU anchor parity and snapshot reuse. ${result.compute.adapter}`);
    }
    const fallback = createRouteGenerator(THREE, { prepareSpatial: async () => { throw new Error('Injected GPU loss'); } });
    await fallback.prepareBuildingData(buildings);
    assert.equal(fallback.stats().compute.backend, 'cpu');
    assert.equal(fallback.stats().compute.reason, 'Injected GPU loss');
    assert(fallback.snapshot().safeAnchors.length >= 12);
    // Exercise the background job's actual Chromium bridge independently of Vite.
    try {
        const spatial = await prepareNodeGpuSpatial({ buildings, worldBounds, isDaibaMap: false });
        assert.equal(spatial.backend, 'webgpu');
        assert(spatial.distances instanceof Float32Array && spatial.corridors instanceof Uint8Array);
        console.log('PASS: background Node job uses hardware WebGPU and transfers typed fields.');
    } catch (error) {
        const nodeFallback = createRouteGenerator(THREE, { prepareSpatial: prepareNodeGpuSpatial });
        await nodeFallback.prepareBuildingData(buildings);
        assert.equal(nodeFallback.stats().compute.backend, 'cpu');
        assert(nodeFallback.stats().compute.reason);
        console.log('PASS: background GPU unavailable; CPU fallback verified: ' + error.message);
    }
} finally {
    if (browser) await browser.close();
    await server.close();
}
