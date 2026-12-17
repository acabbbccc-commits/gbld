import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const output = fileURLToPath(new URL('../artifacts/feature-upgrade/', import.meta.url));
const server = createServer(async (request, response) => {
  try {
    const name = new URL(request.url, 'http://localhost').pathname;
    const file = path.resolve(root, '.' + (name === '/' ? '/index.html' : name));
    if (path.relative(root, file).startsWith('..')) { response.writeHead(403).end(); return; }
    response.setHeader('Content-Type', path.extname(file) === '.js' ? 'text/javascript' : path.extname(file) === '.html' ? 'text/html' : 'application/octet-stream');
    response.end(await readFile(file));
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  let page = await browser.newPage();
  await page.setViewport({ width: 800, height: 600 });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('aerial-assault-parts-v1-test', JSON.stringify({ version: 1, stages: { shibuya: {
      gold: 30000, owned: ['rapid-feed', 'long-sight', 'combat-record'], equipped: ['rapid-feed', 'long-sight', 'combat-record'], receipts: [],
    } } }));
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/?test`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => window.game?.stage && !document.querySelector('[data-difficulty="easy"]').disabled, { timeout: 180000 });
  console.log('CHECK: initial map loaded');
  await page.evaluate(() => { window.game._animate = () => {}; });
  await page.evaluate(() => new Promise(requestAnimationFrame));
  assert.equal(await page.$$eval('[data-parts-action="buy"]', nodes => nodes.length), 15);
  await page.evaluate(() => window.game._startGame('easy'));
  await page.waitForFunction(() => window.game.state === 'playing', { timeout: 120000 });
  const report = await page.evaluate(() => {
    const g = window.game;
    const initial = g.getSortieParts();
    g.input.isShooting = true;
    for (let i = 0; i < 30; i++) g._update(.05);
    g.player.score = 1234;
    g.state = 'gameover'; g._showResults(false);
    g.replayRecording.capture(g, 0, true);
    return { equipped: initial.equipped, frames: g.replayRecording.frames.length, bytes: g.replayRecording.bytes,
      events: g.replayRecording.events.length, save: localStorage.getItem('aerial-assault-parts-v1-test'),
      backup: Boolean(localStorage.getItem('aerial-assault-parts-v1-test-before-v2')),
      testHud: document.querySelector('[data-patch24-hud]')?.style.display || 'absent' };
  });
  console.log('CHECK: initial recording', report.frames, report.bytes);
  assert.deepEqual(report.equipped, ['rapid-feed', 'combat-record']);
  assert(report.frames > 2); assert(report.backup); assert(report.bytes <= 128 * 1024 * 1024);
  assert.notEqual(report.testHud, 'block');
  const before = JSON.parse(report.save);
  assert.equal(before.stages.shibuya.gold, 31234);
  await page.click('[data-replay-start]');
  assert.equal(await page.evaluate(() => window.game.state), 'replay');
  // Resume the existing RAF entry after deliberately stopping continuous game updates.
  await page.evaluate(async () => {
    // Dynamic module import is unavailable in the distribution bundle; call
    // the installed class method through its prototype.
    Object.getPrototypeOf(window.game)._animate.call(window.game);
  });
  await page.waitForSelector('[data-replay-controls]');
  for (const label of ['Forward', 'Side', 'Elevated angle', 'Enemy view', 'Change capture position', 'Next enemy']) {
    await page.evaluate(text => [...document.querySelectorAll('[data-replay-controls] button')].find(b => b.textContent === text).click(), label);
    await page.evaluate(() => Object.getPrototypeOf(window.game)._animate.call(window.game));
  }
  await mkdir(output, { recursive: true });
  await page.evaluate(() => {
    [...document.querySelectorAll('[data-replay-controls] button')].find(b => b.textContent === 'Elevated angle').click();
    Object.getPrototypeOf(window.game)._animate.call(window.game);
  });
  await page.screenshot({ path: path.join(output, 'replay.png') });
  console.log('CHECK: replay cameras rendered');
  await page.evaluate(() => [...document.querySelectorAll('[data-replay-controls] button')].find(b => b.textContent === 'Back to results').click());
  assert.equal(await page.evaluate(() => window.game.state), 'gameover');
  assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem('aerial-assault-parts-v1-test'))), before);
  await page.evaluate(() => { window.game._showResults(false); window.game._restartGame(); });
  assert.equal(await page.evaluate(() => window.game.replayRecording), null);
  for (const [stageId, mapType] of [['shibuya', 'json'], ['shinjuku', 'glb']]) {
    // Keep the large-city check independent of prior software-WebGL allocations.
    if (stageId === 'shinjuku') {
      await browser.close();
      browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
      page = await browser.newPage();
      await page.setViewport({ width: 800, height: 600 });
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.address().port}/?test`, { waitUntil: 'domcontentloaded', timeout: 120000 });
      await page.waitForFunction(() => window.game?.stage && !document.querySelector('[data-difficulty="easy"]').disabled, { timeout: 180000 });
      await page.evaluate(() => { window.game._animate = () => {}; });
      await page.evaluate(() => new Promise(requestAnimationFrame));
    }
    console.log('CHECK: loading', stageId, mapType);
    await page.evaluate(async ({ stageId, mapType }) => {
      const g = window.game;
      const routeId = g.ui.stages.find(stage => stage.id === stageId).routes.at(-1).id;
      await g._selectStageRoute(stageId, routeId, true, mapType);
      await g.stage.ready;
      g._startGame('easy');
    }, { stageId, mapType });
    await page.waitForFunction(() => window.game.state === 'playing', { timeout: 120000 });
    console.log('CHECK: recording', stageId, mapType);
    const count = await page.evaluate(() => {
      const g = window.game;
      for (let i = 0; i < 6; i++) g._update(.05);
      g.state = 'gameover'; g._showResults(false);
      g.replayRecording.capture(g, 0, true);
      return g.replayRecording.frames.length;
    });
    assert(count > 1, `${stageId}/${mapType}: missing frames`);
    await page.click('[data-replay-start]');
    await page.evaluate(() => {
      Object.getPrototypeOf(window.game)._animate.call(window.game);
      [...document.querySelectorAll('[data-replay-controls] button')].find(b => b.textContent === 'Back to results').click();
      window.game._restartGame();
    });
    console.log('CHECK: replay passed', stageId, mapType);
  }
  assert.deepEqual(errors, []);
  console.log('PASS browser: v1 migration, 2-socket normal sortie, Shibuya GLB/JSON + Shinjuku GLB recording/render, camera controls, result return, unchanged rewards and cleanup.');
  console.log(JSON.stringify(report, null, 2));
} finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
