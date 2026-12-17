import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createServer } from 'vite';
import puppeteer from 'puppeteer';
import { extractGlbBuildingFootprints } from '../src/glbBuildingData.js';
import { parseRouteDataJson, createStageConfig } from '../src/stageData.js';

const output = new URL('../investigations/boss-routes/', import.meta.url);
await mkdir(output, { recursive: true });
const html = await readFile(new URL('../index4.html', import.meta.url), 'utf8');
const source = html.split('<script type="module">')[1].split('</script>')[0];
const constants = source.slice(source.indexOf('const ROUTE_HEIGHT'), source.indexOf('const scene ='));
let functions = source.slice(source.indexOf('function isCityCorridor'), source.indexOf('function clearRenderedRoutes'));
if (process.argv.includes('--diagnose')) {
  functions = functions.replace('const rawPath = await chooseRouteAnchors();',
    "console.log('outbound attempt', attempt); const rawPath = await chooseRouteAnchors();");
  functions = functions.replace('const rawPath = await chooseBossPath(start, incoming, avoided, strict);',
    "console.log('boss attempt', attempt, strict); const rawPath = await chooseBossPath(start, incoming, avoided, strict); console.log('boss raw points', rawPath.length);");
}
const api = new Function('THREE', 'extractGlbBuildingFootprints', constants + `
let buildingBounds = [], buildingCells = new Map(), worldBounds = null, safeAnchors = [];
const corridorCache = new Map();
` + functions + `
return { prepareBuildingData, createRoute, createBossRoute, makeCurve, curveIsClear,
  curveDoesNotRetrace, routeCells, overlapRatio, findClearPath,
  syntheticWorld() { buildingBounds = []; buildingCells = new Map(); corridorCache.clear();
    worldBounds = { minX: -20, maxX: 20, minZ: -20, maxZ: 20 };
    const original = isCityCorridor; isCityCorridor = () => true;
    return () => { isCityCorridor = original; }; },
};
`)(THREE, extractGlbBuildingFootprints);

// A synthetic crossroads verifies the weighted fallback prefers a detour to a
// reused road. The real-city check below also uses all original collision rules.
const restoreCorridor = api.syntheticWorld();
const avoided = new Set(Array.from({ length: 17 }, (_, i) => `${i - 8},0`));
const detour = api.findClearPath([-10, 0], [10, 0], new Set(), avoided);
assert(detour && detour.some(point => point[1] !== 0));
assert(!detour.some(([x, z]) => avoided.has(`${x},${z}`)));
restoreCorridor();

let routes;
if (process.argv.includes('--reuse-generated')) {
  routes = JSON.parse(await readFile(new URL('index4-routes.json', output), 'utf8')).routes;
} else {
  const buffer = await readFile(new URL('../shibuya.glb', import.meta.url));
  const loader = new GLTFLoader().register(() => ({ name: 'geometry-only-test',
    loadMaterial: () => Promise.resolve(new THREE.MeshBasicMaterial()) }));
  const gltf = await loader.parseAsync(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength), '');
  console.time('prepare city');
  api.prepareBuildingData(gltf.scene);
  console.timeEnd('prepare city');
  routes = [];
  const random = Math.random;
  let seed = 20261011;
  Math.random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  try {
    for (const stops of [0, 12]) {
      // Keep the geometric case identical when comparing only stop counts.
      seed = 20261011;
      console.time(`generate ${stops} stops`);
      const route = await api.createRoute(routes.length + 1, stops);
      console.timeEnd(`generate ${stops} stops`);
      assert(route, `Failed to generate real-city route with ${stops} stops`);
      const outbound = api.makeCurve(route.pathPoints), boss = api.makeCurve(route.bossRoute.pathPoints);
      assert(outbound.getLength() >= 900 && boss.getLength() >= 450);
      assert(api.curveIsClear(outbound) && api.curveIsClear(boss), 'Both rails must stay clear of the actual city');
      assert(api.curveDoesNotRetrace(outbound) && api.curveDoesNotRetrace(boss));
      assert.deepEqual(route.pathPoints.at(-1), route.bossRoute.pathPoints[0]);
      assert.equal(route.engagementStops.length, stops);
      assert(route.engagementStops.every(stop => stop.encounterType === 'wave'));
      assert(route.bossRoute.overlapRatio < 0.15, 'City boss rail should substantially avoid the outbound rail');
      assert(Math.abs(api.overlapRatio(boss, api.routeCells(outbound)) - route.bossRoute.overlapRatio) < 1e-10);
      for (const curve of [outbound, boss]) {
        for (let i = 0; i <= 3000; i++) {
          const y = curve.getPointAt(i / 3000).y;
          assert(y >= 2 - 1e-6 && y <= 15 + 1e-6, `Flight height outside 2–15 m: ${y}`);
        }
      }
      routes.push(route);
      await writeFile(new URL('index4-routes.json', output), JSON.stringify({ routes }, null, 2) + '\n');
      console.log(JSON.stringify({ stops, length: route.totalLength, bossLength: route.bossRoute.totalLength,
        overlap: route.bossRoute.overlapRatio, mode: route.bossRoute.avoidanceMode }));
    }
  } finally { Math.random = random; }
  await writeFile(new URL('index4-routes.json', output), JSON.stringify({ routes }, null, 2) + '\n');
}

