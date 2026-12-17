// Run after npm run build: audit the actual bundled patches and city geometry.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer';

const root = path.resolve('dist');
const diagnose = process.argv.includes('--diagnose');
const output = path.resolve('investigations/engagement-visibility');
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    if (pathname === '/favicon.ico') { response.writeHead(204).end(); return; }
    const filename = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    const relative = path.relative(root, filename);
    if (relative.startsWith('..') || path.isAbsolute(relative)) { response.writeHead(403).end(); return; }
    const mime = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json',
      '.glb': 'model/gltf-binary', '.jpg': 'image/jpeg' };
    response.setHeader('Content-Type', mime[path.extname(filename)] || 'application/octet-stream');
    response.end(await readFile(filename));
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1000, height: 700 });
  page.setDefaultTimeout(120000);
  // Explicitly step simulation; visual verification uses the in-app browser.
  await page.evaluateOnNewDocument(() => { window.requestAnimationFrame = () => 0; });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('requestfailed', request => {
    // The stage loader intentionally ignores optional route files returning
    // 404; Chrome can report their unread response bodies as ERR_ABORTED.
    if (request.response()?.status() === 404 && /\/(?:daiba_route|route(?:_shibuya|_shinjuku)?)\.json$/.test(new URL(request.url()).pathname)) return;
    errors.push(`${request.url()}: ${request.failure()?.errorText}`);
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/?test&textureProfile=none`, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => document.querySelector('[role="alert"]') ||
    (window.game && !document.querySelector('[data-difficulty="easy"]').disabled), { polling: 100 });
  assert.equal(await page.$eval('body', body => body.querySelector('[role="alert"]')?.textContent || null), null);
  await page.waitForFunction(() => !window.game.refreshingRoutes, { polling: 100 });
  await page.evaluate(() => { window.game._refreshRoutes = () => {}; });
  const stages = await page.$$eval('#stage-select option', options => options.map(option => option.value));
  const reports = [];
  for (const stageId of stages) {
    // Daiba uses Patch19's ocean/roof formations rather than Patch1 fields.
    if (stageId === 'daiba') continue;
    await page.select('#stage-select', stageId);
    await page.waitForFunction(() => document.querySelector('[role="alert"]') ||
      !document.querySelector('[data-difficulty="easy"]').disabled, { polling: 100 });
    assert.equal(await page.$eval('body', body => body.querySelector('[role="alert"]')?.textContent || null), null);
    const allRoutes = await page.$$eval('#route-select option', options => options.map(option => option.value));
    const routes = process.argv.includes('--first-route') ? allRoutes.slice(0, 1) : allRoutes;
    for (const mapType of stageId === 'shibuya' ? ['json', 'glb'] : ['glb']) {
      for (const routeId of routes) {
        await page.evaluate(async ({ stageId, routeId, mapType }) => {
          const game = window.game;
          game.state = 'start';
          game.enemyManager.reset();
          game._selectStageRoute(stageId, routeId, true, mapType);
          await game.stage.ready;
        }, { stageId, routeId, mapType });
        const result = await page.evaluate(({ diagnose }) => {
          const game = window.game, manager = game.enemyManager, stage = game.stage, player = game.player;
          const Vector = player.mesh.position.constructor;
          const issues = [], encounters = [];
          const ensure = (condition, message) => {
            if (condition) return;
            if (!diagnose) throw new Error(message);
            if (issues.length < 12 && !issues.includes(message)) issues.push(message);
          };
          const input = { smoothX: 0, smoothY: 0, normalizedX: 0, normalizedY: 0 };
          const effects = { shakeOffset: new Vector() };
          let seed = 20261012;
          const random = Math.random;
          Math.random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
          try {
            for (const [index, encounter] of stage.config.engagements.entries()) {
              manager.reset();
              manager.setDifficulty('hard');
              manager._spawnEncounter(encounter, encounter.t, stage, index);
              manager.spawnedEncounters.add(index);
              manager.encounterIndex = index;
              manager.currentSection = index;
              manager.activeRequireClear = true;
              player.reset(stage);
              player.railProgress = encounter.t;
              player.mesh.position.copy(stage.curve.getPointAt(encounter.t));
              player.railPosition.copy(player.mesh.position);
              let samples = 0, offscreen = 0, blocked = 0, escaped = 0;
              const offscreenDetails = [];
              const dispersed = stage.patch1Fields.get(index).groups.length === 6;
              const seen = new Set();
              for (let frame = 0; frame < 480; frame++) {
                input.smoothX = dispersed && frame >= 60 ? Math.sin((frame - 60) * Math.PI / 90) : 0;
                input.smoothY = dispersed && frame >= 60 ? Math.sin((frame - 60) * Math.PI / 150) * 0.6 : 0;
                manager.encounterTimer = 0; // Observe movement beyond a normal wave's timeout.
                player.update(0.05, input, effects, stage, 0, { fixedHover: true });
                manager.update(0.05, player.mesh.position, game.camera);
                // Drain enemy shots without disabling AI or attack timers.
                manager.enemyProjectiles.forEach(shot => { manager.scene.remove(shot.mesh); shot.mesh.material.dispose(); });
                manager.enemyProjectiles.length = 0;
                if (frame % 10) continue;
                for (const enemy of manager.engagementEnemies) {
                  const point = enemy.mesh.position.clone();
                  point.y += enemy.type === 'ground' ? 1.8 : enemy.type === 'tank' ? 1.5 : enemy.type === 'bossB' ? 3.2 : 0;
                  const screen = point.clone().project(game.camera);
                  samples++;
                  const visible = screen.z > -1 && screen.z < 1 && Math.abs(screen.x) < 1 && Math.abs(screen.y) < 1;
                  if (visible) seen.add(enemy);
                  if (!visible) {
                    offscreen++;
                    if (offscreenDetails.length < 3) offscreenDetails.push({ frame, type: enemy.type,
                      screen: screen.toArray(), camera: game.camera.position.toArray(), target: point.toArray() });
                  }
                  if (!stage.hasClearSpawnLine(game.camera.position, point)) blocked++;
                  const field = enemy.patch1Field;
                  if (!field || Math.hypot(point.x - field.center.x, point.z - field.center.z) > field.radius + 1e-6) escaped++;
                }
              }
              ensure(dispersed ? seen.size === manager.engagementEnemies.length : offscreen === 0,
                `Encounter ${index}: aiming cannot reveal all targets (${seen.size}/${manager.engagementEnemies.length}) ${JSON.stringify(offscreenDetails)}`);
              if (dispersed) ensure(offscreen > 0, 'All groups fit in one view; dispersion is too narrow');
              ensure(blocked === 0, `Encounter ${index}: ${blocked}/${samples} targets behind buildings`);
              ensure(escaped === 0, `Encounter ${index}: ${escaped}/${samples} targets escaped field`);
              ensure(player.railProgress === encounter.t, 'Encounter hold drifted along rail');
              if (!diagnose) {
                // Shoot every remaining enemy through the real camera ray and
                // building blocker logic. Overlapping enemies may absorb shots.
                game.state = 'playing';
                game.difficulty = 'hard';
                game.audio.playShoot = game.audio.playHit = game.audio.playExplosion = game.audio.playCoin = () => {};
                let shots = 0;
                while (manager.engagementEnemies.some(enemy => enemy.alive) && shots < 1600) {
                  const enemy = manager.engagementEnemies.find(item => item.alive);
                  const point = enemy.mesh.position.clone();
                  if (enemy.type === 'ground') point.y += 1.8;
                  player.raycaster.set(game.camera.position, point.sub(game.camera.position).normalize());
                  game._handleShoot();
                  shots++;
                }
                ensure(!manager.engagementEnemies.some(enemy => enemy.alive), `Encounter ${index}: shooting cannot clear wave`);
                // Mark future encounters as spawned so this clear check cannot
                // accidentally create a nearby wave in a custom route.
                stage.config.engagements.forEach((_, i) => manager.spawnedEncounters.add(i));
                manager.stageConfig.routeEnemies.forEach((_, i) => manager.spawnedRouteGroups.add(i));
                if (manager.bossController.isBossEncounter(encounter)) manager.bossController.enemy = manager.engagementEnemies[0];
                manager.checkSpawns(encounter.t, stage, player.mesh.position);
                ensure(manager.completedEncounters.has(index) && !manager.hasActiveEnemies(), `Encounter ${index}: hold not released after kills`);
                player.update(0.05, input, effects, stage, stage.config.railSpeed, { fixedHover: false });
                ensure(player.railProgress > encounter.t, `Encounter ${index}: flight did not resume`);
                // The departure camera blends back to flight framing over 0.8 seconds.
                for (let frame = 0; frame < 20; frame++) {
                  player.update(0.05, input, effects, stage, stage.config.railSpeed, { fixedHover: false });
                }
                ensure(game.camera.fov === 60, 'Flight FOV not restored after encounter');
                player.reset(stage);
                ensure(game.camera.fov === 60, 'Camera FOV not restored on reset');
                game.effects.dispose();
              }
              encounters.push({ index, enemies: manager.engagementEnemies.length, samples, offscreen, blocked, escaped });
            }
            if (!diagnose && stage.config.engagements.length) {
              manager.reset();
              const encounter = stage.config.engagements[0];
              const position = stage.curve.getPointAt(encounter.t);
              const attack = { origin: position.clone().add(new Vector(0, 5, 20)), target: position,
                damage: 1, speed: 10, encounterIndex: -1 };
              manager._createProjectile(attack);
              stage.config.routeEnemies.forEach((_, i) => manager.spawnedRouteGroups.add(i));
              manager.checkSpawns(encounter.t, stage, position);
              ensure(manager.enemyProjectiles.every(shot => shot.ownerEncounter === 0), 'Route shots remain at arrival');
              const enemy = manager.engagementEnemies[0];
              const saved = enemy.mesh.position.clone();
              enemy.mesh.position.copy(game.camera.position).addScaledVector(game.camera.getWorldDirection(new Vector()), -20);
              ensure(!manager._canEnemyAttack(enemy, position, game.camera), 'Rear enemy can fire');
              enemy.mesh.position.copy(saved);
              enemy.isRouteEnemy = true;
              ensure(!manager._canEnemyAttack(enemy, position, game.camera), 'Route enemy can fire during mandatory fight');
              enemy.isRouteEnemy = false;
              manager.reset();
              // Enter a fight through the full game's movement/spawn pipeline,
              // including Patch2/11 wrappers and existing route enemy attacks.
              game._startGame('easy');
              game.input.stopShooting();
              game.input.normalizedX = game.input.normalizedY = game.input.smoothX = game.input.smoothY = 0;
              player.railProgress = Math.max(0, encounter.t - 2 / stage.config.totalLength);
              player.mesh.position.copy(stage.curve.getPointAt(player.railProgress));
              player.railPosition.copy(player.mesh.position);
              player.invincibleTimer = 100;
              for (let frame = 0; frame < 80; frame++) game._update(0.05);
              ensure(manager.activeRequireClear && manager.encounterIndex === 0, 'Full-game arrival did not hold first fight');
              ensure(player.railProgress === encounter.t, 'Full-game arrival overshot encounter');
              ensure(manager.enemyProjectiles.some(shot => shot.ownerEncounter === 0), 'Visible engagement enemies cannot fire');
              for (const enemy of manager.engagementEnemies.filter(item => item.alive && item.encounterIndex === 0)) {
                const point = enemy.mesh.position.clone();
                if (enemy.type === 'ground') point.y += 1.8;
                const screen = point.project(game.camera);
                ensure(stage.patch1Fields.get(0).groups.length === 6 ||
                  (Math.abs(screen.x) < 1 && Math.abs(screen.y) < 1 && screen.z > -1 && screen.z < 1),
                  'Target invisible after full-game arrival');
              }
              manager.reset();
              player.reset(stage);
              ensure(game.camera.fov === 60, 'Camera FOV not restored on title/reset');
            }
          } finally { Math.random = random; game.state = 'start'; }
          return { stage: game.stageDefinition.id, route: game.routeDefinition.id, mapType: game.mapType, encounters, issues };
        }, { diagnose });
        reports.push(result);
        console.log(JSON.stringify({ ...result, encounters: result.encounters.length,
          samples: result.encounters.reduce((sum, encounter) => sum + encounter.samples, 0) }));
      }
    }
  }
  assert.deepEqual(errors, [], 'Browser errors');
  await mkdir(output, { recursive: true });
  await writeFile(path.join(output, diagnose ? 'before.json' : process.argv.includes('--first-route')
    ? 'verification-first-route.json' : 'verification.json'), JSON.stringify(reports, null, 2) + '\n');
  console.log(diagnose ? 'Saved baseline diagnostics.' : 'PASS: selected built routes, camera/line of sight, sustained movement, rear attacks, shooting/clear/resume.');
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
