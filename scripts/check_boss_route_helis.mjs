import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'vite';
import puppeteer from 'puppeteer';

const fixture = JSON.parse(await readFile(new URL('../shibuya_panels.json', import.meta.url), 'utf8'));
fixture.buildings = fixture.buildings.slice(0, 1);
fixture.appearance.images = fixture.appearance.images.map(() => 'data:image/svg+xml;base64,' +
  Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>').toString('base64'));
const route = { stageId: 'shibuya', routes: [{ id: 'heli-check', name: 'Heli check',
  pathPoints: [[0,4,0],[0,4,120],[120,4,160]],
  bossRoute: { pathPoints: [[120,4,160],[120,4,340],[200,4,500],[320,4,500]] },
  useDefaultEngagements: false, engagementStops: [], routeEnemies: [], railSpeed: 28 }] };
const server = await createServer({ configFile: false, optimizeDeps: { entries: ['src/main.js'] },
  server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;
try {
  browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') console.error(message.text()); });
  await page.setViewport({ width: 1280, height: 900 });
  await page.evaluateOnNewDocument(() => { window.requestAnimationFrame = () => 0; });
  await page.setRequestInterception(true);
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path === '/shibuya_panels.json') request.respond({ contentType: 'application/json', body: JSON.stringify(fixture) });
    else if (['/route_shibuya.json', '/route.json'].includes(path)) request.respond({ contentType: 'application/json', body: JSON.stringify(route) });
    else if (['/route_shinjuku.json', '/daiba_route.json'].includes(path)) request.respond({ status: 404, body: '' });
    else request.continue();
  });
  await page.goto(server.resolvedUrls.local[0] + '?test', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.game && !document.querySelector('[data-difficulty="easy"]').disabled, { timeout: 120000 });
  const report = await page.evaluate(async () => {
    const game = window.game;
    const T = await import('/node_modules/three/build/three.module.js');
    const ensure = (condition, message) => { if (!condition) throw new Error(message); };
    const helis = () => game.enemyManager.enemies.filter(enemy => enemy.patch29Heli);
    const history = () => game.enemyManager.spawnHistory.filter(entry => entry.patch29Heli);
    const step = () => game._update(.05);
    const prepare = options => {
      game._startGame('easy', options);
      game.input.stopShooting();
      game.player.invincibleTimer = Infinity;
    };
    prepare({ bossBattle: 'single-a' });
    for (let i = 0; i < 20; i++) step();
    ensure(helis().length === 0, 'No boss waves on the city rail');
    const modes = [];
    for (const mode of ['single-a', 'single-c', 'single-f', 'double-e', 'pair-af']) {
      prepare({ startAtBoss: 'final', bossBattle: mode });
      ensure(helis().length === 0, 'No waves during shortcut zero-dt setup');
      for (let i = 0; i < 500 && helis().length < 8; i++) step();
      ensure(helis().length >= 8, mode + ': repeated waves during movement');
      ensure(helis().length <= 32, 'Enemy cap');
      const anchored = helis()[0], anchor = anchored.mesh.position.clone();
      for (let i = 0; i < 20; i++) step();
      ensure(anchored.mesh.position.distanceTo(anchor) < 1e-9, mode + ': heli does not follow player or boss');
      ensure(anchored.basePosition.distanceTo(anchor) < 1e-9, 'Fixed spawn anchor');
      ensure(anchored.boundingSphere.center.distanceTo(anchor) < 1e-9, 'Hit sphere follows the fixed mesh');
      const count = history().length;
      const frozen = helis().map(enemy => enemy.mesh.position.toArray());
      for (let i = 0; i < 10; i++) game._update(0);
      ensure(history().length === count, 'Pause does not spawn');
      ensure(JSON.stringify(frozen) === JSON.stringify(helis().map(enemy => enemy.mesh.position.toArray())), 'Pause freezes all heli positions');

      // Use real heli firing and section cleanup, including delayed Patch22 shots.
      const manager = game.enemyManager;
      const boss = manager.enemies.find(enemy => /^boss/.test(enemy.type) && enemy.alive);
      let shot = null;
      for (let i = 0; i < 160 && !shot; i++) {
        for (const enemy of helis()) enemy.attackTimer = 0;
        step();
        shot = manager.enemyProjectiles.find(projectile => projectile.patch29Heli);
      }
      ensure(shot && shot.ownerEncounter === manager.currentSection, mode + ': heli shots survive section cleanup');
      const bossHp = manager.enemies.filter(enemy => /^boss/.test(enemy.type)).map(enemy => enemy.hp);
      const tracked = new Set(helis());
      let arrived = false, maxHelis = helis().length, frames = 0;
      for (; frames < 1800; frames++) {
        for (const enemy of helis()) tracked.add(enemy);
        step();
        maxHelis = Math.max(maxHelis, helis().length);
        if (helis().length === 0) { arrived = true; break; }
      }
      ensure(arrived, mode + ': arrival clears before reversing');
      ensure([...tracked].every(enemy => !manager.enemies.includes(enemy) && !enemy.mesh.parent), 'Old helis and wrecks disposed');
      ensure(!manager.enemyProjectiles.some(projectile => projectile.patch29Heli), 'Old heli bullets cleared');
      ensure(manager.enemies.filter(enemy => /^boss/.test(enemy.type)).every((enemy, i) => enemy.hp === bossHp[i]), 'Boss HP preserved at arrival');
      ensure(maxHelis <= 32, 'Bounded population through full leg');
      const beforeReturn = history().length;
      for (let i = 0; i < 1000 && !helis().length; i++) step();
      ensure(helis().length > 0 && history().length > beforeReturn, mode + ': new waves after turnaround');
      ensure(helis().every(enemy => !tracked.has(enemy)), 'Return trip uses fresh instances');
      const victim = helis()[0];
      const statsBefore = manager.getDestroyedStats().heli;
      victim.takeDamage(victim.hp);
      ensure(!victim.alive && manager.getDestroyedStats().heli === statsBefore + 1, 'Ordinary damage and kill accounting');
      ensure(victim.mesh.userData.patch8WreckType === 'heli', 'Existing wreck patch applies');
      modes.push({ mode, waves: history().length / 4, maxHelis, arrivalFrames: frames });
      manager.reset();
      ensure(helis().length === 0 && manager.routeEnemies.length === 0 && manager.enemyProjectiles.length === 0, 'Reset removes all state and scene objects');
    }
    prepare({ startAtBoss: 'final', bossBattle: 'pair-af' });
    for (let i = 0; i < 60 && !helis().length; i++) step();
    const bosses = game.enemyManager.enemies.filter(enemy => /^boss/.test(enemy.type));
    bosses[0].takeDamage(bosses[0].hp);
    step();
    ensure(helis().length > 0, 'Waves continue while the second boss lives');
    bosses[1].takeDamage(bosses[1].hp);
    step();
    ensure(helis().length === 0, 'Final boss death clears optional helis');
    return { modes, normalRailUnaffected: true, pause: true, fixedAnchors: true, cleanup: true,
      freshReturnWaves: true, reset: true, pairedBossVictory: true };
  });
  assert.deepEqual(errors, []);
  const output = new URL('../artifacts/boss-route-helis/', import.meta.url);
  await mkdir(output, { recursive: true });
  await writeFile(new URL('verification.json', output), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser?.close();
  await server.close();
}
