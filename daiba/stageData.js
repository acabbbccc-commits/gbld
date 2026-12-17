import { DAIBA_GLB_Y_OFFSET } from './patch/config.js';
import { parseRouteDataJson } from '../src/stageData.js';

export { DAIBA_GLB_Y_OFFSET };

// Everything below is owned by the Daiba package. The core stage catalog only
// discovers this module when it builds the optional stage list.
export const DAIBA_STAGE_SOURCE = {
  id: 'daiba',
  name: 'DAIBA',
  description: 'Daiba city stage',
  routeUrl: './daiba/routes/daiba_route.json',
  gpuRouteUrl: './daiba/routes/generated/gpu/daiba_route.json',
  glbUrl: './daiba/assets/daiba_building.glb',
  glbUrls: ['./daiba/assets/daiba_building.glb', './daiba/assets/daiba_bridge.glb'],
  glbYOffset: DAIBA_GLB_Y_OFFSET,
  alignBuildingBases: false,
  jsonUrl: null,
  stageFeatures: {
    usesOceanCombat: true,
    streetDestruction: false,
    lowFlightClamp: false,
  },
};

export function parseDaibaRouteDataJson(data) {
  return parseRouteDataJson(data, 'daiba', DAIBA_STAGE_SOURCE);
}

