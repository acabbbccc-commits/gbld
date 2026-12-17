#!/usr/bin/env node
// Audit the built game against the same route data and GLB used by players.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const mapType = process.argv.includes('--json') ? 'json' : 'glb';
const stageId = process.argv.find(arg => arg.startsWith('--stage='))?.slice('--stage='.length);
const streetsOnly = process.argv.includes('--streets-only');
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.glb': 'model/gltf-binary' };
const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const filename = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    const relative = path.relative(root, filename);
    if (relative.startsWith('..') || path.isAbsolute(relative)) { response.writeHead(403).end(); return; }
    response.setHeader('Content-Type', mime[path.extname(filename)] || 'application/octet-stream');
    response.end(await readFile(filename));
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 640, height: 400 });
  // Geometry/spawn checks run explicitly; live rendering is verified separately.
  await page.evaluateOnNewDocument(() => { window.requestAnimationFrame = () => 0; });
  const errors = [];
  page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
  page.on('console', message => { if (message.type() === 'error') console.error(message.text()); });
  // Stage route files are optional; the loader intentionally accepts their
  // 404 responses. Keep map/bundle failures fatal without rejecting a city
  // whose routes have not been generated (such as Daiba).
  const optionalMissingRoute = response => response?.status() === 404 &&
    /\/(?:daiba_route|route(?:_shibuya|_shinjuku)?)\.json$/.test(new URL(response.url()).pathname);
  page.on('response', response => {
    if (response.status() >= 400 && !optionalMissingRoute(response)) errors.push(`${response.status()} ${response.url()}`);
  });
  page.on('requestfailed', request => {
    if (!optionalMissingRoute(request.response())) errors.push(`${request.url()}: ${request.failure()?.errorText}`);
  });
  // Old bookmarks and saved version preferences must still start the official game.
  await page.evaluateOnNewDocument(() => localStorage.setItem('aerial_assault_version', 'v1'));
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html?test&ver=v1${process.argv.includes('--first-route') ? '&firstRoute' : ''}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => document.querySelector('[role="alert"]') || (window.game && !document.querySelector('[data-difficulty="easy"]').disabled), { timeout: 120000, polling: 100 });
  const loadError = await page.evaluate(() => document.querySelector('[role="alert"]')?.textContent);
  assert.ok(!loadError, loadError);
  if (stageId) {
    await page.select('#stage-select', stageId);
    await page.waitForFunction(id => window.game?.stageConfig.stageId === id &&
      !document.querySelector('[data-difficulty="easy"]').disabled, { polling: 100 }, stageId);
  }
  await page.select('#map-type-select', mapType);
  await page.waitForFunction(mode => window.game?.stageConfig.mapType === mode && !document.querySelector('[data-difficulty="easy"]').disabled, { polling: 100 }, mapType);
  const result = await page.evaluate(async (streetsOnly) => {
    const game = window.game;
    const reports = [];
    const ensure = (condition, message) => { if (!condition) throw new Error(message); };
    ensure(game.constructor.name === 'Game', 'Official entry point not loaded');
    ensure(!document.getElementById('version-select'), 'Obsolete version selector remains');
    ensure(window.spawnChecker?.game === game, 'Spawn checker not attached');
    for (const route of game.stageDefinition.routes) {
      if (location.search.includes('firstRoute') && route !== game.stageDefinition.routes[0]) continue;
      game._selectStageRoute(game.stageDefinition.id, route.id);
      await game.stage.ready;
      const stage = game.stage;
      ensure(!stage.patch7Collapse?.activeCount, 'Spawn preparation emitted building collapse effects');
      ensure(stage.config.routeStreetObjects.length === 480, `Street object count not doubled: ${route.id}`);
      const outboundProps = stage.destructibles.filter(prop => prop.streetRoute === 'outbound');
      const bossProps = stage.destructibles.filter(prop => prop.streetRoute === 'boss');
      ensure(outboundProps.length === 480, `Outbound street object placement shortfall: ${route.id}`);
      if (stage.config.bossRoute?.pathPoints?.length >= 2) {
        ensure(stage.config.bossStreetObjects.length === 960, `Boss street object budget must be doubled: ${route.id}`);
        ensure(bossProps.length > outboundProps.length && bossProps.length <= 960,
          `Boss street objects must outnumber outbound objects: ${route.id} (${bossProps.length}/${outboundProps.length})`);
      }
      for (const type of ['streetlight', 'trafficLight']) {
        const props = stage.destructibles.filter(prop => prop.type === type);
        const expectedCount = stage.config.routeStreetObjects.filter(placement => placement.type === type).length;
        ensure(outboundProps.filter(prop => prop.type === type).length === expectedCount,
          `Missing roadside props: ${route.id}/${type}`);
        ensure(props.every(prop => prop.group.position.y === stage.config.groundLevel &&
          !stage.isInsideBuilding(prop.group.position.x, prop.group.position.z, 1.8)),
          `Invalid roadside placement: ${route.id}/${type}`);
        const target = props.find(prop => prop.hp > 0);
        ensure(target, `No intact roadside prop: ${route.id}/${type}`);
        const before = stage.destroyedCounts[type];
        ensure(stage.damageAtPoint(target).destroyed && stage.destroyedCounts[type] === before + 1,
          `Roadside prop destruction failed: ${route.id}/${type}`);
        ensure(!stage.destructibleParts && game.effects.particles.length === 0,
          'Roadside destruction must not generate fragments');
      }
      ensure(stage._buildingBounds.length > 0, `No GLB buildings: ${route.id}`);
      ensure(stage._buildingBounds.every(building => Math.abs(building.minY - stage.config.groundLevel) < 0.001),
        `GLB building bases disagree with street height: ${route.id}`);
      const report = { route: route.id, buildings: stage._buildingBounds.length, props: stage.destructibles.length,
        outboundProps: outboundProps.length, bossProps: bossProps.length, encounters: [] };
      if (streetsOnly) {
        reports.push(report);
        continue;
      }
      for (const difficulty of ['tutorial', 'easy', 'hard', 'hell']) {
        game.enemyManager.reset();
        game.enemyManager.setDifficulty(difficulty);
        for (const [index, encounter] of game.stageConfig.engagements.entries()) {
          if (encounter.difficulties && !encounter.difficulties.includes(difficulty)) continue;
          game.enemyManager._spawnEncounter(encounter, encounter.t, stage, index);
          const enemies = game.enemyManager.engagementEnemies.filter(enemy => enemy.encounterIndex === index);
          for (const type of (encounter.composition || [encounter.type]).filter(type => ['bossA', 'bossB', 'boss'].includes(type))) {
            ensure(enemies.some(enemy => enemy.type === type), `Missing ${type}: ${route.id}/${difficulty}/${index}`);
          }
          ensure(enemies.every(enemy => [enemy.mesh.position.x, enemy.mesh.position.y, enemy.mesh.position.z].every(Number.isFinite)), 'Invalid enemy position');
          if (stage.patch1Fields) {
            const field = stage.patch1Fields.get(index);
            ensure(field && field.groups?.length > 0, 'Missing spawn groups');
            const requested = (encounter.count || encounter.composition?.length || 1) * 2;
            ensure(enemies.filter(enemy => !enemy.patch21MiniBoss).length === requested, 'Doubled encounter count not spawned');
            ensure(enemies.every(enemy => Math.hypot(enemy.mesh.position.x - enemy.patch1Field.center.x,
              enemy.mesh.position.z - enemy.patch1Field.center.z) <= enemy.patch1Field.radius), 'Enemy outside its spawn group');
            if (!encounter.composition.some(type => type.startsWith('boss'))) {
              ensure(field.groups.length === 6, 'Regular encounter must have six groups');
              ensure(field.groups.filter(group => group.layer === 'ground').length === 3, 'Missing ground groups');
              ensure(field.groups.filter(group => group.layer === 'air').length === 3, 'Missing air groups');
              for (const group of field.groups) {
                const members = enemies.filter(enemy => !enemy.patch21MiniBoss && enemy.patch1Field === group);
                ensure(members.length === (group.layer === 'air' ? 2 : 4), 'Dense or empty group');
                ensure(members.every(enemy => (enemy.type === 'heli') === (group.layer === 'air')), 'Mixed ground/air group');
              }
              for (const type of new Set(encounter.composition)) {
                const occupied = new Set(enemies.filter(enemy => enemy.type === type).map(enemy => enemy.patch1Field));
                ensure(occupied.size === 3, `${type} clustered in fewer than three groups`);
              }
            }
            for (const group of field.groups) {
              for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 16) {
                ensure(!stage.isInsideBuilding(group.center.x + Math.cos(angle) * group.radius,
                  group.center.z + Math.sin(angle) * group.radius, 1.2), 'Spawn group is obstructed');
              }
            }
          }
          const arrival = stage.curve.getPointAt(encounter.t);
          ensure(enemies.every(enemy => enemy.mesh.position.distanceTo(arrival) <= 50 + 1e-6), `Spawn beyond 50: ${route.id}/${difficulty}/${index}`);
          report.encounters.push({ difficulty, index, spawned: enemies.length });
        }
      }
      game.enemyManager.reset();
      const prop = stage.destructibles.find(item => item.hp > 0);
      if (prop) {
        const before = stage.destroyedCounts[prop.type];
        ensure(stage.damageAtPoint(prop).destroyed && stage.destroyedCounts[prop.type] === before + 1, 'Prop destruction failed');
        stage.patch7Collapse?.update(3);
      }
      game._startGame('easy');
      ensure(game.player.mesh.position.distanceTo(stage.curve.getPointAt(0)) < 0.001,
        `Player did not spawn at route start: ${route.id}`);
      game._update(1 / 60);
      ensure(game.camera.position.y > stage.config.groundLevel + 0.16,
        `Camera below street: ${route.id}`);
      ensure(game.state === 'playing' && Number.isFinite(game.player.railProgress), 'Game did not start');
      game._pauseGame();
      ensure(game.state === 'paused', 'Pause failed');
      game._resumeGame();
      ensure(game.state === 'playing', 'Resume failed');
      game._restartGame();
      await game.stage.ready;
      ensure(game.state === 'start', 'Return to title failed');
      reports.push(report);
    }
    const stage = game.stage;
    if (streetsOnly) {
      stage.dispose();
      ensure(stage.destructibles.length === 0, 'Street cleanup failed');
      return reports;
    }
    game.enemyManager.reset();
    game.state = 'playing';
    game.missileAmmo = 1;
    game.player.raycaster.ray.direction.set(0, 0, -1);
    game._fireMissile();
    const missile = game.missiles[0];
    const launchPosition = missile.mesh.position.clone();
    const savedBuildings = stage.buildings;
    const savedGroundLevel = game.stageConfig.groundLevel;
    const savedDetonate = game._detonateMissile;
    let impactPosition;
    stage.buildings = [];
    game.stageConfig.groundLevel = -10000;
    game._detonateMissile = (item, position) => { impactPosition = position.clone(); savedDetonate.call(game, item, position); };
    game._updateMissiles(1);
    ensure(impactPosition && Math.abs(impactPosition.distanceTo(launchPosition) - 80) < 1e-6 && game.missiles.length === 0, 'Missile range must stop at 80 even with a long frame');
    stage.buildings = savedBuildings;
    game.stageConfig.groundLevel = savedGroundLevel;
    game._detonateMissile = savedDetonate;
    const building = stage._buildingBounds[0];
    const collider = stage._glbCollisionMeshes.find(mesh => mesh.userData.buildingId === building.id);
    collider.geometry.computeBoundingBox();
    collider.updateMatrixWorld(true);
    const point = collider.geometry.boundingBox.getCenter(collider.position.clone()).applyMatrix4(collider.matrixWorld);
    const before = stage._buildingBounds.length;
    const panelsBefore = stage._jsonCity?.remainingPanels;
    const destroyed = stage.damageBuildingsInRadius(point, 100, building.hp);
    if (stage._jsonCity) ensure(destroyed.length > 0 && stage._jsonCity.remainingPanels < panelsBefore && stage._jsonCity.frames.visible, 'JSON panel destruction failed');
    else ensure(destroyed.length > 0 && stage._buildingBounds.length < before, 'GLB destruction failed');
    game.state = 'paused';
    stage.dispose();
    ensure(stage.buildings.length === 0 && stage.destructibles.length === 0 && stage._buildingCells.size === 0, 'Stage disposal failed');
    return reports;
  }, streetsOnly);
  assert.deepEqual(errors, [], 'Browser errors or failed asset requests');
  console.log(JSON.stringify({ passed: true, mapType, routes: result.map(report => ({
    route: report.route, buildings: report.buildings, props: report.props,
    outboundProps: report.outboundProps, bossProps: report.bossProps,
    difficultyEncounterChecks: report.encounters.length,
    spawnedEnemies: report.encounters.reduce((sum, encounter) => sum + encounter.spawned, 0)
  })) }, null, 2));
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
