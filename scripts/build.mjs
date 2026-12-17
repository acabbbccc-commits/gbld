import { listRouteFiles } from '../route/routeFiles.js';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { rollup } from 'rollup';
import commonjs from '@rollup/plugin-commonjs';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import { GLB_COLLAPSE_TEXTURE_SOURCES } from '../src/glbCollapseTextureAssets.js';
import { checkEnglishSources } from './check_english_sources.mjs';

// Audit before validating assets or changing any build output. This also covers
// packaging commands that invoke this script directly instead of npm run build.
checkEnglishSources();

function replaceBuildEnvironment() {
  return {
    name: 'replace-build-environment',
    transform(source, id) {
      if (!id.startsWith(root)) return null;
      return {
        code: source.replaceAll('import.meta.env.DEV', 'false'),
        map: null
      };
    }
  };
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const assets = path.join(dist, 'assets');

// Patch9 is independently removable. Only ship its pre-baked images when its
// import is active; fail before clearing dist if the assets belong to another GLB.
const mainSource = await readFile(path.join(root, 'src/main.js'), 'utf8');
const patch9Active = /^\s*import\s+['"]\.\/Patch9\.js['"]/m.test(mainSource);
const patch9Assets = path.join(root, 'patch_assets', 'glb-collapse');
if (patch9Active) {
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  for (const [stageId, source] of Object.entries(GLB_COLLAPSE_TEXTURE_SOURCES)) {
    const directory = path.resolve(root, source.assetsUrl);
    const manifest = JSON.parse(await readFile(path.join(directory, 'faces.json'), 'utf8'));
    if ((manifest.stageId && manifest.stageId !== stageId)
      || manifest.sourceSha256 !== hash(await readFile(path.resolve(root, source.glbUrl)))
      || manifest.atlasSha256 !== hash(await readFile(path.join(directory, 'atlas.jpg')))) {
      throw new Error(`Patch9 ${stageId} assets are stale. Run npm run bake:glb-collapse-textures -- ${stageId} first.`);
    }
  }
}

const jsonDataPlugin = {
  name: 'json-data',
  async load(id) {
    if (!id.endsWith('.json')) return null;
    const value = JSON.parse(await readFile(id, 'utf8'));
    return `export default ${JSON.stringify(value)};`;
  }
};

const offlineAssetManifestPlugin = {
  name: 'offline-asset-manifest',
  async generateBundle() {
    const manifest = {};
    const contentTypes = {
      '.glb': 'model/gltf-binary',
      '.json': 'application/json',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
    };
    async function addDirectory(directory, relative = '') {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        const absolute = path.join(directory, entry.name);
        const fileRelative = path.posix.join(relative, entry.name);
        if (entry.isDirectory()) {
          await addDirectory(absolute, fileRelative);
          continue;
        }
        const extension = path.extname(entry.name).toLowerCase();
        const type = contentTypes[extension];
        if (!type) continue;
        const source = await readFile(absolute);
        const compressed = gzipSync(source, { level: 9 });
        const useCompressed = compressed.length < source.length;
        manifest[fileRelative] = {
          type,
          encoding: useCompressed ? 'gzip' : 'identity',
          data: (useCompressed ? compressed : source).toString('base64'),
        };
      }
    }
    await addDirectory(dist);
    this.emitFile({
      type: 'asset',
      fileName: 'offline-assets.js',
      source: `globalThis.__AERIAL_OFFLINE_ASSETS__ = ${JSON.stringify(manifest)};`,
    });
  },
};

await rm(dist, { recursive: true, force: true });
await mkdir(assets, { recursive: true });
await cp(path.join(root, 'index.html'), path.join(dist, 'index.html'));
for (const filename of ['shibuya.glb', 'shinjuku.glb', 'shibuya_panels.json']) {
  await cp(path.join(root, filename), path.join(dist, filename));
}
await cp(path.join(root, 'daiba', 'assets'), path.join(dist, 'daiba', 'assets'), { recursive: true });
await cp(path.join(root, 'daiba', 'routes'), path.join(dist, 'daiba', 'routes'), { recursive: true });
for (const filename of [
  'ah-1w_supercobra_attack_helicopter.glb',
  'boeing_ah-64d_apache_combat_helicopter.glb',
  'eurocopter_tiger_attack_helicopter.glb',
  'kamov_ka-60_kasatka.glb',
  'lowpoly_ka-52.glb',
  'sh-60b_seahawk_helicopter.glb',
]) await cp(path.join(root, '3d_edit', 'new_scale', filename), path.join(dist, 'new_scale', filename));
for (const filename of [
  'hecu_hgrunt_mask_ld_half-life_animated.glb',
  'hecu_half-life_animated.glb',
]) await cp(path.join(root, '3d_edit', 'new_scale', filename), path.join(dist, 'new_scale', filename));
await cp(path.join(root, '3d_edit', 'mt-111_ironclad_animated.glb'),
  path.join(dist, 'new_scale', 'mt-111_ironclad_animated.glb'));
await cp(path.join(root, '3d_edit', 'low_cost_mt-111_ironclad_animated.glb'),
  path.join(dist, 'new_scale', 'low_cost_mt-111_ironclad_animated.glb'));
await cp(path.join(root, '3d_edit', 'naxeex_f80guard_model_animated.glb'),
  path.join(dist, 'new_scale', 'naxeex_f80guard_model_animated.glb'));
for (const filename of ['route_shibuya.json', 'route_shinjuku.json', 'route.json']) {
  try {
    await cp(path.join(root, filename), path.join(dist, filename));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
const gpuRoutesDist = path.join(dist, 'artifacts', 'routes-gpu');
await mkdir(gpuRoutesDist, { recursive: true });
for (const filename of ['route_shibuya.json', 'route_shinjuku.json']) {
  try {
    await cp(path.join(root, 'artifacts', 'routes-gpu', filename), path.join(gpuRoutesDist, filename));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
const extraRouteFiles = await listRouteFiles(root);
for (const file of extraRouteFiles) {
  const relative = file.slice(2);
  await mkdir(path.dirname(path.join(dist, relative)), { recursive: true });
  await cp(path.join(root, relative), path.join(dist, relative));
}
await writeFile(path.join(dist, 'route-files.json'), JSON.stringify(extraRouteFiles, null, 2));
if (patch9Active) await cp(patch9Assets, path.join(dist, 'patch_assets', 'glb-collapse'), { recursive: true });
const htmlPath = path.join(dist, 'index.html');
const html = await readFile(htmlPath, 'utf8');
if (!html.includes('<script type="module" src="./src/main.js"></script>')) {
  throw new Error('The game entry point was not found in index.html');
}
await writeFile(htmlPath, html.replace(
  '<script type="module" src="./src/main.js"></script>',
  '<script>if (location.protocol === "file:") document.write(\'<script src="./assets/offline-assets.js"><\\/script>\');</script>\n  <script src="./assets/aerial-assault.js"></script>'
));

const bundle = await rollup({
  input: path.join(root, 'src/main.js'),
  plugins: [replaceBuildEnvironment(), jsonDataPlugin, nodeResolve({ browser: true }), commonjs(), offlineAssetManifestPlugin],
  onwarn(warning, defaultHandler) {
    defaultHandler(warning);
  }
});

await bundle.write({
  file: path.join(assets, 'aerial-assault.js'),
  format: 'iife',
  name: 'AerialAssault',
  inlineDynamicImports: true,
  sourcemap: false
});
await bundle.close();
console.log('Built dist/index.html, game bundle, city route files, optional Daiba package assets and shibuya_panels.json with Rollup.');
