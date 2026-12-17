import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import puppeteer from 'puppeteer';

// Use local Three.js in the import map for offline tests. All application JS is
// served without interception so this verifies the shipped entry and imports.
const html = (await readFile('route/index6.html', 'utf8'))
  .replaceAll('https://unpkg.com/three@0.160.0/build/three.module.js', '/node_modules/three/build/three.module.js')
  .replaceAll('https://unpkg.com/three@0.160.0/examples/jsm/', '/node_modules/three/examples/jsm/');
const root = path.resolve('.');
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const staticServer = createHttpServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const filename = path.resolve(root, '.' + pathname);
    const relative = path.relative(root, filename);
    if (relative.startsWith('..') || path.isAbsolute(relative)) { response.writeHead(403).end(); return; }
    response.setHeader('Content-Type', mime[path.extname(filename)] || 'application/octet-stream');
    response.end(pathname === '/route/index6.html' ? html : await readFile(filename));
  } catch { response.writeHead(404).end(); }
});
const vite = await createViteServer({ configFile: false, optimizeDeps: { entries: ['route/index6.html'] },
  server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
let browser;
try {
  await vite.listen();
  await new Promise(resolve => staticServer.listen(0, '127.0.0.1', resolve));
  browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  for (const [name, baseUrl] of [
    ['Vite', vite.resolvedUrls.local[0]],
    ['static HTTP', `http://127.0.0.1:${staticServer.address().port}/`],
  ]) {
    const page = await browser.newPage();
    page.setDefaultTimeout(120000);
    await page.setViewport({ width: 1280, height: 800 });
    await page.evaluateOnNewDocument(() => { window.requestAnimationFrame = () => 0; });
    const errors = [], paths = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => { paths.push(new URL(request.url()).pathname); });
    if (name === 'Vite') {
      await page.setRequestInterception(true);
      page.on('request', request => {
        if (new URL(request.url()).pathname === '/route/index6.html') {
          request.respond({ contentType: 'text/html', body: html });
        } else request.continue();
      });
    }
    await page.goto(baseUrl + 'route/index6.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.getElementById('generateBtn').disabled, { polling: 100 });
    assert.equal(await page.$eval('#modelSelect', node => node.value), 'shinjuku.glb');
    assert.equal(await page.$eval('#exportBtn', node => node.disabled), true);
    assert.match(await page.$eval('#status', node => node.textContent), /1135 buildings and structures/);
    assert.equal(await page.$eval('#loading', node => node.style.display), 'none');
    assert.equal(await page.$$eval('canvas', nodes => nodes.length), 1);
    assert(paths.includes('/route/main.js'));
    assert(paths.includes('/route/index6.css'));
    assert(paths.includes('/shinjuku.glb'));
    assert(!paths.includes('/route/shinjuku.glb'));
    const noRoutes = await page.evaluate(async () => {
      const { generateRoutesParallel } = await import('./routeGenerationPool.js');
      return generateRoutesParallel({
        isDaibaMap: false,
        buildingBounds: [{ minX: 20, maxX: 30, minZ: 20, maxZ: 30,
          ring: [[20, 20], [30, 20], [30, 30], [20, 30]] }],
        safeAnchors: [[0, 0]],
      }, 2, 0, { threeUrl: new URL('/node_modules/three/build/three.module.js', location.href).href, maxWorkers: 2 });
    });
    assert.deepEqual(noRoutes, []);
    assert.deepEqual(errors, []);
    console.log(`PASS: unmodified route entry, CSS, default Shinjuku model and Module Workers under ${name}.`);
    await page.close();
  }
} finally {
  await browser?.close();
  await vite.close();
  if (staticServer.listening) await new Promise(resolve => staticServer.close(resolve));
}
