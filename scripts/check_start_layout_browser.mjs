import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'vite';
import puppeteer from 'puppeteer';

const server = await createServer({ configFile: false, optimizeDeps: { entries: ['src/main.js'] },
  server: { host: '127.0.0.1', port: 0, hmr: false }, logLevel: 'error' });
await server.listen();
let browser;
try {
  browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewport({ width: 1440, height: 1000 });
  await page.evaluateOnNewDocument(() => {
    window.requestAnimationFrame = () => 0;
    localStorage.setItem('aerial-assault-parts-v1-test', JSON.stringify({ version: 2, stages: {
      shibuya: { gold: 40000, owned: [], equipped: [], receipts: [] },
    } }));
  });
  await page.goto(server.resolvedUrls.local[0] + '?test', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.game && !document.querySelector('[data-difficulty="easy"]').disabled,
    { timeout: 180000, polling: 100 });
  const geometry = () => page.evaluate(() => {
    const left = document.querySelector('.patch49-mission').getBoundingClientRect();
    const right = document.querySelector('.patch23-shop').getBoundingClientRect();
    const screen = document.querySelector('#start-screen');
    return { left: { x: left.x, y: left.y, right: left.right, bottom: left.bottom },
      right: { x: right.x, y: right.y }, overflow: screen.scrollWidth > screen.clientWidth,
      open: document.querySelector('.patch23-shop').open };
  });
  let box = await geometry();
  assert(box.left.right < box.right.x && Math.abs(box.left.y - box.right.y) < 1);
  assert(!box.overflow && box.open);
  assert.equal(await page.$eval('.patch49-mission #stage-select', el => el.value), 'shibuya');
  assert.equal(await page.$$eval('.patch49-mission [data-difficulty]', els => els.length), 7);
  const action = (type, id) => `.patch23-card [data-parts-action="${type}"][data-part-id="${id}"]`;
  await page.click(action('buy', 'rapid-feed'));
  await page.click(action('equip', 'rapid-feed'));
  const profile = () => page.evaluate(() => JSON.parse(localStorage.getItem('aerial-assault-parts-v1-test')).stages.shibuya);
  assert.equal((await profile()).gold, 20000);
  assert.deepEqual((await profile()).equipped, ['rapid-feed']);
  await page.click('.patch23-shop summary');
  assert((await geometry()).open);
  await page.click('[data-open-config]');
  assert.equal(await page.$eval('#start-screen', el => getComputedStyle(el).display), 'none');
  await page.click('[data-close-config]');
  assert.equal(await page.$eval('#start-screen', el => getComputedStyle(el).display), 'flex');
  await page.evaluate(() => window.game._waitForStage(window.game.stage));
  assert.equal(await page.$$eval('.patch49-layout', els => els.length), 1);
  await mkdir(new URL('../artifacts/patch49/', import.meta.url), { recursive: true });
  await page.$eval('#start-screen', el => { el.scrollTop = 0; });
  await page.screenshot({ path: new URL('../artifacts/patch49/start-desktop.png', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), fullPage: true });
  for (const width of [800, 390, 320]) {
    await page.setViewport({ width, height: 844 });
    box = await geometry();
    assert(box.right.y >= box.left.bottom && !box.overflow, `Stacked layout at ${width}px: ${JSON.stringify(box)}`);
  }
  await page.click(action('unequip', 'rapid-feed'));
  assert.deepEqual((await profile()).equipped, []);
  await page.click(action('equip', 'rapid-feed'));
  await page.$eval('#start-screen', el => { el.scrollTop = 0; });
  await page.screenshot({ path: new URL('../artifacts/patch49/start-mobile.png', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), fullPage: true });
  await page.click('[data-difficulty="easy"]');
  await page.waitForFunction(() => window.game.state === 'playing');
  assert.deepEqual(await page.evaluate(() => window.game.getSortieParts().equipped), ['rapid-feed']);
  assert.equal(await page.$eval('#start-screen', el => getComputedStyle(el).display), 'none');
  await page.evaluate(() => window.game._restartGame());
  assert((await geometry()).open);
  assert.deepEqual((await profile()).equipped, ['rapid-feed']);
  assert.deepEqual(errors, []);
  console.log('PASS: desktop/mobile layout, purchase/equip/unequip, CONFIG, repeated stage setup, sortie and return; no page errors.');
} finally {
  await browser?.close();
  await server.close();
}
