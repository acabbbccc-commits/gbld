import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    const filename = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    const relative = path.relative(root, filename);
    if (relative.startsWith('..') || path.isAbsolute(relative)) { response.writeHead(403).end(); return; }
    response.setHeader('Content-Type', path.extname(filename) === '.js' ? 'text/javascript' : path.extname(filename) === '.html' ? 'text/html' : 'application/octet-stream');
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
  await page.goto(`http://127.0.0.1:${server.address().port}/?test`, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.game && !document.querySelector('[data-difficulty="easy"]').disabled);
  await page.click('[data-difficulty="easy"]');
  await page.evaluate(() => {
    const game = window.game;
    window.launches = 0;
    const fire = game._fireMissile.bind(game);
    game._fireMissile = () => {
      const before = game.missileAmmo;
      fire();
      if (game.missileAmmo < before) window.launches++;
    };
  });
  for (let i = 1; i <= 3; i++) {
    await page.mouse.click(400, 300);
    await page.waitForFunction(count => window.launches === count, {}, i);
  }
  assert.deepEqual(errors, []);
  const reports = await page.evaluate(async () => {
    const game = window.game;
    game._animate = () => {};
    await new Promise(requestAnimationFrame);
    const impacts = [];
    const detonate = game._detonateMissile.bind(game);
    game._detonateMissile = (missile, point) => {
      impacts.push({ point: point.toArray(), screen: point.clone().project(game.camera).toArray(), ground: game.stageConfig.groundLevel });
      detonate(missile, point);
    };
    const reports = [];
    for (const route of game.stageDefinition.routes) {
      game.state = 'start';
      game._selectStageRoute(game.stageDefinition.id, route.id);
      await game.stage.ready;
      game._startGame('easy');
      game.input.normalizedX = 0;
      game.input.normalizedY = -0.8;
      game.input.isShooting = false;
      for (let i = 0; i < 120; i++) game._update(1 / 60);
      const origin = game.player.getMissileLaunchPosition();
      game._fireMissile();
      const velocity = game.missiles[0].velocity.toArray();
      for (let i = 0; i < 30 && game.missiles.length; i++) game._updateMissiles(1 / 60);
      const impact = impacts.at(-1);
      const blast = game.effects.explosions.find(effect => effect.maxSize > 10 &&
        effect.mesh.position.toArray().every((coordinate, index) => Math.abs(coordinate - impact.point[index]) < 0.001));
      reports.push({ route: route.id, origin: origin.toArray(), velocity, impact: impacts.at(-1), blast: Boolean(blast), insideVisible: blast?.mesh.material.side === 2 });
    }
    game.effects.update(0.08);
    game.renderer.render(game.scene, game.camera);
    return reports;
  });
  for (const report of reports) {
    assert.ok(report.origin[1] > report.impact.ground, 'Launcher must be above ground');
    assert.ok(Math.abs(report.impact.screen[0]) < 0.001, 'Impact must match horizontal aim');
    assert.ok(Math.abs(report.impact.screen[1] + 0.8) < 0.001, 'Impact must match downward aim');
    assert.ok(report.blast && report.insideVisible, 'Nearby blast must render from inside');
  }
  const salvoReports = await page.evaluate(() => {
    const game = window.game;
    const ensure = (condition, message) => { if (!condition) throw new Error(message); };
    const closeTo = (actual, expected) => Math.abs(actual - expected) < 1e-8;
    const buildings = game.stage.buildings;
    const playLock = game.audio.playMissileLock;
    const fireAir = game._fireAirMissile;
    const reports = [];
    let targets = [];
    let time = 0;
    let events = [];
    game.stage.buildings = [];
    game.enemyManager.reset();
    const altitude = game.stageConfig.groundLevel + 100;
    game.player.mesh.position.set(0, altitude, 0);
    game.player.mesh.rotation.set(0, 0, 0);
    game.camera.position.set(0, altitude, 0);
    game.camera.lookAt(0, altitude, -300);
    game.camera.updateMatrixWorld(true);
    game.audio.playMissileLock = () => events.push({ type: 'lock', time });
    game._fireAirMissile = function (target, index) {
      events.push({ type: 'launch', time, target: target.id, index });
      return fireAir.call(this, target, index);
    };
    const locks = () => events.filter(event => event.type === 'lock');
    const launches = () => events.filter(event => event.type === 'launch');
    const reset = (count, ammo = 3) => {
      game._clearMissiles();
      targets.forEach(target => target.mesh.removeFromParent());
      game.state = 'playing';
      game.input.setPaused(false);
      game.input.stopShooting();
      game.missileAmmo = ammo;
      time = 0;
      events = [];
      // Deliberately reverse the input order to exercise screen-left sorting.
      targets = Array.from({ length: count }, (_, id) => {
        const mesh = new game.player.mesh.constructor();
        mesh.position.set((count / 2 - id) * 5, altitude, -300);
        game.scene.add(mesh);
        return { id, mesh, alive: true, type: 'heli', boundingSphere: { radius: 1 },
          takeDamage() { this.alive = false; return 0; } };
      });
      game.enemyManager.enemies = targets;
      game.ui.updateMarkers(targets.map(enemy => ({ enemy, pos: enemy.mesh.position })), game.camera);
    };
    const tick = dt => {
      time += dt;
      game._updateMissiles(dt);
      game.ui.updateMarkers(targets.filter(enemy => enemy.alive)
        .map(enemy => ({ enemy, pos: enemy.mesh.position })), game.camera);
    };
    const click = () => {
      window.dispatchEvent(new MouseEvent('mousedown', { button: 2, buttons: 2, bubbles: true }));
      window.dispatchEvent(new MouseEvent('mouseup', { button: 2, buttons: 0, bubbles: true }));
      tick(0);
    };
    try {
      reset(10);
      tick(0.2);
      ensure(events.length === 0, 'Air missiles must wait for a right click');
      time = 0;
      click();
      tick(0.049);
      ensure(events.length === 0, 'First lock must wait for 0.05 seconds');
      tick(0.001);
      ensure(locks().length === 1 && launches().length === 0, 'First lock must complete at 0.05 seconds');
      ensure(!game.ui.markers.has(targets[9]), 'An out-of-range locked enemy must not have a marker');
      targets[9].mesh.position.z = -60;
      tick(0);
      ensure(game.ui.markers.get(targets[9]).classList.contains('patch3-locked'), 'First locked marker must turn yellow');
      targets[9].mesh.position.z = -300;
      tick(0);
      ensure(!game.ui.markers.has(targets[9]), 'A yellow marker must disappear when its target leaves gun range');
      for (let i = 0; i < 8; i++) tick(0.05);
      ensure(locks().length === 9 && launches().length === 0 && game.missileAmmo === 3,
        'No shot or ammo charge may occur before all targets are processed');
      tick(0.05);
      ensure(locks().length === 10 && launches().length === 1, 'Last lock must automatically trigger the first shot');
      for (let i = 0; i < 9; i++) tick(0.05);
      ensure(launches().length === 10 && game.missileAmmo === 2, 'A single released click must launch the full salvo for one ammo');
      ensure(launches().every((event, index) => event.target === 9 - index && event.index === index
        && closeTo(event.time, 0.5 + index * 0.05)), 'Launches must follow screen-left order at 0.05-second intervals');
      ensure(locks().every((event, index) => closeTo(event.time, (index + 1) * 0.05)), 'Each lock must take 0.05 seconds');
      tick(0.2);
      ensure(launches().length === 10, 'Completed salvo must not repeat without another click');
      reports.push({ scenario: 'single click, 10 targets', locks: locks().length,
        launches: launches().length, firstLaunch: launches()[0].time, lastLaunch: launches().at(-1).time });

      for (const [name, steps] of [
        ['60fps', Array(60).fill(1 / 60)],
        ['20fps', Array(20).fill(0.05)],
        ['long frames', [0.16, 0.14, 0.3, 0.4]],
      ]) {
        reset(10);
        click();
        steps.forEach(tick);
        ensure(locks().length === 10 && launches().length === 10 && game.missileAmmo === 2,
          `${name}: full salvo must complete exactly once`);
        const firstShot = events.findIndex(event => event.type === 'launch');
        ensure(firstShot === 10, `${name}: all locks must precede the first shot`);
        if (name !== 'long frames') {
          ensure(closeTo(launches()[0].time, 0.5) && closeTo(launches().at(-1).time, 0.95),
            `${name}: scheduling must keep the 0.05-second interval`);
        }
        reports.push({ scenario: name, launches: launches().length });
      }

      reset(3);
      click();
      tick(0.05);
      targets[2].mesh.position.z = 500;
      tick(0);
      tick(0.05);
      ensure(launches().length === 0 && game.missileAmmo === 3, 'Leaving the screen must not trigger an early launch');
      tick(0.05);
      ensure(launches().length === 1 && launches()[0].target === 2, 'Offscreen locked target must retain its place in the launch queue');
      tick(0.1);
      ensure(launches().length === 3 && game.missileAmmo === 2, 'Offscreen target must launch once with the full salvo');
      reports.push({ scenario: 'locked target leaves screen', launches: launches().length });

      reset(3);
      click();
      tick(0.05);
      targets[2].alive = false;
      tick(0.2);
      ensure(launches().length === 2 && launches().every(event => event.target !== 2) && game.missileAmmo === 2,
        'Dead locked target must be skipped without wasting a missile');
      reset(2);
      click();
      tick(0.05);
      targets.forEach(target => { target.alive = false; });
      tick(0.5);
      ensure(launches().length === 0 && game.missileAmmo === 3, 'No surviving targets must cost no ammo');
      reports.push({ scenario: 'targets die before launch' });

      for (const [count, ammo, type] of [[0, 3, 'heli'], [2, 0, 'heli'], [2, 3, 'tank']]) {
        reset(count, ammo);
        targets.forEach(target => { target.type = type; });
        click();
        tick(1);
        ensure(events.length === 0 && game.missileAmmo === ammo, 'No target, no ammo, or ground enemies must not start a salvo');
      }
      reset(2, 1);
      click();
      tick(0.05);
      game.missileAmmo = 0;
      tick(0.5);
      ensure(launches().length === 0 && game.missileAmmo === 0, 'Ammo exhausted before launch must stop the salvo');
      reports.push({ scenario: 'empty targets, ground targets, no ammo' });

      reset(2);
      click();
      tick(0.05);
      game.state = 'paused';
      game.input.setPaused(true);
      tick(1);
      click();
      ensure(locks().length === 1 && launches().length === 0, 'Pause and paused clicks must not advance or replace the salvo');
      game.state = 'playing';
      game.input.setPaused(false);
      tick(0.05);
      tick(0.05);
      ensure(launches().length === 2 && game.missileAmmo === 2, 'Resume must finish the pending salvo');
      reports.push({ scenario: 'pause and resume', launches: launches().length });

      reset(3);
      click();
      tick(0.05);
      targets[2].mesh.position.z = 500;
      click();
      tick(0.049);
      ensure(launches().length === 0, 'A replacement click must restart the lock timer');
      tick(0.101);
      ensure(launches().length === 2 && launches().every(event => event.target !== 2) && game.missileAmmo === 2,
        'A replacement click must discard unfinished old locks');
      reset(2);
      click();
      tick(0.05);
      game._clearMissiles();
      tick(1);
      ensure(launches().length === 0 && game.missileAmmo === 3
        && [...game.ui.markers.values()].every(marker => !marker.classList.contains('patch3-locked')),
        'Clearing missiles must discard the pending sequence and yellow markers');
      reports.push({ scenario: 'replacement click and cleanup' });
      return reports;
    } finally {
      game._clearMissiles();
      targets.forEach(target => target.mesh.removeFromParent());
      game.enemyManager.enemies = [];
      game.ui.updateMarkers([], game.camera);
      game.stage.buildings = buildings;
      game.audio.playMissileLock = playLock;
      game._fireAirMissile = fireAir;
    }
  });
  assert.deepEqual(errors, []);
  console.log(`Left-click launches and visible downward impacts passed on ${reports.length} routes.`);
  console.log(JSON.stringify({ automaticAirMissileSalvos: 'passed', reports: salvoReports }, null, 2));
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
