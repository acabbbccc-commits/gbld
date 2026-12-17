import * as THREE from 'three';
import { extractGlbBuildingFootprints } from '../src/glbBuildingData.js';
import { loadGlbMap, disposeGlbMap } from '../src/glbMapLoader.js';
import { createRouteGenerator } from '../src/routeGenerator.js';
import { createDaibaBridgePassage } from '../daiba/patch/bridgePassage.js';
import { getModelUrls } from './models.js';
import { prepareGpuSpatial } from './gpuSpatial.js';

export async function loadEditorModel(definition, onProgress) {
    const object = await loadGlbMap(getModelUrls(definition), definition.yOffset);
    try {
        const buildings = extractGlbBuildingFootprints(object).map(building => ({
            ...building, ring: building.footprint[0],
        }));
        const generator = createRouteGenerator(THREE, {
            isDaibaMap: definition.isDaibaMap,
            onProgress,
            prepareSpatial: prepareGpuSpatial,
            requiredBridge: definition.isDaibaMap ? createDaibaBridgePassage(THREE, object) : null,
        });
        await generator.prepareBuildingData(buildings);
        object.traverse(child => {
            if (!child.isMesh) return;
            child.castShadow = true;
            child.receiveShadow = true;
        });
        return { definition, object, generator, stats: generator.stats() };
    } catch (error) {
        disposeGlbMap(object);
        throw error;
    }
}

export function disposeEditorModel(model) {
    disposeGlbMap(model.object);
}
