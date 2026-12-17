import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer';

const root = path.resolve('dist');
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    if (pathname === '/favicon.ico') { response.writeHead(204).end(); return; }
    const filename = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (path.relative(root, filename).startsWith('..')) { response.writeHead(403).end(); return; }
    response.setHeader('Content-Type', filename.endsWith('.js') ? 'text/javascript' : filename.endsWith('.json') ? 'application/json' : filename.endsWith('.html') ? 'text/html' : 'application/octet-stream');
    response.end(await readFile(filename));
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 640, height: 400 });
  // Keep geometry/state tests independent of software rasterizer frame rate.
  // Native-browser visual/play checks cover the running animation separately.
  await page.evaluateOnNewDocument(() => { window.requestAnimationFrame = () => 0; });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('requestfailed', request => errors.push(request.url() + ': ' + request.failure()?.errorText));
  await page.goto(`http://127.0.0.1:${server.address().port}/?test`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  const ready = () => page.waitForFunction(() => window.game && !document.querySelector('[data-difficulty="easy"]').disabled, { timeout: 120000, polling: 100 });
  await ready();
  console.log('Default GLB city loaded.');
  assert.equal(await page.$eval('#map-type-select', element => element.value), 'glb');
  assert.equal(await page.evaluate(() => window.game.stageConfig.mapType), 'glb');
  await page.select('#map-type-select', 'json');
  await ready();
  const jsonResult = await page.evaluate(() => {
    const game = window.game, stage = game.stage, city = stage._jsonCity;
    const ensure = (ok, message) => { if (!ok) throw new Error(message); };
    ensure(city.panels.length === 47161 && city.group.children.length === 2, 'Full JSON data must use two draw objects');
    const materials = city.mesh.material;
    ensure(Array.isArray(materials) && materials.length === 3, 'Original GLB materials missing');
    ensure(materials.filter(m => m.map?.image?.width > 0).length === 2, 'Building photo textures not loaded');
    const uv = city.mesh.geometry.attributes.uv;
    ensure(uv.count === city.mesh.geometry.attributes.position.count && uv.array.some(v => v !== 0), 'Original UVs missing');
    const verifyGroups = () => {
      const geometry = city.mesh.geometry;
      ensure(geometry.groups.reduce((sum, group) => sum + group.count, 0) === geometry.drawRange.count, 'Material groups do not cover surviving triangles');
      for (const group of geometry.groups) for (let i = group.start; i < group.start + group.count; i += 3) {
        const vertex = geometry.index.getX(i);
        const panel = city.panels[geometry.attributes._panel_id.getX(vertex)];
        ensure(panel.hp > 0 && panel.triangleMaterials[(vertex - panel.start) / 3] === group.materialIndex, 'Texture assigned to wrong surviving triangle');
      }
    };
    verifyGroups();
    ensure(stage._buildingBounds.length > 700, 'Full city missing');
    ensure(stage._buildingBounds.every(b => Math.abs(b.minY) < 0.001), 'JSON base not aligned');
    const initial = city.remainingPanels, frameGeometry = city.frames.geometry;
    // Cast real geometry from outside a panel, then damage its closest actual hit.
    const panel = city.panels.find(p => p.hp > 0 && p.box.max.y - p.box.min.y > 3);
    const positions = city.mesh.geometry.attributes.position;
    const a = game.camera.position.clone().fromBufferAttribute(positions, panel.start);
    const b = a.clone().fromBufferAttribute(positions, panel.start + 1);
    const c = a.clone().fromBufferAttribute(positions, panel.start + 2);
    const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    const center = a.clone().add(b).add(c).multiplyScalar(1 / 3);
    const ray = game.player.raycaster;
    ray.set(center.clone().addScaledVector(normal, 5), normal.clone().negate());
    city.group.updateMatrixWorld(true);
    const hit = stage.raycastBuilding(ray);
    ensure(hit, 'No raycast hit');
    const beforeIndices = city.mesh.geometry.drawRange.count;
    const result = stage.damageBuildingAt(ray, hit, 9999);
    ensure(result.destroyed && result.panelId, 'JSON hit must destroy one panel');
    ensure(city.remainingPanels === initial - 1, 'Other panels removed');
    ensure(city.mesh.geometry.drawRange.count < beforeIndices, 'Destroyed triangles still rendered');
    ensure(city.frames.geometry === frameGeometry && city.frames.visible, 'Frames not retained');
    ensure(stage._buildingBounds.length > 700, 'Partial destruction removed building bounds');
    const fresh = stage.raycastBuilding(ray);
    if (fresh) ensure(city.panels[city.mesh.geometry.attributes._panel_id.getX(fresh.face.a)].id !== result.panelId, 'Stale triangle mapping');
    const radiusBefore = city.remainingPanels;
    const damaged = stage.damageBuildingsInRadius(result.point, 3, 9999);
    ensure(damaged.length > 0 && city.remainingPanels < radiusBefore, 'Radius damage did not affect panels');
    verifyGroups();
    return { totalPanels: city.panels.length, intactBeforeShot: initial, panelHit: result.panelId, buildings: stage._buildingBounds.length, drawObjects: city.group.children.length };
  });
  const routes = await page.$$eval('#route-select option', options => options.map(o => o.value));
  const selections = [];
  for (const mode of ['glb', 'json']) {
    await page.select('#map-type-select', mode);
    await ready();
    console.log(`Switched to ${mode}.`);
    for (const route of routes) {
      await page.select('#route-select', route);
      await ready();
      const state = await page.evaluate(() => ({ mode: window.game.stageConfig.mapType, route: window.game.routeDefinition.id,
        buildings: window.game.stage._buildingBounds.length, json: Boolean(window.game.stage._jsonCity), props: window.game.stage.destructibles.length }));
      assert.equal(state.mode, mode);
      assert.equal(state.route, route);
      assert.equal(state.json, mode === 'json');
      assert.ok(state.buildings > 700);
      assert.equal(state.props, 480);
      selections.push(state);
    }
  }
  await page.click('[data-difficulty="easy"]');
  await page.waitForFunction(() => window.game.state === 'playing');
  await page.evaluate(() => window.game._pauseGame());
  assert.equal(await page.evaluate(() => window.game.state), 'paused');
  await page.evaluate(() => { window.game._resumeGame(); window.game._restartGame(); });
  await ready();
  assert.equal(await page.$eval('#map-type-select', e => e.value), 'json');
  assert.ok(await page.evaluate(() => window.game.stage._jsonCity.remainingPanels > 40000));
  // Rapid switching must not let a completed stale fetch append its old model.
  await page.select('#map-type-select', 'glb');
  await page.select('#map-type-select', 'json');
  await ready();
  await page.evaluate(async () => { await new Promise(resolve => setTimeout(resolve, 500)); });
  assert.equal(await page.evaluate(() => window.game.stageConfig.mapType), 'json');
  assert.deepEqual(errors, []);
  const report = { passed: true, defaultMode: 'json', jsonResult, selections, checks: ['embedded building images and original UVs loaded', 'material assignment retained after panel and radius destruction', 'panel raycast destruction, frame retention and radius damage', 'both formats on all 3 routes', 'start/pause/resume/title return with selection retained', 'rapid format switching'] };
  await writeFile('plateau_destruct_demo/game_map_formats_verification.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
} finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
