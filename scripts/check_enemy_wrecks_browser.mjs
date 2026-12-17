import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const output = fileURLToPath(new URL('../artifacts/', import.meta.url));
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
  await page.setViewport({ width: 1320, height: 920 });
  await page.evaluateOnNewDocument(() => { window.requestAnimationFrame = () => 0; });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(`http://127.0.0.1:${server.address().port}/?test`, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.game && !document.querySelector('[data-difficulty="easy"]').disabled);
  const report = await page.evaluate(() => {
    const game = window.game;
    const ensure = (condition, message) => { if (!condition) throw new Error(message); };
    ensure(!document.getElementById('patch6-gpu-toggle'), 'Retired GPU control must be absent');
    ensure(!document.getElementById('patch5-destruction-count'), 'Retired effect-count control must be absent');
    ensure(!window.performanceLog, 'FPS capture must not be attached');
    game._startGame('easy');
    const manager = game.enemyManager;
    manager._spawnEncounter(game.stageConfig.engagements[0], .18, game.stage, 0);
    const Enemy = manager.enemies[0].constructor;
    manager.reset();
    const types = ['heli', 'tank', 'ground', 'bossA', 'bossB'];
    const enemies = types.map((type, index) => {
      const position = game.player.mesh.position.clone();
      position.x += index * 7;
      position.y = game.stageConfig.groundLevel + (['heli', 'bossA'].includes(type) ? 26 : 0);
      const enemy = new Enemy(game.scene, type, position, 'easy', game.stageConfig);
      enemy.onDestroyed = destroyed => manager.recordDestroyed(destroyed.type);
      enemy.encounterIndex = -1;
      manager.enemies.push(enemy);
      (index % 2 ? manager.routeEnemies : manager.engagementEnemies).push(enemy);
      return enemy;
    });
    const cloneIntact = enemy => {
      const model = enemy.mesh.clone();
      model.traverse(part => {
        if (!part.isMesh) return;
        part.material = Array.isArray(part.material) ? part.material.map(material => material.clone()) : part.material.clone();
      });
      return model;
    };
    const live = enemies.map(cloneIntact);
    for (const enemy of enemies) {
      ensure(enemy.takeDamage(99999, { destructionEffects: false }) === enemy.scoreValue, 'Score changed');
      ensure(enemy.mesh.children.length === 1 && enemy.mesh.children[0].name === 'patch8-wreck', `No wreck: ${enemy.type}`);
    }
    for (let frame = 0; frame < 110; frame++) manager.update(1 / 60, game.player.mesh.position, game.camera);
    const snapshots = enemies.map(enemy => enemy.mesh.clone());
    const stats = enemies.map(enemy => ({ type: enemy.type, meshes: enemy.mesh.children.length,
      triangles: enemy.mesh.children[0].geometry.attributes.position.count / 3 }));
    const material = enemies[0].mesh.children[0].material;
    ensure(enemies.every(enemy => enemy.mesh.children[0].material === material), 'Shared material lost');

    // Exercise the actual Patch2 chase boss and its own update method.
    manager.checkSpawns(1, game.stage, game.player.mesh.position);
    const boss = manager.enemies.find(enemy => enemy.type === 'bossC');
    ensure(boss?.spiderTank, 'Actual chase boss did not spawn');
    live.push(cloneIntact(boss));
    ensure(boss.takeDamage(99999, { destructionEffects: false }) === boss.scoreValue, 'Boss C score changed');
    const pooled = boss.mesh.children[0];
    for (let frame = 0; frame < 35; frame++) manager.update(1 / 60, game.player.mesh.position, game.camera);
    ensure(boss.mesh.children[0] === pooled && pooled.material === material, 'Boss C wreck update failed');
    snapshots.push(boss.mesh.clone());
    stats.push({ type: 'bossC', meshes: 1, triangles: pooled.geometry.attributes.position.count / 3 });

    // Render a gallery using the game's renderer; only the two model draws in
    // each cell are present, so draw-call verification is independent of the map.
    const gallery = new game.scene.constructor();
    gallery.background = game.scene.background.clone().setHex(0x172128);
    for (const light of game.scene.children.filter(child => child.isAmbientLight || child.isDirectionalLight)) {
      const clone = light.clone(); clone.intensity = light.isAmbientLight ? 1.6 : 2.1; gallery.add(clone);
    }
    const camera = new game.camera.constructor(43, 440 / 410, .1, 100);
    camera.position.set(9, 6, 11); camera.lookAt(0, 1, 0); camera.updateMatrixWorld(true);
    const factors = [.8, .65, 1.1, .42, .3, .42];
    const labels = ['Enemy helicopter', 'Tank', 'Infantry', 'Boss A', 'Boss B', 'Boss C'];
    game._restartGame();
    ensure(!game.scene.getObjectByName('patch8-wreck'), 'Restart leaked a wreck');
    document.querySelectorAll('body > *').forEach(element => {
      if (element !== game.renderer.domElement) element.style.display = 'none';
    });
    const heading = document.createElement('div');
    heading.textContent = 'Patch8 — Combat model → Destroyed model';
    heading.style.cssText = 'position:fixed;top:16px;left:24px;color:#e3eef2;font:600 24px sans-serif;pointer-events:none';
    document.body.append(heading);
    game.renderer.setSize(1320, 920);
    game.renderer.setScissorTest(true);
    const calls = [];
    for (let index = 0; index < snapshots.length; index++) {
      const intact = live[index], wreck = snapshots[index];
      intact.scale.multiplyScalar(factors[index]);
      wreck.scale.multiplyScalar(factors[index]);
      intact.position.set(-2.2, ['heli', 'bossA'].includes(types[index]) ? 1.5 : 0, 0);
      wreck.position.set(2.2, (wreck.position.y - game.stageConfig.groundLevel) * factors[index], 0);
      intact.rotation.y = -.3;
      wreck.rotation.y = -.3;
      gallery.add(intact, wreck);
      const x = index % 3 * 440, y = index < 3 ? 460 : 10;
      game.renderer.setViewport(x, y, 440, 410);
      game.renderer.setScissor(x, y, 440, 410);
      gallery.remove(intact);
      game.renderer.render(gallery, camera);
      ensure(game.renderer.info.render.calls === 1, `${stats[index].type} wreck is not one draw call`);
      gallery.add(intact);
      game.renderer.render(gallery, camera);
      calls.push(game.renderer.info.render.calls);
      gallery.remove(intact, wreck);
      const label = document.createElement('div');
      label.innerHTML = `<b>${labels[index]}</b><br><span style="font-size:13px;color:#91a5b1">In combat / Destroyed ${stats[index].triangles}Triangle</span>`;
      label.style.cssText = `position:fixed;left:${x + 20}px;top:${index < 3 ? 66 : 516}px;color:#e3eef2;font:600 18px sans-serif;pointer-events:none`;
      document.body.append(label);
    }
    game.renderer.setScissorTest(false);
    ensure(calls.every(count => count > 1), 'Gallery did not render');
    return { stats, drawCalls: calls, investigationControlsRemoved: true, restart: true };
  });
  assert.deepEqual(errors, []);
  await mkdir(output, { recursive: true });
  await page.screenshot({ path: path.join(output, 'patch8-wrecks-preview.png') });
  console.log(JSON.stringify(report, null, 2));
  console.log(`Preview: ${path.join(output, 'patch8-wrecks-preview.png')}`);
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
