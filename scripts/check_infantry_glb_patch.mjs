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
  await page.evaluateOnNewDocument(() => { window.requestAnimationFrame = () => 0; });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(`http://127.0.0.1:${server.address().port}/?test`, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.game && !document.querySelector('[data-difficulty="easy"]').disabled);
  const report = await page.evaluate(async () => {
    const game = window.game;
    game._startGame('easy');
    const manager = game.enemyManager;
    const player = game.player.mesh.position;
    const found = new Map();
    for (let i = 0; i < 12 && found.size < 2; i++) {
      manager._spawnEncounter({ type: 'ground', t: 0, count: 1 }, .18, game.stage, 0);
      await new Promise(resolve => setTimeout(resolve, 0));
      manager.update(0, player, game.camera);
      for (const enemy of manager.enemies) {
        if (enemy.patchInfantryModelId) found.set(enemy.patchInfantryVariant, enemy);
      }
    }
    if (found.size !== 2) throw new Error(`Expected both infantry variants, got ${[...found.keys()]}`);
    const models = [...found.values()].map(enemy => ({
      variant: enemy.patchInfantryVariant,
      modelId: enemy.patchInfantryModelId,
      clips: [...enemy.patchInfantryAnimation.actions.keys()].sort(),
      hasSkinnedMesh: (() => { let value = false; enemy.mesh.traverse(part => { value ||= Boolean(part.isSkinnedMesh); }); return value; })(),
      isPatch8Wreck: Boolean(enemy.mesh.getObjectByName('patch8-wreck')),
    }));
    const victim = found.get('mobile') || found.values().next().value;
    victim.takeDamage(99999);
    if (victim.deathState !== 'patch32-glb-death') throw new Error(`Unexpected death state: ${victim.deathState}`);
    if (victim.mesh.getObjectByName('patch8-wreck')) throw new Error('Patch8 wreck replaced the infantry GLB');
    const deathBefore = victim.deathTimer;
    for (let i = 0; i < 90; i++) manager.update(1 / 60, player, game.camera);
    return { models, deathState: 'patch32-glb-death', deathBefore, removedAfterClip: !manager.enemies.includes(victim), errors };
  });
  assert.equal(report.models.length, 2);
  assert.ok(report.models.every(model => model.clips.join(',') === 'Death,Shoot,Walk'));
  assert.ok(report.models.every(model => model.hasSkinnedMesh));
  assert.ok(report.models.every(model => !model.isPatch8Wreck));
  assert.ok(report.removedAfterClip);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser?.close();
  server.close();
}
