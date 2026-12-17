import assert from 'node:assert/strict';
import { createServer } from 'vite';
import puppeteer from 'puppeteer';

const server = await createServer({ configFile: false,
  optimizeDeps: { entries: ['src/main.js'] },
  server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;
try {
  browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.resolvedUrls.local[0] + '?test', { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.game && !document.querySelector('[data-difficulty="easy"]').disabled);
  await page.click('[data-difficulty="easy"]');
  await page.evaluate(async () => {
    window.game._animate = () => {};
    await new Promise(requestAnimationFrame);
  });
  const reports = await page.evaluate(async () => {
    const THREE = await import('/node_modules/three/build/three.module.js');
    const { Enemy } = await import('/src/Enemy.js');
    const { CONFIG } = await import('/src/config.js');
    const game = window.game;
    const reports = [];
    const ensure = (condition, message) => { if (!condition) throw new Error(message); };
    for (const route of game.stageDefinition.routes) {
      game.state = 'start';
      game._selectStageRoute(game.stageDefinition.id, route.id);
      await game.stage.ready;
      game._startGame('easy');
      game.enemyManager.reset();
      const ground = game.stageConfig.groundLevel;
      const minHeight = game.stageConfig.altitudeMotion?.minHeight ?? game.stageConfig.playerHeight;
      let shots = 0;
      let minimumClearance = Infinity;
      // Sample real city collision meshes at minimum flight altitude, including turns.
      for (const progress of [0, 0.1, 0.25, 0.5, 0.75, 0.9, 0.99]) {
        const point = game.stage.curve.getPointAt(progress);
        point.y = minHeight;
        const forward = game.stage.curve.getTangentAt(progress);
        forward.y = 0;
        forward.normalize();
        for (const bank of [-1.08, 0, 1.08]) {
          game.player.mesh.position.copy(point);
          game.player.mesh.rotation.set(0.15, Math.atan2(forward.x, forward.z), bank);
          game.camera.position.copy(point).addScaledVector(forward, -3);
          game.camera.position.y += 0.6;
          game.camera.lookAt(point.clone().addScaledVector(forward, 20));
          game.camera.updateMatrixWorld(true);
          game.player.raycaster.setFromCamera(new THREE.Vector2(0, 0), game.camera);
          const origin = game.player.getMissileLaunchPosition();
          ensure(origin.y < point.y, `${route.id}: launcher must be below helicopter`);
          ensure(origin.y >= ground + 1, `${route.id}: launcher must clear the street`);
          const projected = origin.clone().project(game.camera);
          ensure(projected.y < -0.3, `${route.id}: launcher must leave the center of the view`);
          // Camera shake and aim must not move the physical launch tubes.
          game.camera.position.x += 2;
          game.camera.rotateZ(0.5);
          ensure(origin.distanceTo(game.player.getMissileLaunchPosition()) < 1e-8,
            'Launcher must stay attached to helicopter when camera moves');
          for (const dt of [1 / 60, 0.05]) {
            game._clearMissiles();
            game.missileAmmo = 1;
            game._fireRocket();
            const rocket = game.missiles[0];
            ensure(rocket.mesh.position.distanceTo(origin) < 1e-8, 'Rocket must start at belly launcher');
            const obstruction = new THREE.Raycaster(origin, rocket.velocity.clone().normalize(), 0,
              rocket.velocity.length() * dt).intersectObjects(game.stage.buildings, false)[0];
            game._updateMissiles(dt);
            ensure((rocket.mesh.parent || obstruction) && rocket.mesh.position.distanceTo(origin) > 1,
              `${route.id}/${progress}/${bank}/${dt}: rocket must fly instead of hitting ground at launch; `
              + JSON.stringify({ origin: origin.toArray(), position: rocket.mesh.position.toArray(),
                velocity: rocket.velocity.toArray(), obstruction: obstruction?.point.toArray() }));
            ensure(rocket.mesh.position.y > ground, 'Rocket must remain above ground');
            game._clearMissiles();
            const targetPoint = point.clone().addScaledVector(forward, 30);
            targetPoint.y = point.y + 10;
            const target = new Enemy(game.scene, 'heli', targetPoint, 'easy', game.stageConfig);
            game.enemyManager.enemies = [target];
            for (const index of [0, 1]) {
              const tubeOrigin = game.player.getMissileLaunchPosition(index);
              minimumClearance = Math.min(minimumClearance, tubeOrigin.y - ground);
              ensure(tubeOrigin.y >= ground + 1, 'Both banked tubes must clear the street');
              game._fireAirMissile(target, index);
              const missile = game.scene.children.filter(item => item.name === 'patch3-air-missile').at(-1);
              ensure(missile.position.distanceTo(tubeOrigin) < 1e-8, 'Missile must start at its belly tube');
              game._updateMissiles(dt);
              ensure(missile.parent && missile.position.distanceTo(tubeOrigin) > 1,
                `${route.id}/${progress}/${bank}: air missile must fly from either tube`);
              ensure(missile.position.y > ground, 'Air missile must remain above ground');
              game._clearMissiles();
              shots++;
            }
            target.dispose();
            game.enemyManager.enemies = [];
            shots++;
          }
        }
      }
      // Verify complete flights at minimum altitude without city obstacles:
      // horizontal rockets reach their range and air missiles hit a live target.
      const buildings = game.stage.buildings;
      game.stage.buildings = [];
      game.player.mesh.position.set(0, minHeight, 0);
      game.player.mesh.rotation.set(0, 0, 0);
      game.camera.position.set(0, minHeight + 0.6, -3);
      game.camera.lookAt(0, minHeight + 0.6, 30);
      game.camera.updateMatrixWorld(true);
      game.player.raycaster.setFromCamera(new THREE.Vector2(), game.camera);
      game.missileAmmo = 1;
      game._fireRocket();
      let impact;
      const detonate = game._detonateMissile;
      game._detonateMissile = (rocket, point) => { impact = point.clone(); detonate.call(game, rocket, point); };
      const launch = game.missiles[0].mesh.position.clone();
      for (let frame = 0; frame < 120 && game.missiles.length; frame++) game._updateMissiles(1 / 60);
      game._detonateMissile = detonate;
      ensure(impact && Math.abs(impact.distanceTo(launch) - 80) < 1e-6,
        'Low-flight rocket must reach maximum range when aimed horizontally');
      for (const index of [0, 1]) {
        const target = new Enemy(game.scene, 'heli', new THREE.Vector3(0, minHeight + 10, 30), 'easy', game.stageConfig);
        game.enemyManager.enemies = [target];
        const hp = target.hp;
        const damageCalls = [];
        const takeDamage = target.takeDamage;
        target.takeDamage = function (damage) {
          damageCalls.push(damage);
          return takeDamage.call(this, damage);
        };
        game._fireAirMissile(target, index);
        const missile = game.scene.children.filter(item => item.name === 'patch3-air-missile').at(-1);
        for (let frame = 0; frame < 120 && target.hp === hp; frame++) game._updateMissiles(1 / 60);
        ensure(damageCalls.length === 1 && damageCalls[0] === CONFIG.missile.damage,
          'Low-flight missile must damage its airborne target once; '
          + JSON.stringify({ route: route.id, ground, minHeight, index, hp, remainingHP: target.hp,
            target: target.mesh.position.toArray(), missile: missile.position.toArray(),
            inFlight: Boolean(missile.parent), damageCalls, configuredDamage: CONFIG.missile.damage }));
        game._clearMissiles();
        target.dispose();
      }
      game.enemyManager.enemies = [];
      game.stage.buildings = buildings;
      reports.push({ route: route.id, shots, minimumClearance, fullFlights: 3 });
    }
    return reports;
  });
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, reports }, null, 2));
} finally {
  await browser?.close();
  await server.close();
}
