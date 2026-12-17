import { SHIBUYA_GLB_Y_OFFSET } from './glbBuildingData.js';

// Shared by the runtime, offline baker and build asset validation.
export const GLB_COLLAPSE_TEXTURE_SOURCES = {
  shibuya: {
    glbUrl: './shibuya.glb', glbYOffset: SHIBUYA_GLB_Y_OFFSET,
    assetsUrl: './patch_assets/glb-collapse/',
  },
  shinjuku: {
    glbUrl: './shinjuku.glb', glbYOffset: 100,
    assetsUrl: './patch_assets/glb-collapse/shinjuku/',
  },
};
