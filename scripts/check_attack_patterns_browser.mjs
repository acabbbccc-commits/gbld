import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import puppeteer from 'puppeteer';

const fixture = JSON.parse(await readFile(new URL('../shibuya_panels.json', import.meta.url), 'utf8'));
fixture.buildings = fixture.buildings.slice(0, 1);
fixture.appearance.images = fixture.appearance.images.map(() => 'data:image/svg+xml;base64,' +
  Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="100%" height="100%" fill="gray"/></svg>').toString('base64'));
const route = { stageId: 'shibuya', routes: [{ id: 'attack-pattern-check', name: 'Attack pattern check',
  pathPoints: [[0, 4, 0], [0, 4, 180], [100, 4, 280], [200, 4, 280]],
  bossRoute: { pathPoints: [[200, 4, 280], [200, 4, 400], [180, 4, 520]] },
  useDefaultEngagements: false, engagementStops: [], routeEnemies: [], railSpeed: 14 }] };
const server = await createServer({ configFile: false, optimizeDeps: { entries: ['src/main.js'] },
  server: { host: '127.0.0.1', port: 0, hmr: false }, logLevel: 'error' });
await server.listen();
let browser;
try {
  browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  console.log('CHECK: browser launched');
  const page = await browser.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.evaluateOnNewDocument(() => { window.requestAnimationFrame = () => 0; });
  await page.setRequestInterception(true);
  page.on('request', request => {
    const pathname = new URL(request.url()).pathname;
    if (pathname === '/shibuya_panels.json') request.respond({ contentType: 'application/json', body: JSON.stringify(fixture) });
    else if (['/route_shibuya.json', '/route.json'].includes(pathname)) request.respond({ contentType: 'application/json', body: JSON.stringify(route) });
    else if (pathname === '/route_shinjuku.json') request.respond({ status: 404, body: '' });
    else request.continue();
  });
  await page.goto(server.resolvedUrls.local[0] + '?test', { waitUntil: 'domcontentloaded' });
  console.log('CHECK: game page loaded');
  await page.waitForFunction(() => window.game && !document.querySelector('[data-difficulty="easy"]').disabled, { timeout: 120000, polling: 100 });
  console.log('CHECK: game ready');
  const report = await page.evaluate(async () => {
    const T = await import('/node_modules/three/build/three.module.js');
    const { Enemy } = await import('/src/Enemy.js');
    const { EnemyManager } = await import('/src/EnemyManager.js');
    const { ATTACK_DIFFICULTIES, ENEMY_ATTACK_LOADOUTS, ATTACK_PATTERNS } = await import('/src/EnemyAttackLoadouts.js');
    const { getHighSpeedFireState } = await import('/src/Patch22.js');
    const ensure = (condition, label) => { if (!condition) throw new Error(label); };
    const random = Math.random;
    Math.random = () => .5;
    const cases = [];
    try {
      for (const type of ['bossA', 'bossB', 'bossC', 'bossD', 'bossE', 'bossF']) {
        const scene = new T.Scene();
        const config = { groundLevel: 0, engagements: [], routeEnemies: [] };
        const manager = new EnemyManager(scene, config);
        const loadout = ENEMY_ATTACK_LOADOUTS[type];
        const weights = ATTACK_DIFFICULTIES.hell.weights;
        const weapon = Object.keys(loadout)[0];
        ENEMY_ATTACK_LOADOUTS[type] = Object.fromEntries(Object.keys(loadout).map(id =>
          [id, id === weapon ? ['normal1', 'fast10'] : ['normal1']]));
        ATTACK_DIFFICULTIES.hell.weights = Object.fromEntries(Object.keys(ATTACK_PATTERNS).map(id =>
          [id, id === 'fast10' ? 100000 : id === 'normal1' ? 1 : 0]));
        const target = new T.Vector3(0, 10, 40);
        try {
          const enemy = new Enemy(scene, type === 'bossC' ? 'bossB' : type, new T.Vector3(0, 20, 0), 'hell', config);
          if (type === 'bossC') enemy.type = type;
          if (enemy.weaponController) for (const [id, w] of enemy.weaponController.weapons) w.config.enabled = id === weapon;
          if (enemy.bossFWeapons) for (const w of enemy.bossFWeapons) w.enabled = w.id === weapon;
          manager.enemies.push(enemy); manager.engagementEnemies.push(enemy);
          const seen = new WeakSet(), times = [];
          let warned = false;
          for (let frame = 0; frame < 1800 && times.length < 10; frame++) {
            manager.update(.01, target);
            warned ||= getHighSpeedFireState(enemy).warning;
            for (const p of manager.enemyProjectiles) if (!seen.has(p)) {
              seen.add(p); times.push(frame * .01);
              ensure(p.projectileType === 'enemy-high-speed', type + ' explicit fast recipe');
              ensure(p.damage === 5, type + ' fast damage');
            }
          }
          ensure(times.length === 10, type + ' emits ten real bullets');
          ensure(warned, type + ' warning shown');
          for (let i = 1; i < times.length; i++) ensure(times[i] - times[i - 1] < .5, type + ' burst continuity');
          scene.add(new T.AmbientLight());
          window.game.camera.position.set(0, 20, 50); window.game.camera.lookAt(enemy.mesh.position);
          window.game.renderer.render(scene, window.game.camera);
          cases.push({ type, shots: times.length, first: times[0], last: times.at(-1) });
        } finally {
          manager.reset();
          ENEMY_ATTACK_LOADOUTS[type] = loadout; ATTACK_DIFFICULTIES.hell.weights = weights;
        }
      }
    } finally { Math.random = random; }
    return cases;
  });
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ cases: report, errors }, null, 2));
} finally {
  await browser?.close();
  await server.close();
}
