import { SHIBUYA_GLB_Y_OFFSET } from '../src/glbBuildingData.js';
import { DAIBA_GLB_Y_OFFSET } from '../daiba/patch/config.js';

// Resolve assets from this module so moving the HTML never changes the map origin.
const assetUrl = filename => new URL('../' + filename, import.meta.url).href;

export const MODEL_DEFINITIONS = {
    'shibuya.glb': {
        key: 'shibuya.glb', label: 'shibuya.glb', stageId: 'shibuya',
        files: ['shibuya.glb'], yOffset: SHIBUYA_GLB_Y_OFFSET,
        exportFileName: 'route_shibuya.json', isDaibaMap: false,
    },
    'shinjuku.glb': {
        key: 'shinjuku.glb', label: 'shinjuku.glb', stageId: 'shinjuku',
        files: ['shinjuku.glb'], yOffset: 100,
        exportFileName: 'route_shinjuku.json', isDaibaMap: false,
    },
    daiba: {
        key: 'daiba', label: 'Daiba (buildings + bridge)', stageId: 'daiba',
        files: ['daiba/assets/daiba_building.glb', 'daiba/assets/daiba_bridge.glb'], yOffset: DAIBA_GLB_Y_OFFSET,
        exportFileName: 'daiba_route.json', isDaibaMap: true,
    },
};

export function getModelDefinition(key) {
    if (!Object.hasOwn(MODEL_DEFINITIONS, key)) throw new Error('Unknown GLB model: ' + key);
    return MODEL_DEFINITIONS[key];
}

export function getModelUrls(definition) {
    return definition.files.map(assetUrl);
}
