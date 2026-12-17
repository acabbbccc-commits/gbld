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
  await page.evaluate(async () => {
    window.game._animate = () => {};
    await new Promise(requestAnimationFrame);
  });
  const report = await page.evaluate(async () => {
    const THREE = await import('/node_modules/three/build/three.module.js');
    const game = window.game;
    const ensure = (condition, message) => { if (!condition) throw new Error(message); };
    const reports = [];
    for (const dt of [1 / 60, 0.05]) {
      game._startGame('easy', { startAtBoss: 'final' });
      const boss = game.enemyManager.bossController.enemy;
      const spider = boss.spiderTank;
      boss.attackTimer = 1e6;
      const start = boss.mesh.position.clone();
      const ys = [], zs = [];
      let travelled = 0;
      for (let i = 0; i < Math.round(1 / dt); i++) {
        const previous = boss.mesh.position.clone();
        game.player.update(dt, game.input, game.effects, game.stage, game.stageConfig.railSpeed);
        game.enemyManager.update(dt, game.player.mesh.position, game.camera);
        travelled += Math.hypot(boss.mesh.position.x - previous.x, boss.mesh.position.z - previous.z);
        const foot = boss.mesh.worldToLocal(spider.legs[0].footPivot.getWorldPosition(new THREE.Vector3()));
        ys.push(foot.y); zs.push(foot.z);
        const a = spider.legs[0], b = spider.legs[1];
        ensure(Math.abs(a.footPivot.rotation.x + a.femurGroup.rotation.x + a.tibiaGroup.rotation.x) < 1e-10,
          'Foot must remain level during each step');
        const liftA = a.baseFemurPitch - a.femurGroup.rotation.x;
        const liftB = b.baseFemurPitch - b.femurGroup.rotation.x;
        ensure(Math.min(liftA, liftB) < 1e-10 && Math.max(liftA, liftB) > 0,
          'The two tripods must alternate their lifted legs');
      }
      const cycles = spider.walkCycle / (Math.PI * 2);
      const lift = Math.max(...ys) - Math.min(...ys);
      const swing = Math.max(...zs) - Math.min(...zs);
      ensure(travelled > 20, 'Boss must still move along the route: ' + JSON.stringify({dt,travelled,chord:start.distanceTo(boss.mesh.position),alive:boss.alive}));
      ensure(Math.abs(cycles - travelled / 8) < 1e-8, 'Walking cadence must follow actual travel');
      ensure(lift > 0.5 && swing > 1, 'Feet must visibly lift and swing relative to the moving chassis');
      const pose = () => spider.legs.map(leg => [leg.coxa.rotation.y, leg.femurGroup.rotation.x,
        leg.tibiaGroup.rotation.x, leg.footPivot.rotation.x]);
      const pausedPose = JSON.stringify(pose());
      const pausedCycle = spider.walkCycle;
      game.player.update(0, game.input, game.effects, game.stage, game.stageConfig.railSpeed);
      game.enemyManager.update(0, game.player.mesh.position, game.camera);
      ensure(spider.walkCycle === pausedCycle && JSON.stringify(pose()) === pausedPose,
        'Zero delta must freeze the gait');
      boss.update(dt, game.player.mesh.position, game.camera);
      ensure(spider.walkCycle === pausedCycle, 'Without route movement the feet must not keep walking');
      game.player.update(1000, game.input, game.effects, game.stage, game.stageConfig.railSpeed);
      boss.update(dt, game.player.mesh.position, game.camera);
      const end = boss.mesh.position.clone(), endCycle = spider.walkCycle;
      game.player.update(dt, game.input, game.effects, game.stage, game.stageConfig.railSpeed);
      boss.update(dt, game.player.mesh.position, game.camera);
      ensure(end.distanceTo(boss.mesh.position) === 0 && spider.walkCycle === endCycle && !spider.isMoving,
        'At the route start the enraged boss must stop walking');
      reports.push({ dt, travelled, cycles, footLift: lift, footSwing: swing });
    }
    return reports;
  });
  assert.deepEqual(errors, []);
  console.log(JSON.stringify(report, null, 2));
  console.log('Passed: distance-driven gait at 60/20 fps, alternating tripods, visible foot motion, pause, stationary boss, route endpoint.');
} finally {
  await browser?.close();
  await server.close();
}

