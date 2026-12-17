// Regression check for the retired FPS investigation controls and logger.
// Serve a freshly built dist; continuous rendering is disabled for this check.
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import puppeteer from 'puppeteer';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const bundle = await readFile(path.join(dist, 'assets', 'aerial-assault.js'), 'utf8');
for (const marker of ['patch5-destruction-count', 'patch6-gpu-controls',
  'aerial-assault-performance-log-v1', 'Start EASY to record 30 seconds']) {
  assert.ok(!bundle.includes(marker), `Retired code remains in bundle: ${marker}`);
}
for (const filename of ['Patch5.js', 'Patch6.js']) {
  await assert.rejects(access(path.join(root, 'src', filename)), { code: 'ENOENT' });
}
const fixture = JSON.parse(await readFile(path.join(root, 'shibuya_panels.json'), 'utf8'));
fixture.buildings = fixture.buildings.slice(0, 1);
fixture.appearance.images = fixture.appearance.images.map(() =>
  'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="100%" height="100%" fill="gray"/></svg>').toString('base64'));
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    const filename = path.resolve(dist, '.' + (pathname === '/' ? '/index.html' : pathname));
    const relative = path.relative(dist, filename);
    if (relative.startsWith('..') || path.isAbsolute(relative)) { response.writeHead(403).end(); return; }
    response.setHeader('Content-Type', path.extname(filename) === '.js' ? 'text/javascript' :
      path.extname(filename) === '.html' ? 'text/html' :
      path.extname(filename) === '.json' ? 'application/json' : 'application/octet-stream');
    response.end(await readFile(filename));
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  const results = await Promise.all(['json', 'glb'].map(async mapType => {
    const page = await browser.newPage();
    const errors = [], downloads = [];
    page.on('pageerror', error => errors.push(error.message));
    const client = await page.createCDPSession();
    await client.send('Browser.setDownloadBehavior', { behavior: 'deny', eventsEnabled: true });
    client.on('Browser.downloadWillBegin', event => downloads.push(event.suggestedFilename));
    await page.setViewport({ width: 1280, height: 900 });
    await page.evaluateOnNewDocument(() => { window.requestAnimationFrame = () => 0; });
    await page.setRequestInterception(true);
    page.on('request', request => request.url().endsWith('/shibuya_panels.json')
      ? request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(fixture) })
      : request.continue());
    await page.goto(`http://127.0.0.1:${server.address().port}/?test&patch6GPU=off`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.game && !document.querySelector('[data-difficulty="easy"]').disabled,
      { timeout: 180000, polling: 100 });
    if (mapType === 'glb') {
      await page.select('#map-type-select', 'glb');
      await page.waitForFunction(() => window.game.mapType === 'glb'
        && !document.querySelector('[data-difficulty="easy"]').disabled,
      { timeout: 180000, polling: 100 });
    }
    const backupKey = 'aerial-assault-performance-log-v1';
    const previousBackup = await page.evaluate(key => localStorage.getItem(key), backupKey);
    const initial = await page.evaluate(() => ({
      loggerAttached: 'performanceLog' in window,
      controls: ['patch5-destruction-count', 'patch6-gpu-controls', 'patch6-gpu-toggle']
        .filter(id => document.getElementById(id)),
      saveButtons: document.querySelectorAll('[data-profile-save]').length,
      capturePanel: document.body.textContent.includes('Start EASY to record 30 seconds'),
    }));
    assert.equal(initial.loggerAttached, false);
    assert.deepEqual(initial.controls, []);
    assert.equal(initial.saveButtons, 0);
    assert.equal(initial.capturePanel, false);
    await page.click('[data-difficulty="easy"]');
    assert.equal(await page.evaluate(() => window.game.state), 'playing');
    await page.evaluate(() => {
      const effects = window.game.effects, position = window.game.camera.position.clone();
      effects.dispose();
      effects.createExplosion(position, 1, { destruction: true });
      effects.createExplosion(position, 1);
      if (effects.particles.length !== 0 || effects.explosions.length !== 2) {
        throw new Error('Particles must remain disabled and blast spheres must remain enabled');
      }
    });
    const startedAt = Date.now();
    await new Promise(resolve => setTimeout(resolve, 31000));
    assert.equal(await page.evaluate(key => localStorage.getItem(key), backupKey), previousBackup);
    assert.deepEqual(downloads, [], 'Starting EASY must not download any performance log');
    assert.equal(await page.evaluate(() => 'performanceLog' in window), false);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => window.game.state), 'paused');
    assert.deepEqual(errors, []);
    await page.close();
    return { mapType, observationMs: Date.now() - startedAt, downloads: 0, loggerAttached: false,
      particles: 0, blastSpheres: 2, pause: true, storageUnchanged: true };
  }));
  console.log(JSON.stringify({ checks: 'retired patches and controls absent, FPS capture disconnected, no 30-second downloads or backup changes, particles disabled, blast spheres and pause preserved', results }, null, 2));
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
