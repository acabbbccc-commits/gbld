// Real built-game checks: GPU pixels vs atlas, pooled UVs, disposal, fallback.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer';
import { GLB_COLLAPSE_TEXTURE_SOURCES } from '../src/glbCollapseTextureAssets.js';

const root = path.resolve('dist'), output = path.resolve('investigations/glb-five-panel-collapse');
const stageId = process.argv[2] || 'shibuya';
if (!Object.hasOwn(GLB_COLLAPSE_TEXTURE_SOURCES, stageId)) throw new Error(`Unsupported stage: ${stageId}`);
const assetsUrl = GLB_COLLAPSE_TEXTURE_SOURCES[stageId].assetsUrl;
const prefix = stageId === 'shibuya' ? 'patch9' : `patch9-${stageId}`;
await mkdir(output, { recursive: true });
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    if (pathname === '/favicon.ico') { response.writeHead(204).end(); return; }
    const filename = pathname === '/__three.js' ? path.resolve('node_modules/three/build/three.module.js')
      : path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (pathname !== '/__three.js' && path.relative(root, filename).startsWith('..')) { response.writeHead(403).end(); return; }
    response.setHeader('Content-Type', filename.endsWith('.js') ? 'text/javascript' : filename.endsWith('.json')
      ? 'application/json' : filename.endsWith('.html') ? 'text/html' : filename.endsWith('.jpg') ? 'image/jpeg' : 'application/octet-stream');
    response.end(await readFile(filename));
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/?test&textureProfile=none`;
let browser;
try {
  browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 800 });
  const errors = [], warnings = [], atlasRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'warn') warnings.push(message.text()); });
  page.on('request', request => { if (request.url().endsWith('/atlas.jpg')) atlasRequests.push(request.url()); });
  await page.evaluateOnNewDocument(() => { window.requestAnimationFrame = () => 0; });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.game && !document.querySelector('[data-difficulty="easy"]').disabled,
    { timeout: 120000, polling: 100 });
  console.log('Checking photographic GPU pixels, pooled UVs and all GLB routes.');
  assert.equal(atlasRequests.length, 0, 'JSON must not load the optional atlas');
  const checks = await page.evaluate(async ({ stageId, assetsUrl }) => {
    const THREE = await import('/__three.js');
    const game = window.game;
    const ensure = (condition, message) => { if (!condition) throw new Error(message); };
    game._selectStageRoute(stageId, null, true, 'glb'); await game.stage.ready;
    const stage = game.stage, state = stage.patch7Collapse, photo = state.patch9;
    ensure(photo && state.material.map === photo.texture, 'Photo patch not installed when map became ready');
    ensure(photo.atlasBytes === 67108864 && photo.rectangles.array.byteLength === 5120, 'Photo memory budget changed');
    ensure(!photo.texture.generateMipmaps && !state.material.transparent && !state.mesh.castShadow, 'Expensive photo effects enabled');
    const data = await (await fetch(assetsUrl + 'faces.json')).json();
    const expected = new Map([...state.shapes].map(([id, shape]) => [shape, data.manifest[id].rectangles]));
    const target = stage._buildingBounds.find(building => {
      const shape = state.shapes.get(building.id); return shape.height > 20 && shape.width > 10 && shape.depth > 10;
    });
    const shape = state.shapes.get(target.id);
    stage._damageGlbBuildings(new Set([target.featureId]), new THREE.Vector3(shape.x, 5, shape.z), 999);
    ensure(state.activeCount === 1 && state.mesh.count === 5, 'Photo replacement changed gameplay death');
    // Render the shipped mesh/shader into sRGB and compare to the expected
    // image region. This catches global UVs, vertical flips and stale slots.
    const isolated = new THREE.Scene(); isolated.add(state.mesh);
    const renderTarget = new THREE.WebGLRenderTarget(60, 60);
    renderTarget.texture.colorSpace = THREE.SRGBColorSpace;
    const camera = new THREE.OrthographicCamera(), matrix = new THREE.Matrix4();
    const center = new THREE.Vector3(), horizontal = new THREE.Vector3(), vertical = new THREE.Vector3(), normal = new THREE.Vector3();
    const pixels = new Uint8Array(60 * 60 * 4);
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 4096;
    const context = canvas.getContext('2d'); context.drawImage(photo.texture.image, 0, 0);
    const atlas = context.getImageData(0, 0, 4096, 4096).data;
    const srgbToLinear = x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4;
    const linearToSrgb = x => x <= .0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - .055;
    const savedMatrices = state.mesh.instanceMatrix.array.slice(0, 80);
    const savedRects = photo.rectangles.array.slice(0, 20);
    const pixelChecks = [];
    for (const panel of [0, 1, 2, 3, 4]) {
      matrix.fromArray(savedMatrices, panel * 16);
      state.mesh.setMatrixAt(0, matrix); state.mesh.instanceMatrix.needsUpdate = true;
      const rect = expected.get(shape)[panel]; photo.rectangles.array.set(rect, 0); photo.rectangles.needsUpdate = true;
      state.mesh.count = 1;
      center.setFromMatrixPosition(matrix);
      horizontal.setFromMatrixColumn(matrix, 0); vertical.setFromMatrixColumn(matrix, 1);
      const width = horizontal.length(), height = vertical.length();
      horizontal.normalize(); vertical.normalize(); normal.crossVectors(horizontal, vertical);
      camera.left = -width / 2; camera.right = width / 2; camera.top = height / 2; camera.bottom = -height / 2;
      camera.near = .01; camera.far = 1000; camera.up.copy(vertical);
      camera.position.copy(center).addScaledVector(normal, 100); camera.lookAt(center); camera.updateProjectionMatrix();
      game.renderer.setRenderTarget(renderTarget); game.renderer.render(isolated, camera);
      game.renderer.readRenderTargetPixels(renderTarget, 0, 0, 60, 60, pixels);
      let totalError = 0, samples = 0, low = 255, high = 0;
      for (let y = 5; y < 55; y += 3) for (let x = 5; x < 55; x += 3) {
        const u = rect[0] + (x + .5) / 60 * rect[2], v = rect[1] + (y + .5) / 60 * rect[3];
        const sx = u * 4096 - .5, sy = v * 4096 - .5;
        const ix = Math.floor(sx), iy = Math.floor(sy), fx = sx - ix, fy = sy - iy;
        for (let c = 0; c < 3; c++) {
          const value = linearToSrgb([0, 1, 2, 3].reduce((sum, k) => {
            const dx = k % 2, dy = Math.floor(k / 2);
            return sum + srgbToLinear(atlas[((iy + dy) * 4096 + ix + dx) * 4 + c] / 255)
              * (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy);
          }, 0)) * 255;
          const actual = pixels[(y * 60 + x) * 4 + c];
          totalError += Math.abs(actual - value); samples++; low = Math.min(low, actual); high = Math.max(high, actual);
        }
      }
      const meanError = totalError / samples;
      ensure(meanError < 5, `Face ${panel} GPU pixels do not match its photo: ${meanError}`);
      ensure(high - low > 12, `Face ${panel} rendered as a flat color`);
      pixelChecks.push({ panel, meanError, pixelRange: high - low });
    }
    game.renderer.setRenderTarget(null); renderTarget.dispose();
    state.mesh.instanceMatrix.array.set(savedMatrices); photo.rectangles.array.set(savedRects);
    state.mesh.count = 5; state.commit(); game.scene.add(state.mesh);
    state.update(.08);
    const span = Math.max(shape.width, shape.depth, shape.height);
    const displayCamera = game.camera.clone();
    displayCamera.position.set(shape.x + span * 1.6, shape.base + span * 1.15, shape.z + span * 1.6);
    displayCamera.lookAt(shape.x, shape.base + shape.height * .5, shape.z);
    isolated.add(state.mesh); isolated.background = new THREE.Color(0x1c2632);
    game.renderer.render(isolated, displayCamera);
    ensure(game.renderer.info.render.calls === 1 && game.renderer.info.render.triangles === 10, 'Photo panels added draw calls or triangles');
    const image = game.renderer.domElement.toDataURL('image/png'); game.scene.add(state.mesh);
    const validateSlots = () => {
      for (let i = 0; i < state.activeCount; i++) {
        const faces = expected.get(state.slots[i].shape);
        ensure(faces, 'Slot lost original building');
        for (let panel = 0; panel < 5; panel++) for (let c = 0; c < 4; c++) {
          ensure(Math.abs(photo.rectangles.array[(i * 5 + panel) * 4 + c] - faces[panel][c]) < 1e-7,
            'Photo UV belongs to another face/building after pool update');
        }
      }
    };
    const next = stage._buildingBounds[0];
    state.update(.42); stage._damageGlbBuildings(new Set([next.featureId]), new THREE.Vector3(), 999);
    state.update(.3); ensure(state.activeCount === 1, 'Staggered collapse did not compact'); validateSlots();
    state.clear();
    const batch = stage._buildingBounds.slice(0, 100);
    stage._damageGlbBuildings(new Set(batch.map(building => building.featureId)), new THREE.Vector3(), 999);
    ensure(state.activeCount === 64 && state.mesh.count === 320, 'Texture patch removed pool limit'); validateSlots();
    state.update(.1); validateSlots();
    ensure(game.effects.particles.length === 0, 'Texture patch restored particles');
    state.update(.65); ensure(state.activeCount === 0, 'Photo panels survived .75 seconds');
    let textureDisposed = false; photo.texture.addEventListener('dispose', () => textureDisposed = true);
    game._selectStageRoute('shibuya', null, true, 'json'); await game.stage.ready;
    ensure(textureDisposed && !state.mesh.parent && !game.stage.patch9Lease, 'Photo atlas leaked into JSON');
    game._selectStageRoute(stageId, null, true, 'glb'); await game.stage.ready;
    const routeChecks = [];
    for (const route of game.stageDefinition.routes) {
      game._selectStageRoute(game.stageDefinition.id, route.id, true, 'glb'); await game.stage.ready;
      ensure(game.stage.patch7Collapse.patch9, 'Photo patch missing after route change');
      routeChecks.push({ routeId: route.id, readyBuildings: game.stage.patch7Collapse.shapes.size });
    }
    game.patch4ModeSelect.value = 'on'; game.patch4ModeSelect.dispatchEvent(new Event('change')); await game.stage.ready;
    const night = game.stage.patch7Collapse, building = game.stage._buildingBounds[0], s = night.shapes.get(building.id);
    game.stage._damageGlbBuildings(new Set([building.featureId]), new THREE.Vector3(), 999); night.update(.08);
    game.camera.position.set(s.x + 20, s.base + 15, s.z + 20); game.camera.lookAt(s.x, s.base + s.height * .5, s.z);
    game.renderer.render(game.scene, game.camera);
    const nightImage = game.renderer.domElement.toDataURL('image/png');
    ensure(night.material.map && !night.material.transparent, 'Night mode lost opaque photos');
    const age = night.slots[0].elapsed; game.state = 'paused'; game._animate();
    ensure(night.slots[0].elapsed === age, 'Pause advanced photo effect');
    game.state = 'gameover'; game._showResults(false); ensure(night.activeCount === 0, 'Results left photo effect behind');
    game.state = 'start';
    // Switching cities must release the old atlas and select the other city's
    // photographs even when feature IDs overlap between their source GLBs.
    let nightDisposed = false;
    night.patch9.texture.addEventListener('dispose', () => nightDisposed = true);
    const otherStageId = stageId === 'shibuya' ? 'shinjuku' : 'shibuya';
    game._selectStageRoute(otherStageId, null, true, 'glb'); await game.stage.ready;
    const otherPhoto = game.stage.patch7Collapse.patch9;
    ensure(nightDisposed && otherPhoto && otherPhoto.texture !== night.patch9.texture,
      'City switch retained the old city atlas');
    const otherSource = otherPhoto.sourceSha256;
    game._selectStageRoute(stageId, null, true, 'glb'); await game.stage.ready;
    ensure(game.stage.patch7Collapse.patch9?.sourceSha256 === photo.sourceSha256
      && otherSource !== photo.sourceSha256, 'City switch lost the correct photographs');
    return { stageId, buildingId: target.id, tileSize: data.tileSize, pixelChecks, uvCompaction: true, overflowPhotos: true, noParticles: true,
      drawCalls: 1, triangles: 10, atlasBytes: photo.atlasBytes, uvBytes: photo.rectangles.array.byteLength,
      textureDisposed, citySwitch: true, routeChecks, image, nightImage };
  }, { stageId, assetsUrl });
  await writeFile(path.join(output, `${prefix}-panels.png`), Buffer.from(checks.image.split(',')[1], 'base64')); delete checks.image;
  await writeFile(path.join(output, `${prefix}-night.png`), Buffer.from(checks.nightImage.split(',')[1], 'base64')); delete checks.nightImage;
  assert.deepEqual(errors, []); assert.deepEqual(warnings.filter(text => text.includes('[Patch9]')), []);
  console.log('Photo rendering passed; checking missing/corrupt asset fallbacks.');
  // A missing/corrupt atlas must not prevent play or partially install a shader.
  const fallbacks = [];
  for (const fault of ['missing-atlas', 'invalid-manifest', 'wrong-city', 'shape-mismatch']) {
    const fallbackPage = await browser.newPage(); await fallbackPage.setRequestInterception(true);
    const fallbackWarnings = [];
    fallbackPage.on('console', message => { if (message.type() === 'warn') fallbackWarnings.push(message.text()); });
    fallbackPage.on('request', async request => {
      if (fault === 'missing-atlas' && request.url().endsWith('/atlas.jpg')) request.respond({ status: 404, body: 'missing' });
      else if (fault === 'invalid-manifest' && request.url().endsWith('/faces.json')) request.respond({ status: 200, contentType: 'application/json', body: '{"version":999}' });
      else if (fault === 'wrong-city' && request.url().endsWith('/faces.json')) {
        const wrong = JSON.parse(await readFile(path.resolve(root, assetsUrl, 'faces.json'), 'utf8'));
        wrong.stageId = 'wrong-city';
        request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(wrong) });
      }
      else if (fault === 'shape-mismatch' && request.url().endsWith('/faces.json')) {
        const wrong = JSON.parse(await readFile(path.resolve(root, assetsUrl, 'faces.json'), 'utf8'));
        for (const source of Object.values(wrong.manifest)) delete source.shape.width;
        request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(wrong) });
      }
      else request.continue();
    });
    await fallbackPage.evaluateOnNewDocument(() => { window.requestAnimationFrame = () => 0; });
    await fallbackPage.goto(url); await fallbackPage.waitForFunction(() => window.game && !document.querySelector('[data-difficulty="easy"]').disabled,
      { timeout: 120000, polling: 100 });
    const fallback = await fallbackPage.evaluate(async stageId => {
      const game = window.game; game._selectStageRoute(stageId, null, true, 'glb'); await game.stage.ready;
      const stage = game.stage, state = stage.patch7Collapse, building = stage._buildingBounds[0];
      stage._damageGlbBuildings(new Set([building.featureId]), game.camera.position.clone(), 999);
      return { gray: state.material.map === null && !state.patch9, panels: state.mesh.count,
        released: stage.patch9Lease === null, enabled: !document.querySelector('[data-difficulty="easy"]').disabled };
    }, stageId);
    assert.deepEqual(fallback, { gray: true, panels: 5, released: true, enabled: true });
    assert.equal(fallbackWarnings.filter(text => text.includes('[Patch9]')).length, 1);
    fallbacks.push({ fault, ...fallback }); await fallbackPage.close();
  }
  const cancelPage = await browser.newPage(); await cancelPage.setRequestInterception(true);
  let pendingAtlas;
  const atlasHeld = new Promise(resolve => {
    cancelPage.on('request', request => {
      if (request.url().endsWith('/atlas.jpg')) { pendingAtlas = request; resolve(); }
      else request.continue();
    });
  });
  await cancelPage.evaluateOnNewDocument(() => { window.requestAnimationFrame = () => 0; });
  await cancelPage.goto(url);
  await cancelPage.waitForFunction(() => window.game && !document.querySelector('[data-difficulty="easy"]').disabled,
    { timeout: 120000, polling: 100 });
  const oldReady = cancelPage.evaluate(async stageId => {
    const game = window.game; game._selectStageRoute(stageId, null, true, 'glb');
    window.oldPhotoStage = game.stage; await window.oldPhotoStage.ready;
    return !window.oldPhotoState.patch9;
  }, stageId);
  await atlasHeld;
  await cancelPage.evaluate(async () => {
    const game = window.game, old = window.oldPhotoStage;
    window.oldPhotoState = old.patch7Collapse;
    const proto = old.buildings.find(mesh => mesh.material.map).material.map.constructor.prototype;
    const dispose = proto.dispose;
    window.cancelledAtlasDisposals = 0;
    proto.dispose = function () {
      if (this.image?.src?.endsWith('/atlas.jpg')) window.cancelledAtlasDisposals++;
      return dispose.call(this);
    };
    game._selectStageRoute('shibuya', null, true, 'json'); await game.stage.ready;
  });
  await pendingAtlas.respond({ status: 200, contentType: 'image/jpeg', body: await readFile(path.resolve(root, assetsUrl, 'atlas.jpg')) });
  assert.equal(await oldReady, true, 'Late image was installed on a disposed stage');
  const cancelled = await cancelPage.evaluate(() => ({
    disposed: window.cancelledAtlasDisposals, json: window.game.stage.config.mapType === 'json',
    leaseReleased: window.oldPhotoStage.patch9Lease === null,
  }));
  assert.deepEqual(cancelled, { disposed: 1, json: true, leaseReleased: true });
  await cancelPage.close();
  const result = { checkedAt: new Date().toISOString(), checks, fallbacks, cancelled, browserErrors: errors };
  await writeFile(path.join(output, `${prefix}-verification.json`), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
  console.log('PASS: photographic GPU pixels, fixed pool, one draw call, routes, night, disposal and gray fallback.');
} finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
