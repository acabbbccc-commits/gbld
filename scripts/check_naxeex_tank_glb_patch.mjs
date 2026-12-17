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
    response.setHeader('Content-Type', path.extname(filename) === '.js' ? 'text/javascript' :
      path.extname(filename) === '.html' ? 'text/html' : 'application/octet-stream');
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
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(`http://127.0.0.1:${server.address().port}/?test`, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.game && !document.querySelector('[data-difficulty="easy"]').disabled);
  const report = await page.evaluate(async () => {
    const game = window.game;
    game._startGame('easy');
    const manager = game.enemyManager;
    manager._spawnEncounter({ type: 'tank', composition: ['tank'], count: 1, t: 0 },
      .18, game.stage, 0);
    await new Promise(resolve => setTimeout(resolve, 0));
    manager.update(0, game.player.mesh.position, game.camera);
    const tank = manager.enemies.find(enemy => enemy.type === 'tank' && enemy.patchNaxeexTankModel);
    if (!tank) throw new Error('Animated Naxeex F80 Guard tank was not assigned');
    const clips = [...tank.patchNaxeexTankModel.actions.keys()].sort();
    const modelId = tank.mesh.userData.tankModelId;
    tank.takeDamage(99999);
    const deathState = tank.deathState;
    const replacedByWreck = Boolean(tank.mesh.getObjectByName('patch8-wreck'));
    for (let i = 0; i < 30; i++) manager.update(1 / 60, game.player.mesh.position, game.camera);
    return { modelId, clips, deathState, replacedByWreck, removed: !manager.enemies.includes(tank), errors };
  });
  assert.equal(report.modelId, 'naxeex_f80guard_model_animated');
  assert.deepEqual(report.clips, ['Cannon_Elevate', 'Track_Move', 'Turret_Rotate', 'Wheel_Roll']);
  assert.equal(report.deathState, 'burst');
  assert.equal(report.replacedByWreck, false);
  assert.equal(report.removed, true);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser?.close();
  server.close();
}
