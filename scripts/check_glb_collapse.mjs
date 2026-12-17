// Run against a freshly built dist. Exercises real GLB damage and GPU drawing.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer';

const root = path.resolve('dist');
const output = path.resolve('investigations/glb-five-panel-collapse');
const grayExpected = process.argv.includes('--expect-gray');
const outputPrefix = grayExpected ? 'patch9-rollback' : 'patch7';
await mkdir(output, { recursive: true });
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
  await page.setViewport({ width: 1280, height: 800 });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.evaluateOnNewDocument(() => { window.requestAnimationFrame = () => 0; });
  await page.goto(`http://127.0.0.1:${server.address().port}/?test&textureProfile=none`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.game && !document.querySelector('[data-difficulty="easy"]').disabled,
    { timeout: 120000, polling: 100 });
  assert.equal(await page.evaluate(() => Boolean(window.game.stage.patch7Collapse)), false, 'JSON must not install collapse panels');
  await page.evaluate(async () => {
    const game = window.game;
    game._selectStageRoute(game.stageDefinition.id, game.routeDefinition.id, true, 'glb');
    await game.stage.ready;
  });
  console.log('Real GLB ready; checking gun fire, triangle removal, collision and animation.');
  if (grayExpected) assert.equal(await page.evaluate(() => Boolean(window.game.stage.patch7Collapse.patch9)), false,
    'Removing the Patch9 import must restore gray panels');
  const checks = await page.evaluate(() => {
    const game = window.game, stage = game.stage, state = stage.patch7Collapse;
    const ensure = (condition, message) => { if (!condition) throw new Error(message); };
    ensure(state?.activeCount === 0 && state.mesh.count === 0 && !state.mesh.visible, 'Loading emitted a collapse');
    ensure(state.shapes.size === stage._buildingBounds.length, 'Prepared building descriptors missing');
    ensure(state.capacity === 64 && state.mesh.instanceMatrix.array.byteLength === 20480, 'Pool must have bounded storage');
    ensure(!state.material.transparent && !state.mesh.castShadow, 'Opaque, shadow-free panels required');
    ensure(state.patch9 ? state.material.map === state.patch9.texture : !state.material.map,
      'Collapse texture does not match the active optional patch');
    ensure(!stage.buildings.includes(state.mesh) && !stage._glbCollisionMeshes.includes(state.mesh), 'Effect became a collider');
    const geometries = stage.buildings.map(mesh => ({ mesh, geometry: mesh.geometry, index: mesh.geometry.index,
      attributes: { ...mesh.geometry.attributes }, material: mesh.material }));
    const featureAt = hit => hit && Math.round(stage._featureIds(hit.object).getX(hit.face.a));
    const ray = game.player.raycaster;
    let hit;
    for (const building of stage._buildingBounds) {
      const shape = state.shapes.get(building.id);
      ray.set(game.camera.position.clone().set(shape.x, building.roofY + 20, shape.z), game.camera.position.clone().set(0, -1, 0));
      const candidate = stage.raycastBuilding(ray, 200);
      if (featureAt(candidate) === building.featureId) { hit = candidate; break; }
    }
    ensure(hit, 'Could not find a real roof hit');
    const featureId = featureAt(hit), id = `glb-building-${featureId}`;
    const shape = state.shapes.get(id);
    const beforeBuildings = stage._buildingBounds.length;
    const activeTriangles = () => stage.buildings.reduce((sum, mesh) => sum + mesh.geometry.groups.reduce((n, group) => n + group.count / 3, 0), 0);
    const trianglesBefore = activeTriangles();
    const lowDamage = stage.damageBuildingAt(ray, hit, 1);
    ensure(lowDamage.hit && !lowDamage.destroyed && state.activeCount === 0, 'Nonlethal hit started a collapse');
    const originalPropDamage = stage.damageAt, originalEnemyRaycast = game.enemyManager.raycastEnemy;
    stage.damageAt = () => null; game.enemyManager.raycastEnemy = () => null;
    try {
      for (let shot = 0; shot < 6; shot++) game._handleShoot();
    } finally { stage.damageAt = originalPropDamage; game.enemyManager.raycastEnemy = originalEnemyRaycast; }
    ensure(stage._buildingBounds.length === beforeBuildings - 1 && state.activeCount === 1, 'Gun destruction did not emit exactly one collapse');
    ensure(activeTriangles() < trianglesBefore, 'Building triangles remain visible');
    ensure(!stage._glbCollisionMeshes.some(collider => collider.userData.buildingId === id), 'Destroyed collider remains');
    ensure([...stage._buildingCells.values()].every(cell => cell.every(collider => collider.userData.buildingId !== id)), 'Destroyed building remains in cells');
    ensure(featureAt(stage.raycastBuilding(ray, 200)) !== featureId, 'Removed triangles still block shooting');
    ensure(stage.damageBuildingAt(ray, hit, 999) === null && state.activeCount === 1, 'Repeated death spawned another effect');
    for (const previous of geometries) {
      ensure(previous.mesh.geometry === previous.geometry && previous.mesh.geometry.index === previous.index, 'Destruction cloned/replaced city geometry');
      ensure(previous.mesh.material === previous.material, 'City material replaced');
      for (const [name, attribute] of Object.entries(previous.attributes)) ensure(previous.mesh.geometry.attributes[name] === attribute, 'City vertex attribute replaced');
    }
    const matrix = state.matrix.clone(), point = state.position.clone();
    state.mesh.getMatrixAt(0, matrix); point.setFromMatrixPosition(matrix);
    const roofStart = point.y;
    const initialRoofMatrix = [...matrix.elements];
    const launchVelocities = state.slots[0].panels.map(panel => panel.velocity.toArray());
    ensure(launchVelocities.every(([x, y, z]) => Math.abs(x) <= 5 && y >= 3 && y <= 11 && Math.abs(z) <= 5), 'Old reference launch range not retained');
    state.update(.06);
    state.mesh.getMatrixAt(0, matrix); point.setFromMatrixPosition(matrix);
    ensure(point.y > roofStart, 'Panel did not initially toss upward like the old version');
    const roofEarly = point.y;
    state.update(.315);
    state.mesh.getMatrixAt(0, matrix); point.setFromMatrixPosition(matrix);
    ensure(point.y < roofStart, 'Gravity did not bring the panel below its starting height');
    const roofMid = point.y;
    ensure(matrix.elements.slice(0, 12).some((value, i) => Math.abs(value - initialRoofMatrix[i]) > .01), 'Panel did not tumble');
    const midpointMatrix = [...matrix.elements];
    // Revisit the same age with a different frame partition. Motion must depend
    // on elapsed time, rather than frame count or fresh per-frame randomness.
    state.slots[0].elapsed = 0; state.update(.125); state.update(.25);
    state.mesh.getMatrixAt(0, matrix);
    ensure(matrix.elements.every((value, i) => Math.abs(value - midpointMatrix[i]) < .00001), 'Panel trajectory changed with frame rate');
    state.update(.375);
    ensure(state.activeCount === 0 && state.mesh.count === 0 && !state.mesh.visible, 'Collapse must disappear at .75 seconds');
    // Temporary damage values make one real rocket destroy several real buildings.
    for (const building of stage._buildingBounds) building.hp = 1;
    const target = stage._buildingBounds[0], targetShape = state.shapes.get(target.id);
    const impact = game.camera.position.clone().set(targetShape.x, targetShape.base + 5, targetShape.z);
    const beforeRocket = stage._buildingBounds.length;
    game._detonateMissile({ mesh: new game.player.mesh.constructor() }, impact);
    const rocketDestroyed = beforeRocket - stage._buildingBounds.length;
    ensure(rocketDestroyed > 1 && state.activeCount === rocketDestroyed, 'Rocket did not emit one five-panel collapse per destroyed building');
    ensure(game.effects.particles.length === 0, 'Particles reintroduced');
    // Check all active triangle IDs, groups and draw ranges after multiple removals.
    const survivingIds = new Set(stage._buildingBounds.map(building => building.featureId));
    for (const mesh of stage.buildings) {
      const geometry = mesh.geometry, ids = stage._featureIds(mesh);
      ensure(geometry.groups.reduce((sum, group) => sum + group.count, 0) === geometry.drawRange.count, 'Groups disagree with draw range');
      for (const group of geometry.groups) for (let i = group.start; i < group.start + group.count; i += 3) {
        ensure(survivingIds.has(Math.round(ids.getX(geometry.index.getX(i)))), 'Removed feature was resurrected by compaction');
      }
    }
    const elapsed = state.slots[0].elapsed;
    const previousState = game.state;
    game.state = 'paused'; game._animate();
    ensure(state.slots[0].elapsed === elapsed, 'Pause advanced collapse');
    game.state = 'playing'; game.effects.hitStopTimer = 1; game._update(.05);
    ensure(state.slots[0].elapsed > elapsed, 'Game effect clock did not advance collapse during hit stop');
    game.state = previousState;
    state.clear();
    // Exercise pool overflow with real building deletion, and direct removal
    // used by Patch1 must not produce effects.
    const direct = stage._buildingBounds[0];
    stage._destroyGlbBuildings(new Set([direct.featureId]), impact);
    ensure(state.activeCount === 0, 'Direct load-time removal emitted effects');
    const many = stage._buildingBounds.slice(0, 100);
    const damageStart = performance.now();
    const results = stage._damageGlbBuildings(new Set(many.map(building => building.featureId)), impact, 999);
    const batchCpuMs = performance.now() - damageStart;
    ensure(results.length === 100 && state.activeCount === 64 && state.mesh.count === 320, 'Burst exceeded fixed pool or lost gameplay damage');
    ensure(new Set(state.slots.slice(0, 64).map(slot => slot.order)).size === 64, 'Pool did not recycle oldest emissions');
    state.update(.75);
    ensure(state.activeCount === 0, 'Large burst did not expire');
    // A staggered pair exercises swap/removal without advancing an active
    // building twice or changing the other building's animation age.
    let next = stage._buildingBounds[0];
    stage._damageGlbBuildings(new Set([next.featureId]), impact, 999); state.update(.5);
    next = stage._buildingBounds.find(building => building.roofY - building.minY > 20);
    stage._damageGlbBuildings(new Set([next.featureId]), impact, 999);
    state.update(.3);
    ensure(state.activeCount === 1 && Math.abs(state.slots[0].elapsed - .3) < 1e-9, 'Pool compaction changed elapsed time');
    // Isolate just the actual shipped mesh using the existing Scene constructor.
    const isolated = new game.scene.constructor();
    isolated.add(state.mesh);
    const camera = game.camera.clone();
    const display = state.slots[0].shape;
    const span = Math.max(display.width, display.depth, display.height);
    camera.position.set(display.x + span * 1.8, display.base + span * 1.4, display.z + span * 1.8);
    camera.lookAt(display.x, display.base + display.height * .25, display.z);
    game.renderer.render(isolated, camera);
    const drawCalls = game.renderer.info.render.calls, triangles = game.renderer.info.render.triangles;
    ensure(drawCalls === 1 && triangles === 10, 'Collapse rendering is not a single draw call');
    const panelImage = game.renderer.domElement.toDataURL('image/png');
    game.scene.add(state.mesh);
    state.clear();
    game._damageProbe = { featureId, shape, roofStart, roofEarly, roofMid, launchVelocities, frameRateIndependent: true,
      rocketDestroyed, batchCpuMs, drawCalls, triangles,
      capacity: state.capacity, poolBytes: state.mesh.instanceMatrix.array.byteLength, panelImage };
    return game._damageProbe;
  });
  await writeFile(path.join(output, `${outputPrefix}-panels.png`), Buffer.from(checks.panelImage.split(',')[1], 'base64'));
  delete checks.panelImage;
  console.log('Checking night mode, cleanup, JSON isolation and fresh GLB reload.');
  const lifecycle = await page.evaluate(async () => {
    const game = window.game, old = game.stage.patch7Collapse;
    const ensure = (condition, message) => { if (!condition) throw new Error(message); };
    let instancesDisposed = false, geometryDisposed = false, materialDisposed = false;
    old.mesh.addEventListener('dispose', () => instancesDisposed = true);
    old.geometry.addEventListener('dispose', () => geometryDisposed = true);
    old.material.addEventListener('dispose', () => materialDisposed = true);
    game._selectStageRoute(game.stageDefinition.id, game.routeDefinition.id, true, 'json');
    await game.stage.ready;
    ensure(!old.mesh.parent && instancesDisposed && geometryDisposed && materialDisposed, 'GLB resource cleanup incomplete');
    ensure(!game.stage.patch7Collapse && !game.scene.getObjectByName('Patch7BuildingCollapse'), 'JSON inherited GLB effects');
    const city = game.stage._jsonCity, panel = city.panels.find(item => item.hp > 0);
    const before = city.remainingPanels;
    city.damageRadius(panel.box.getCenter(game.camera.position.clone()), .1, 999);
    ensure(city.remainingPanels < before && !game.stage.patch7Collapse, 'JSON destruction was changed');
    game._selectStageRoute(game.stageDefinition.id, game.routeDefinition.id, true, 'glb'); await game.stage.ready;
    ensure(game.stage._buildingBounds.length === 755 && game.stage.patch7Collapse.activeCount === 0, 'GLB state not restored');
    game.patch4ModeSelect.value = 'on'; game.patch4ModeSelect.dispatchEvent(new Event('change')); await game.stage.ready;
    const stage = game.stage, collapse = stage.patch7Collapse;
    const target = stage._buildingBounds[0], shape = collapse.shapes.get(target.id);
    stage._damageGlbBuildings(new Set([target.featureId]), game.camera.position.clone(), 999);
    collapse.update(.32);
    game.camera.position.set(shape.x + 16, shape.base + 12, shape.z + 16);
    game.camera.lookAt(shape.x, shape.base + shape.height * .25, shape.z);
    game.renderer.render(game.scene, game.camera);
    const nightImage = game.renderer.domElement.toDataURL('image/png');
    game.state = 'gameover'; game._showResults(false);
    ensure(collapse.activeCount === 0 && !collapse.mesh.visible, 'Results screen left a frozen collapse');
    return { instancesDisposed, geometryDisposed, materialDisposed, restoredBuildings: 755, nightImage };
  });
  await writeFile(path.join(output, `${outputPrefix}-night.png`), Buffer.from(lifecycle.nightImage.split(',')[1], 'base64'));
  delete lifecycle.nightImage;
  assert.deepEqual(errors, []);
  await writeFile(path.join(output, `${outputPrefix}-verification.json`), JSON.stringify({ checkedAt: new Date().toISOString(),
    grayExpected, checks, lifecycle, browserErrors: errors }, null, 2) + '\n');
  console.log(JSON.stringify({ checks, lifecycle }, null, 2));
  console.log('PASS: GLB gun/rocket collapse, no particles, bounded pool, collision removal, preserved buffers, pause/hit-stop, cleanup, JSON and night mode.');
} finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