const stageData = parseRouteDataJson({ routes });
assert.equal(stageData.routes.length, 2);
assert.equal(stageData.routes[0].engagements.length, 0);
assert.equal(stageData.routes[1].engagements.length, 12);
assert.deepEqual(createStageConfig(stageData, stageData.routes[0]).bossRoute, routes[0].bossRoute);
for (const invalid of [
  { pathPoints: [[0, 0, 0]] },
  { pathPoints: [[NaN, 0, 0], [1, 2, 3]] },
  { pathPoints: [[0, 0, 0], [1, 2, 3]] },
  { pathPoints: [routes[0].pathPoints.at(-1), routes[0].pathPoints.at(-1)] },
]) assert.equal(parseRouteDataJson({ routes: [{ ...routes[0], bossRoute: invalid }] }), null);
if (process.argv.includes('--generate-only')) process.exit(0);

const legacy = JSON.parse(await readFile(new URL('../route.json', import.meta.url), 'utf8')).routes[0];
const server = await createServer({ configFile: false, optimizeDeps: { entries: ['src/main.js', 'index4.html'] },
  server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;
try {
  browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setRequestInterception(true);
  page.on('request', request => {
    if (['/route.json', '/route_shibuya.json'].includes(new URL(request.url()).pathname)) {
      request.respond({ contentType: 'application/json', body: JSON.stringify({ routes: [...routes, legacy] }) });
    } else request.continue();
  });
  await page.goto(server.resolvedUrls.local[0] + '?test', { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.game && !document.querySelector('[data-difficulty="easy"]').disabled);
  await page.evaluate(async () => { window.game._animate = () => {}; await new Promise(requestAnimationFrame); });
  const runtime = await page.evaluate(async () => {
    const THREE = await import('/node_modules/three/build/three.module.js');
    const game = window.game;
    const ensure = (value, message) => { if (!value) throw new Error(message); };
    const reports = [];
    const select = async (index, mapType = 'json') => {
      if (game.state !== 'start') game._restartGame();
      const route = game.stageDefinition.routes[index];
      game._selectStageRoute(game.stageDefinition.id, route.id, false, mapType);
      await game.stage.ready;
    };
    for (const mapType of ['json', 'glb']) {
      await select(0, mapType);
      game._startGame('easy');
      const outboundCurve = game.stage.curve;
      const config = game.stageConfig;
      const bossCurve = new THREE.CatmullRomCurve3(config.bossRoute.pathPoints.map(p => new THREE.Vector3(...p)), false, 'catmullrom', 0.5);
      game.enemyManager.spawnedRouteGroups = new Set(config.routeEnemies.map((_, i) => i));
      game.player.railProgress = 0.999;
      game.enemyManager.checkSpawns(game.player.railProgress, game.stage, game.player.mesh.position);
      ensure(!game.enemyManager.bossController.enemy, 'Boss must not spawn before 100%');
      game.player.railPosition.copy(outboundCurve.getPointAt(game.player.railProgress));
      game.player.mesh.position.copy(game.player.railPosition);
      // Exercise the actual game update crossing 100%, including the HUD and
      // spawn call order, rather than jumping directly into a chase session.
      for (let i = 0; i < 10 && !game.enemyManager.bossController.enemy; i++) game._update(0.05);
      const handoff = outboundCurve.getPointAt(1);
      ensure(game.player.railProgress === 1, 'Outbound game update must stop at 100%');
      const boss = game.enemyManager.bossController.enemy;
      ensure(boss?.type === 'bossC', '100% must start Boss C');
      boss.attackTimer = 1e6;
      const bossLength = bossCurve.getLength();
      const gap = Math.min(36 / bossLength, 0.15);
      const spawn = bossCurve.getPointAt(gap); spawn.y = config.groundLevel;
      ensure(boss.mesh.position.distanceTo(spawn) < 1e-8, 'Boss must spawn ahead on its own rail');
      const tick = dt => {
        game.player.update(dt, game.input, game.effects, game.stage, config.railSpeed);
        game.enemyManager.update(dt, game.player.mesh.position, game.camera);
        game.ui.updateStageProgress(game.player.railProgress, config);
        ensure(game.player.railProgress === 1, 'Public progress must remain exactly 100%');
        ensure(game.player.stageConfig === config && game.stage.curve === outboundCurve, 'Do not replace the world rail/config');
      };
      let bossProgress = gap;
      for (let i = 0; i < 80; i++) {
        tick(0.05);
        bossProgress = Math.min(1, bossProgress + config.railSpeed * 0.8 * 0.05 / bossLength);
        const expected = bossCurve.getPointAt(bossProgress); expected.y = config.groundLevel;
        ensure(boss.mesh.position.distanceTo(expected) < 1e-6, 'Boss must travel forward on the dedicated rail');
      }
      ensure(game.player.mesh.position.distanceTo(handoff) > 10, 'Player must chase on the new rail');
      ensure(game.ui.stageEl.textContent.includes('100%'), 'HUD must stay at 100%');
      const pausedBoss = boss.mesh.position.clone(), pausedPlayer = game.player.railPosition.clone();
      const pausedCycle = boss.spiderTank.walkCycle;
      game._pauseGame();
      tick(0);
      ensure(boss.mesh.position.equals(pausedBoss) && game.player.railPosition.equals(pausedPlayer) &&
        boss.spiderTank.walkCycle === pausedCycle, 'Zero delta freezes chase and gait');
      game._resumeGame();
      const originalInterval = boss.attackInterval;
      const end = bossCurve.getPointAt(1); end.y = config.groundLevel;
      for (let i = 0; i < 4000 && boss.mesh.position.distanceTo(end) > 1e-6; i++) tick(0.05);
      ensure(boss.mesh.position.distanceTo(end) < 1e-6, 'Boss must reach its endpoint');
      ensure(boss.attackInterval === originalInterval, 'Turnaround must retain the attack interval');
      for (let i = 0; i < 400 && boss.mesh.position.distanceTo(end) < 1e-6; i++) tick(0.05);
      ensure(boss.mesh.position.distanceTo(end) > 1e-6, 'Endpoint must start a return chase');
      const returning = boss.mesh.position.clone();
      for (let i = 0; i < 20; i++) tick(0.05);
      ensure(boss.mesh.position.distanceTo(end) > returning.distanceTo(end), 'Return chase must move toward its start');
      ensure(!game.player.isFinished(), 'Reaching the endpoint does not finish a living boss');
      boss.alive = false;
      ensure(game.player.isFinished(), 'Boss defeat must finish the stage');
      game._showResults(true);
      ensure(document.querySelector('#result-progress').textContent === '100%', 'Victory results must show 100%');
      game._showResults(false);
      ensure(document.querySelector('#result-progress').textContent === '100%', 'Defeat results must show 100%');
      reports.push({ mapType, bossLength, progress: game.player.railProgress, handoff: handoff.toArray(), endpoint: end.toArray() });
      game._restartGame();
      ensure(game.player.railProgress === 0, 'Restart must reset progress');
      await game.stage.ready;
      game._startGame('easy', { startAtBoss: 'final' });
      game.player.update(0.05, game.input, game.effects, game.stage, game.stageConfig.railSpeed);
      game.enemyManager.update(0.05, game.player.mesh.position, game.camera);
      ensure(game.enemyManager.bossController.enemy?.type === 'bossC' && game.player.railProgress === 1, 'LASTBOSS shortcut must use the dedicated rail');
    }
    await select(1);
    ensure(game.stageConfig.engagements.length === 12, 'All 12 stops must load as waves');
    game._startGame('easy');
    game.player.railProgress = game.stageConfig.engagements[0].t;
    game.enemyManager.checkSpawns(game.player.railProgress, game.stage, game.player.mesh.position);
    ensure(game.enemyManager.hasActiveEnemies(), 'An uncleared wave must hold outbound progress');
    const held = game.player.railProgress;
    game.player.update(0.05, game.input, game.effects, game.stage, 0, { fixedHover: true, maxProgress: held });
    ensure(game.player.railProgress === held, 'Wave hover must still work');
    await select(2);
    game._startGame('easy', { startAtBoss: 'final' });
    const boss = game.enemyManager.bossController.enemy;
    boss.attackTimer = 1e6;
    game.player.update(0.05, game.input, game.effects, game.stage, game.stageConfig.railSpeed);
    boss.update(0.05, game.player.mesh.position, game.camera);
    ensure(game.player.railProgress === 1 && boss.alive, 'Old route must remain playable with progress frozen');
    return reports;
  });
  assert.deepEqual(errors, []);
  // Confirm the single import remains the rollback point without modifying
  // the user's source files or invoking a second build.
  const transformedMain = (await server.transformRequest('/src/main.js')).code;
  const rolledBackMain = transformedMain.replace(/^import\s+["'][^"']*Patch10\.js[^"']*["'];.*$/m, '');
  assert.notEqual(rolledBackMain, transformedMain);
  const rollbackPage = await browser.newPage();
  await rollbackPage.setRequestInterception(true);
  rollbackPage.on('request', request => {
    const pathname = new URL(request.url()).pathname;
    if (pathname === '/src/main.js') request.respond({ contentType: 'text/javascript', body: rolledBackMain });
    else if (pathname === '/route.json') request.respond({ contentType: 'application/json', body: JSON.stringify({ routes }) });
    else request.continue();
  });
  await rollbackPage.goto(server.resolvedUrls.local[0] + '?test', { waitUntil: 'networkidle0' });
  await rollbackPage.waitForFunction(() => window.game && !document.querySelector('[data-difficulty="easy"]').disabled);
  const rollback = await rollbackPage.evaluate(async () => {
    const game = window.game;
    game._animate = () => {}; await new Promise(requestAnimationFrame);
    game._startGame('easy', { startAtBoss: 'final' });
    game.player.update(3, game.input, game.effects, game.stage, game.stageConfig.railSpeed);
    const boss = game.enemyManager.bossController.enemy;
    boss.update(3, game.player.mesh.position, game.camera);
    const expected = game.stage.curve.getPointAt(1 - game.stageConfig.railSpeed * 0.8 * 3 / game.stageConfig.totalLength);
    expected.y = game.stageConfig.groundLevel;
    return { progress: game.player.railProgress, error: boss.mesh.position.distanceTo(expected) };
  });
  assert(rollback.progress < 1 && rollback.error < 1e-6);
  await rollbackPage.close();
  const report = { generated: routes.map(route => ({ id: route.id, stops: route.engagementStops.length,
    length: route.totalLength, bossLength: route.bossRoute.totalLength,
    overlapRatio: route.bossRoute.overlapRatio, avoidanceMode: route.bossRoute.avoidanceMode })), runtime, rollback, errors };
  await writeFile(new URL('verification.json', output), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
  console.log('Passed: real-city generation, fallback avoidance, JSON validation, 100% handoff/freeze, separate chase, JSON/GLB, pause, finite endpoint, results, restart, shortcut, legacy route, wave hover.');
} finally {
  await browser?.close();
  await server.close();
}
