import { parentPort, workerData } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadGlbMap, disposeGlbMap } from '../src/glbMapLoader.js';
import { extractGlbBuildingFootprints } from '../src/glbBuildingData.js';
import { createRouteGenerator } from '../src/routeGenerator.js';
import { createDaibaBridgePassage } from '../daiba/patch/bridgePassage.js';
import { elevateDaibaRoute } from '../daiba/patch/routeAltitude.js';
import { getModelDefinition, getModelUrls } from './models.js';
import { prepareNodeGpuSpatial } from './nodeGpuSpatial.js';

const progress = update => parentPort.postMessage({ type: 'progress', ...update });
let object;
try {
    const { key, options } = workerData;
    const definition = getModelDefinition(key);
    // Route planning only needs geometry; avoid DOM/image decoding and GPU assets.
    const loader = new GLTFLoader().register(() => ({ name: 'route-geometry-only',
        loadMaterial: () => Promise.resolve(new THREE.MeshBasicMaterial()) }));
    const diskLoader = { async loadAsync(url) {
        const bytes = await readFile(fileURLToPath(url));
        return loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
    } };
    progress({ phase: 'loading', completed: 0 });
    object = await loadGlbMap(getModelUrls(definition), definition.yOffset, diskLoader);
    const roof = definition.isDaibaMap
        ? new THREE.Box3().setFromObject(object.getObjectByName('daiba_building.glb')).max.y : 0;
    const generator = createRouteGenerator(THREE, {
        isDaibaMap: definition.isDaibaMap,
        prepareSpatial: prepareNodeGpuSpatial,
        requiredBridge: definition.isDaibaMap ? createDaibaBridgePassage(THREE, object) : null,
        yieldControl: () => Promise.resolve(),
        onProgress: message => progress({ phase: 'preparing', message }),
    });
    await generator.prepareBuildingData(extractGlbBuildingFootprints(object).map(building => ({
        ...building, ring: building.footprint[0],
    })));
    const snapshot = generator.snapshot();
    const stats = generator.stats();
    progress({ phase: 'generating', completed: 0, compute: stats.compute });
    disposeGlbMap(object);
    object = null;
    const routes = [];
    for (let index = 0; index < options.requested; index++) {
        progress({ phase: 'generating', completed: index, generated: routes.length });
        let route = null;
        // The search is randomized and may legitimately return no safe path.
        // Give unattended batches a bounded retry before omitting that slot.
        for (let attempt = 0; attempt < 3 && !route; attempt++) {
            progress({ phase: 'generating', attempt: attempt + 1 });
            route = await generator.createRoute(index + 1, options.stopCount);
            if (route && definition.isDaibaMap && options.daibaAltitude === 'high') {
                route = elevateDaibaRoute(route, snapshot, roof);
            }
        }
        if (route) routes.push(route);
        progress({ phase: 'generating', completed: index + 1, generated: routes.length });
    }
    if (!routes.length) throw new Error(`${definition.stageId}: No safe route could be generated. Please run it again.`);
    parentPort.postMessage({ type: 'result', data: { stageId: definition.stageId, routes }, stats });
} catch (error) {
    parentPort.postMessage({ type: 'failure', error: error.message || String(error) });
} finally {
    if (object) disposeGlbMap(object);
}
