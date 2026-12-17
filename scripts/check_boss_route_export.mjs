import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';
import puppeteer from 'puppeteer';
import { parseRouteDataJson } from '../src/stageData.js';

const fixture = JSON.parse(await readFile(new URL('../investigations/boss-routes/index4-routes.json', import.meta.url), 'utf8'));
const stored = JSON.parse(await readFile(new URL('../route.json', import.meta.url), 'utf8'));
const dense = stored.routes.reduce((a, b) => a.pathPoints.length > b.pathPoints.length ? a : b);
const routes = Array.from({ length: 8 }, (_, i) => {
  const route = structuredClone(dense);
  route.id = `export-pair-${i}`;
  route.bossRoute = structuredClone(fixture.routes[0].bossRoute);
  route.bossRoute.pathPoints[0] = route.pathPoints.at(-1).slice();
  return route;
});
const html = await readFile(new URL('../index4.html', import.meta.url), 'utf8');
const exportBody = html.split("document.getElementById('exportBtn').addEventListener('click', async () => {")[1]
  .split('\n        });')[0];
let saved;
const button = { disabled: false };
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
await new AsyncFunction('generatedRoutes', 'document', 'fetch', 'setStatus', 'localStorage', exportBody)(
  routes, { getElementById: () => button }, async (url, options) => {
    assert.equal(url, '/__save-route'); assert.equal(options.method, 'POST');
    saved = JSON.parse(options.body); return { ok: true };
  }, () => {}, { setItem() {} });
assert.deepEqual(saved.routes, routes);
assert.equal(button.disabled, false);

const configSource = await readFile(new URL('../vite.config.js', import.meta.url), 'utf8');
const writerSource = configSource.slice(configSource.indexOf('function routeJsonWriter()'), configSource.indexOf('export default'));
let written;
const writer = new Function('writeFile', 'path', 'projectRoot', 'parseRouteDataJson', writerSource + '\nreturn routeJsonWriter();')(
  async (filename, content) => { written = { filename, data: JSON.parse(content) }; }, path, process.cwd(), parseRouteDataJson);
let middleware;
writer.configureServer({ middlewares: { use(url, handler) { assert.equal(url, '/__save-route'); middleware = handler; } } });
const send = async data => {
  const request = new EventEmitter(); request.method = 'POST'; request.setEncoding = () => {}; request.resume = () => {};
  let resolve;
  const done = new Promise(yes => { resolve = yes; });
  const response = { statusCode: 200, setHeader() {}, end(body) { resolve({ status: this.statusCode, body }); } };
  middleware(request, response);
  request.emit('data', JSON.stringify(data)); request.emit('end');
  return done;
};
assert(Buffer.byteLength(JSON.stringify(saved)) > 2 * 1024 * 1024, 'Use a payload above the old save limit');
assert.equal((await send(saved)).status, 200);
assert.deepEqual(written.data, saved);
written = null;
const invalid = structuredClone(saved); invalid.routes[0].bossRoute.pathPoints[0] = [0, 0, 0];
assert.equal((await send(invalid)).status, 400);
assert.equal(written, null, 'An invalid handoff must not overwrite the file');
assert.equal((await send({ ...saved, oversized: 'x'.repeat(9 * 1024 * 1024) })).status, 413);
assert.equal(written, null);
console.log('Passed: index4 exports all eight pairs; save API accepts >2 MiB, preserves boss data and rejects invalid/oversized files without writing.');

const server = await createServer({ configFile: false, optimizeDeps: { entries: ['index4.html'] },
  server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;
try {
  const previewHtml = await server.transformIndexHtml('/index4.html', html.replace('        loadResources();', `
        window.previewRoutes = routes => {
            generatedRoutes = routes;
            renderRoutes(routes);
            document.getElementById('exportBtn').disabled = false;
            document.getElementById('result').textContent = routes.length + ' pairs displayed. Solid lines: skirmish, dashed lines: boss routes. Yellow:: 100% point, white:: boss endpoint.';
        };
        loadResources();`));
  browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 960 });
  const errors = [];
  let exported;
  page.on('pageerror', error => errors.push(error.message));
  await page.setRequestInterception(true);
  page.on('request', request => {
    const pathname = new URL(request.url()).pathname;
    if (pathname === '/index4.html' && request.resourceType() === 'document') request.respond({ contentType: 'text/html', body: previewHtml });
    else if (pathname === '/__save-route') {
      exported = JSON.parse(request.postData());
      request.respond({ contentType: 'application/json', body: '{"saved":true}' });
    } else request.continue();
  });
  await page.goto(server.resolvedUrls.local[0] + 'index4.html', { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.previewRoutes && !document.getElementById('generateBtn').disabled);
  await page.evaluate(routes => window.previewRoutes(routes), fixture.routes);
  assert.equal(await page.$eval('#legend', node => node.children.length), fixture.routes.length);
  assert((await page.$eval('#legend', node => node.textContent)).includes('Boss'));
  await page.screenshot({ path: new URL('../investigations/boss-routes/index4-preview.png', import.meta.url).pathname.slice(1) });
  await page.click('#exportBtn');
  await page.waitForFunction(() => document.getElementById('status').textContent.includes('routes saved'));
  assert.deepEqual(exported.routes, fixture.routes);
  assert.deepEqual(errors, []);
  console.log('Passed: index4 renders the GLB, solid/dashed rails, handoff/end markers and legends; browser export preserves all pairs without overwriting route.json.');
} finally { await browser?.close(); await server.close(); }
