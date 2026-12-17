import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'vite';
import puppeteer from 'puppeteer';

const server = await createServer({ server: { host: '127.0.0.1', port: 0 } });
await server.listen();
let browser;
try {
  browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.game?.hangarPreview, { timeout: 180000 });
  const click = async (action, id = '') => {
    await page.$eval(`.patch23-card [data-parts-action="${action}"][data-part-id="${id}"]`, button => button.click());
  };
  await page.$eval('[data-parts-action="test-gold"]', button => button.click());
  await click('buy', 'rapid-feed'); await click('equip', 'rapid-feed');
  await click('buy', 'combat-record'); await click('equip', 'combat-record');
  const parts = () => page.evaluate(() => ({
    preview: game.hangarPreview.heli.getObjectByName('patch51-equipment').children.map(part => part.userData.partId),
    player: game.player.mesh.getObjectByName('patch51-equipment').children.map(part => part.userData.partId),
    state: game.state,
  }));
  assert.deepEqual(await parts(), { preview: ['rapid-feed', 'combat-record'], player: ['rapid-feed', 'combat-record'], state: 'start' });
  const initial = await page.evaluate(() => game.hangarPreview.pivot.rotation.y);
  await page.waitForFunction(y => game.hangarPreview.pivot.rotation.y !== y, {}, initial);
  await page.$eval('[data-hangar="rotate"]', button => button.click());
  await page.$eval('.patch51-viewport', node => node.scrollIntoView({ block: 'center' }));
  const rect = await page.$eval('.patch51-viewport', node => { const r = node.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  const before = await page.evaluate(() => game.hangarPreview.pivot.rotation.y);
  await page.mouse.move(rect.x, rect.y); await page.mouse.down();
  await page.mouse.move(rect.x + 70, rect.y + 20, { steps: 5 }); await page.mouse.up();
  assert(Math.abs(await page.evaluate(() => game.hangarPreview.pivot.rotation.y) - before) > 0.5);
  await click('unequip', 'rapid-feed');
  assert.deepEqual((await parts()).preview, ['combat-record']);
  assert.deepEqual((await parts()).player, ['combat-record']);
  await mkdir('artifacts/hangar', { recursive: true });
  await page.screenshot({ path: 'artifacts/hangar/desktop.png' });
  await page.setViewport({ width: 390, height: 844 });
  assert(await page.$eval('.patch51-viewport', node => node.getBoundingClientRect().width <= 390));
  await page.screenshot({ path: 'artifacts/hangar/mobile.png' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.game?.hangarPreview, { timeout: 180000 });
  assert.deepEqual((await parts()).preview, ['combat-record']);
  assert.deepEqual(errors, []);
  console.log('PASS hangar: rotation, drag, independent equipment, actual player, mobile, persistence, no page errors.');
} finally {
  await browser?.close();
  await server.close();
}
