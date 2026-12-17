// Offline asset preparation only. Does not run during the game or normal builds.
// Render each feature alone through its original UVs/materials, then pack five
// orthographic views matching Patch7's panel axes into a bounded JPEG atlas.
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import puppeteer from 'puppeteer';
import { GLB_COLLAPSE_TEXTURE_SOURCES } from '../src/glbCollapseTextureAssets.js';

const root = path.resolve('.');
const stageId = process.argv[2] || 'shibuya';
if (!Object.hasOwn(GLB_COLLAPSE_TEXTURE_SOURCES, stageId)) throw new Error(`Unsupported stage: ${stageId}`);
const source = GLB_COLLAPSE_TEXTURE_SOURCES[stageId];
const output = path.resolve(root, source.assetsUrl);
const sourceSha256 = createHash('sha256').update(await readFile(path.resolve(root, source.glbUrl))).digest('hex');
const html = '<!doctype html><script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js"}}</script>';
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    if (pathname === '/') { response.setHeader('Content-Type', 'text/html'); response.end(html); return; }
    if (pathname === '/favicon.ico') { response.writeHead(204).end(); return; }
    const filename = path.resolve(root, '.' + decodeURIComponent(pathname));
    const relative = path.relative(root, filename);
    if (relative.startsWith('..') || path.isAbsolute(relative)) { response.writeHead(403).end(); return; }
    response.setHeader('Content-Type', filename.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
    response.end(await readFile(filename));
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'log') console.log(message.text()); });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const baked = await page.evaluate(async ({ glbUrl, glbYOffset }) => {
    const THREE = await import('/node_modules/three/build/three.module.js');
    const { GLTFLoader } = await import('/node_modules/three/examples/jsm/loaders/GLTFLoader.js');
    const { alignGlbBuildingBases, extractGlbBuildingFootprints } = await import('/src/glbBuildingData.js');
    const gltf = await new GLTFLoader().loadAsync(glbUrl);
    const model = gltf.scene;
    model.position.y = glbYOffset;
    model.updateMatrixWorld(true);
    alignGlbBuildingBases(model, 0);
    const buildings = extractGlbBuildingFootprints(model);
    // Keep this rectangle calculation in sync with Patch7.collapseShape.
    function rectangle(building) {
      const ring = building.footprint[0]; let best;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
        const ux = Math.cos(angle), uz = Math.sin(angle);
        let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
        for (const [x, z] of ring) {
          const u = x * ux + z * uz, v = -x * uz + z * ux;
          minU = Math.min(minU, u); maxU = Math.max(maxU, u);
          minV = Math.min(minV, v); maxV = Math.max(maxV, v);
        }
        const width = maxU - minU, depth = maxV - minV;
        if (best && width * depth >= best.area) continue;
        const u = (minU + maxU) / 2, v = (minV + maxV) / 2;
        const base = Math.max(0, building.minY);
        best = { x: u * ux - v * uz, z: u * uz + v * ux, ux, uz, vx: -uz, vz: ux,
          width, depth, area: width * depth, base, height: Math.max(.1, building.roofY - base) };
      }
      return best;
    }
    // Shinjuku has more faces than fit at 64px. Keep the same 64MiB atlas
    // budget and one draw call by choosing the largest tile that fits the city.
    const atlasSize = 4096, padding = 2;
    const tileSize = [64, 48, 32].find(size => buildings.length * 5 <= Math.floor(atlasSize / size) ** 2);
    if (!tileSize) throw new Error('Atlas capacity exceeded');
    const columns = Math.floor(atlasSize / tileSize), inner = tileSize - padding * 2;
    const atlas = document.createElement('canvas'); atlas.width = atlas.height = atlasSize;
    const context = atlas.getContext('2d');
    // Fill rectangular areas missing from irregular footprints with the source
    // untextured material's .8 linear base color, rather than other buildings.
    context.fillStyle = '#e7e7e7'; context.fillRect(0, 0, atlasSize, atlasSize);
    const tile = document.createElement('canvas'); tile.width = tile.height = inner;
    const tileContext = tile.getContext('2d');
    const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
    renderer.setSize(inner, inner, false); renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    const scene = new THREE.Scene(); scene.background = new THREE.Color().setRGB(.8, .8, .8);
    const sources = [];
    model.traverse(mesh => {
      if (!mesh.isMesh) return;
      const geometry = mesh.geometry, ids = geometry.getAttribute('_feature_id_0') || geometry.getAttribute('_FEATURE_ID_0');
      const byFeature = new Map();
      for (let i = 0; i < geometry.index.count; i += 3) {
        const feature = Math.round(ids.getX(geometry.index.getX(i)));
        let list = byFeature.get(feature); if (!list) byFeature.set(feature, list = []);
        list.push(geometry.index.getX(i), geometry.index.getX(i + 1), geometry.index.getX(i + 2));
      }
      const viewGeometry = new THREE.BufferGeometry();
      for (const [name, attribute] of Object.entries(geometry.attributes)) viewGeometry.setAttribute(name, attribute);
      const max = Math.max(...[...byFeature.values()].map(indices => indices.length));
      viewGeometry.setIndex(new THREE.BufferAttribute(new Uint32Array(max), 1).setUsage(THREE.DynamicDrawUsage));
      const viewMaterial = new THREE.MeshBasicMaterial({ map: mesh.material.map,
        color: mesh.material.color, side: THREE.DoubleSide });
      const view = new THREE.Mesh(viewGeometry, viewMaterial);
      view.matrixAutoUpdate = false; view.matrix.copy(mesh.matrixWorld); view.frustumCulled = false;
      scene.add(view); sources.push({ view, byFeature });
    });
    const camera = new THREE.OrthographicCamera();
    const manifest = {};
    let tileIndex = 0;
    for (const building of buildings) {
      for (const { view, byFeature } of sources) {
        const indices = byFeature.get(building.featureId) || [];
        view.visible = indices.length > 0;
        view.geometry.index.array.set(indices);
        view.geometry.index.clearUpdateRanges();
        view.geometry.index.addUpdateRange(0, indices.length);
        view.geometry.index.needsUpdate = true;
        view.geometry.setDrawRange(0, indices.length);
      }
      const shape = rectangle(building);
      const { x, z, ux, uz, vx, vz, width, depth, height, base } = shape;
      const u = new THREE.Vector3(ux, 0, uz), v = new THREE.Vector3(vx, 0, vz), up = new THREE.Vector3(0, 1, 0);
      const faces = [{ center: new THREE.Vector3(x, base + height, z), horizontal: u, vertical: v,
        outward: up, width, height: depth }];
      for (const sign of [-1, 1]) {
        faces.push({ center: new THREE.Vector3(x + vx * sign * depth / 2, base + height / 2, z + vz * sign * depth / 2),
          horizontal: u, vertical: up, outward: v.clone().multiplyScalar(sign), width, height });
        faces.push({ center: new THREE.Vector3(x + ux * sign * width / 2, base + height / 2, z + uz * sign * width / 2),
          horizontal: v, vertical: up, outward: u.clone().multiplyScalar(sign), width: depth, height });
      }
      const rectangles = [];
      for (const face of faces) {
        const distance = Math.max(width, depth, height) + 10;
        camera.left = -face.width / 2; camera.right = face.width / 2;
        camera.top = face.height / 2; camera.bottom = -face.height / 2;
        camera.near = .01; camera.far = distance * 3;
        camera.position.copy(face.center).addScaledVector(face.outward, distance);
        camera.up.copy(face.vertical); camera.lookAt(face.center); camera.updateProjectionMatrix();
        renderer.render(scene, camera);
        const mirror = new THREE.Vector3().crossVectors(face.vertical, face.outward).dot(face.horizontal) < 0;
        tileContext.setTransform(mirror ? -1 : 1, 0, 0, 1, mirror ? inner : 0, 0);
        tileContext.drawImage(renderer.domElement, 0, 0); tileContext.resetTransform();
        const tx = tileIndex % columns * tileSize;
        const ty = Math.floor(tileIndex / columns) * tileSize;
        context.drawImage(tile, tx + padding, ty + padding);
        // Extrude boundary texels into the gutter to avoid neighboring photos
        // leaking through bilinear filtering at a panel's edge.
        context.imageSmoothingEnabled = false;
        context.drawImage(tile, 0, 0, inner, 1, tx + padding, ty, inner, padding);
        context.drawImage(tile, 0, inner - 1, inner, 1, tx + padding, ty + tileSize - padding, inner, padding);
        context.drawImage(tile, 0, 0, 1, inner, tx, ty + padding, padding, inner);
        context.drawImage(tile, inner - 1, 0, 1, inner, tx + tileSize - padding, ty + padding, padding, inner);
        for (const sx of [0, inner - 1]) for (const sy of [0, inner - 1]) {
          context.drawImage(tile, sx, sy, 1, 1, tx + (sx ? tileSize - padding : 0),
            ty + (sy ? tileSize - padding : 0), padding, padding);
        }
        // flipY=false: map PlaneGeometry UV.y=1 to the image's top row.
        rectangles.push([(tx + padding + .5) / atlasSize, (ty + tileSize - padding - .5) / atlasSize,
          (inner - 1) / atlasSize, -(inner - 1) / atlasSize]);
        tileIndex++;
      }
      manifest[building.id] = { shape, rectangles };
      if (Object.keys(manifest).length % 100 === 0) console.log(`Baked ${Object.keys(manifest).length}/${buildings.length} buildings`);
    }
    const jpeg = atlas.toDataURL('image/jpeg', .92).split(',')[1];
    renderer.dispose();
    return { jpeg, manifest, atlasSize, tileSize, padding, tileCount: tileIndex };
  }, source);
  if (errors.length) throw new Error(errors.join('\n'));
  const jpeg = Buffer.from(baked.jpeg, 'base64'); delete baked.jpeg;
  await mkdir(output, { recursive: true });
  await writeFile(path.join(output, 'atlas.jpg'), jpeg);
  await writeFile(path.join(output, 'faces.json'), JSON.stringify({ version: 1, stageId, sourceSha256,
    atlasSha256: createHash('sha256').update(jpeg).digest('hex'), ...baked }) + '\n');
  console.log(`Saved ${baked.tileCount} faces, ${baked.atlasSize}x${baked.atlasSize}, ${jpeg.length} JPEG bytes in ${output}`);
} finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
