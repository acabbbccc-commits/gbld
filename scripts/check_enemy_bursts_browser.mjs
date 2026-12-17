import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import puppeteer from 'puppeteer';

const fixture = JSON.parse(await readFile(new URL('../shibuya_panels.json', import.meta.url), 'utf8'));
fixture.buildings = fixture.buildings.slice(0, 1);
fixture.appearance.images = fixture.appearance.images.map(() => 'data:image/svg+xml;base64,' +
  Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="100%" height="100%" fill="gray"/></svg>').toString('base64'));
const route = { stageId: 'shibuya', routes: [{ id: 'enemy-burst-verification', name: 'Enemy burst verification',
  pathPoints: [[0, 4, 0], [0, 4, 180], [100, 4, 280], [200, 4, 280]],
  bossRoute: { pathPoints: [[200, 4, 280], [200, 4, 400], [180, 4, 520]] },
  useDefaultEngagements: false, engagementStops: [], routeEnemies: [], railSpeed: 14 }] };
const server = await createServer({ configFile: false, optimizeDeps: { entries: ['src/main.js'] },
  server: { host: '127.0.0.1', port: 0, hmr: false }, logLevel: 'error' });
await server.listen();
let browser;
try {
  browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.evaluateOnNewDocument(() => { window.requestAnimationFrame = () => 0; });
  await page.setRequestInterception(true);
  page.on('request', request => {
    const pathname = new URL(request.url()).pathname;
    if (pathname === '/shibuya_panels.json') request.respond({ contentType: 'application/json', body: JSON.stringify(fixture) });
    else if (['/route_shibuya.json', '/route.json'].includes(pathname)) request.respond({ contentType: 'application/json', body: JSON.stringify(route) });
    else if (['/route_shinjuku.json', '/daiba_route.json'].includes(pathname)) request.respond({ status: 404, body: '' });
    else request.continue();
  });
  await page.goto(server.resolvedUrls.local[0] + '?test', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.game && !document.querySelector('[data-difficulty="easy"]').disabled, { timeout: 120000 });
  const report = await page.evaluate(async () => {
    const { CONFIG } = await import('/src/config.js');
    const { Enemy } = await import('/src/Enemy.js');
    const T = await import('/node_modules/three/build/three.module.js');
    const game = window.game;
    const ensure = (condition, message) => { if (!condition) throw new Error(message); };
    const modes = [];
    for (const mode of ['single-c', 'double-c', 'pair-ac']) {
      game._restartGame();
      game._startGame('easy', { startAtBoss: 'final', bossBattle: mode });
      game._update(.01);
      const bosses = game.enemyManager.engagementEnemies.filter(enemy => enemy.type === 'bossC');
      ensure(bosses.length === (mode === 'double-c' ? 2 : 1), 'Boss C instances: ' + mode);
      for (const boss of bosses) {
        boss.attackTimer = 0;
        for (const gap of ['normal', .18, .18, 'normal', 'normal']) {
          const attack = boss.update(boss.attackTimer || .001, game.player.mesh.position, game.camera);
          ensure(attack, 'Attack through full patch chain: ' + mode);
          ensure(attack.origin.distanceTo(boss.spiderTank.muzzle.getWorldPosition(new T.Vector3())) < 1e-8,
            'Every burst shot must use the real cannon muzzle');
          ensure(attack.target.equals(game.player.mesh.position), 'Every shot must use the latest target');
          if (gap === 'normal') ensure(boss.attackTimer >= boss.attackInterval * .8 && boss.attackTimer <= boss.attackInterval * 1.2,
            'Final shot must retain normal cooldown');
          else ensure(boss.attackTimer === gap, 'Triple-shot gap');
        }
        const timer = boss.attackTimer;
        ensure(boss.update(0, game.player.mesh.position, game.camera) === null && boss.attackTimer === timer, 'Paused boss');
      }
      modes.push({ mode, checkedBosses: bosses.length });
    }
    CONFIG.enemyAttackPatterns.heli = { shotCounts: [3], shotInterval: .11 };
    const heli = new Enemy(game.scene, 'heli', new T.Vector3(0, 26, 0), 'hard', game.stageConfig);
    try {
      heli.attackTimer = 0;
      const before = game.enemyManager.enemyProjectiles.length;
      for (let i = 0; i < 3; i++) {
        const attack = heli.update(heli.attackTimer || .001, game.player.mesh.position, game.camera);
        ensure(attack, 'Configured ordinary helicopter fires');
        const projectile = game.enemyManager._createProjectile(attack);
        ensure(projectile.mesh.name === 'patch11-enemy-projectile', 'Existing projectile model path');
        if (i < 2) ensure(heli.attackTimer === .11, 'Helicopter burst interval');
        else ensure(heli.attackTimer >= heli.attackInterval * .8, 'Helicopter final cooldown');
      }
      ensure(game.enemyManager.enemyProjectiles.length === before + 3, 'Three real helicopter projectiles');
    } finally {
      delete CONFIG.enemyAttackPatterns.heli;
      heli.dispose();
    }
    game.renderer.render(game.scene, game.camera);
    return { modes, helicopterBurst: true, realMuzzles: true, stockProjectilePath: true, pause: true };
  });
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ...report, errors }, null, 2));
} finally {
  await browser?.close();
  await server.close();
}
