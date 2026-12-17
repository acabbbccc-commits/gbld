import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import puppeteer from 'puppeteer';

const html = (await readFile('route/index6.html', 'utf8'))
  .replaceAll('https://unpkg.com/three@0.160.0/build/three.module.js', '/node_modules/three/build/three.module.js')
  .replaceAll('https://unpkg.com/three@0.160.0/examples/jsm/', '/node_modules/three/examples/jsm/')
  .replace('value="shinjuku.glb" selected', 'value="shinjuku.glb"')
  .replace('value="daiba"', 'value="daiba" selected');
// Instrument only the entry module; all UI/model/controller/preview modules are
// served unchanged. The shipped page never installs these test hooks.
const mainSource = (await readFile('route/main.js', 'utf8'))
  .replace('view.start();', '')
  .replace("import { generateRoutesParallel } from './routeGenerationPool.js';", `
        import { generateRoutesParallel as generateParallel } from './routeGenerationPool.js';
        let previewRouteData = null;
        const generateRoutesParallel = (snapshot, requested, stopCount, options) =>
            previewRouteData ? Promise.resolve(previewRouteData) :
                generateParallel(snapshot, requested, stopCount, { ...options, maxWorkers: 3 });`)
  .replace('editor.load();', `
        window.editorState = () => {
            const { phase, model, routes } = editor.snapshot();
            return { loading: phase === 'loading', modelKey: model?.definition.key,
                parts: model?.object.children.map(child => child.name), structures: model?.stats.structures,
                anchors: model?.stats.anchors, generated: routes.length,
                renderedRoutes: preview.group.children.length, cameraFar: view.camera.far,
                groundWidth: view.ground.scale.x * 900 };
        };
        window.generatedRouteData = () => editor.snapshot().routes;
        window.bridgePassages = () => {
            const { model, routes } = editor.snapshot();
            return routes.map(route => model.generator.curvePassesRequiredBridge(model.generator.makeCurve(route.pathPoints)));
        };
        window.generateSerialRoutes = async (count, stopCount) => {
            const routeGenerator = editor.snapshot().model.generator;
            const originalRandom = Math.random;
            const routes = [];
            try {
                for (let i = 0; i < count; i++) {
                    let seed = 20261012;
                    Math.random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
                    routes.push(await routeGenerator.createRoute(i + 1, stopCount));
                }
                return routes;
            } finally { Math.random = originalRandom; }
        };
        window.previewRoutes = async routes => {
            previewRouteData = routes;
            try { await editor.generate(); }
            finally { previewRouteData = null; }
        };
        editor.load();`);
const fixture = JSON.parse(await readFile('investigations/boss-routes/index4-routes.json', 'utf8'));
const workerSource = `
let testSeed = 20261012;
Math.random = () => { testSeed = (Math.imul(testSeed, 1664525) + 1013904223) >>> 0; return testSeed / 4294967296; };
` + (await readFile('route/routeGenerationWorker.js', 'utf8'))
  .replace('const route = await generator.createRoute(', 'testSeed = 20261012;\n            const route = await generator.createRoute(');
const server = await createServer({ configFile: false, optimizeDeps: { entries: ['route/index6.html'] },
  server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;
try {
  browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 800, height: 600 });
  page.setDefaultTimeout(120000);
  const errors = [];
  let exported;
  let failWorkers = false;
  let workerCount = 0;
  page.on('workercreated', () => { workerCount++; });
  page.on('pageerror', error => errors.push(error.message));
  await page.setRequestInterception(true);
  page.on('request', request => {
    const pathname = new URL(request.url()).pathname;
    if (pathname === '/route/index6.html' && request.resourceType() === 'document') {
      request.respond({ contentType: 'text/html', body: html });
    } else if (pathname === '/route/main.js') {
      request.respond({ contentType: 'text/javascript', body: mainSource });
    } else if (pathname === '/route/routeGenerationWorker.js') {
      request.respond({ contentType: 'text/javascript', body: failWorkers
        ? 'throw new Error("Injected worker failure");' : workerSource });
    } else if (pathname === '/__save-route') {
      exported = JSON.parse(request.postData());
      request.respond({ contentType: 'application/json', body: '{"saved":true,"file":"daiba_route.json"}' });
    } else request.continue();
  });
  await page.goto(server.resolvedUrls.local[0] + 'route/index6.html', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.editorState && !window.editorState().loading, { polling: 100 });
  const state = await page.evaluate(() => window.editorState());
  assert.equal(state.modelKey, 'daiba');
  assert.equal(state.structures, 614);
  assert(state.anchors >= 12);
  assert.deepEqual(state.parts, ['daiba_building.glb', 'daiba_bridge.glb']);
  assert(state.cameraFar > 5000 && state.groundWidth > 3800);
  assert.equal(await page.$eval('#generateBtn', node => node.disabled), false);
  assert.equal(await page.$$eval('#modelSelect option', options => options.length), 3);
  await page.select('#routeCount', '3');
  await page.evaluate(() => {
    window.generationTicks = 0;
    window.generationTimer = setInterval(() => { window.generationTicks++; }, 20);
  });
  const started = performance.now();
  await page.click('#generateBtn');
  assert.equal(await page.$eval('#loadModelBtn', node => node.disabled), true);
  assert.equal(await page.$eval('#exportBtn', node => node.disabled), true);
  await page.waitForFunction(() => !document.getElementById('generateBtn').disabled, { polling: 100 });
  const routes = await page.evaluate(() => {
    clearInterval(window.generationTimer);
    return window.generatedRouteData();
  });
  assert.equal(workerCount, 3);
  assert.equal(routes.length, 3, await page.$eval('#status', node => node.textContent));
  assert.deepEqual(await page.evaluate(() => window.bridgePassages()), [true, true, true],
    'Every parallel Daiba route must cross the central Rainbow Bridge above its deck');
  assert.deepEqual(routes.map(route => route.name), ['Auto Route 1', 'Auto Route 2', 'Auto Route 3']);
  for (const route of routes) {
    assert.equal(route.engagementStops.length, 4);
    assert.deepEqual(route.pathPoints.at(-1), route.bossRoute.pathPoints[0]);
    assert(route.totalLength >= 900 && route.bossRoute.totalLength >= 450);
  }
  assert((await page.evaluate(() => window.generationTicks)) > 10, 'The browser stays responsive during real CPU route generation');
  assert.equal(await page.$eval('#exportBtn', node => node.disabled), false);
  const parallelMs = performance.now() - started;
  console.log(`PASS: three real Daiba route pairs generated in parallel in ${(parallelMs / 1000).toFixed(2)} s; browser timers kept running.`);
  if (process.argv.includes('--benchmark')) {
    const serialStarted = performance.now();
    const serialRoutes = await page.evaluate(() => window.generateSerialRoutes(3, 4));
    const serialMs = performance.now() - serialStarted;
    assert(JSON.stringify(serialRoutes.map(route => route.pathPoints)) === JSON.stringify(routes.map(route => route.pathPoints)),
      'Benchmark must generate identical outbound routes');
    assert(JSON.stringify(serialRoutes.map(route => route.bossRoute.pathPoints)) === JSON.stringify(routes.map(route => route.bossRoute.pathPoints)),
      'Benchmark must generate identical boss routes');
    console.log(`BENCHMARK: same three route pairs: serial ${(serialMs / 1000).toFixed(2)} s, parallel ${(parallelMs / 1000).toFixed(2)} s, ratio ${(serialMs / parallelMs).toFixed(2)}x.`);
  }

  failWorkers = true;
  await page.click('#generateBtn');
  await page.waitForFunction(() => !document.getElementById('generateBtn').disabled, { polling: 100 });
  assert.equal(await page.$eval('#modelSelect', node => node.disabled), false);
  assert.equal(await page.$eval('#loadModelBtn', node => node.disabled), false);
  assert.equal(await page.$eval('#exportBtn', node => node.disabled), true);
  assert.equal((await page.evaluate(() => window.editorState())).generated, 0);
  assert.equal((await page.evaluate(() => window.editorState())).renderedRoutes, 0);
  assert.match(await page.$eval('#status', node => node.textContent), /Route generation failed/);
  failWorkers = false;
  // Also exercise Vite's actual worker/module transform without interception.
  const workerPage = await browser.newPage();
  await workerPage.goto(server.resolvedUrls.local[0] + 'package.json');
  const noRoutes = await workerPage.evaluate(async () => {
    const { generateRoutesParallel } = await import('./route/routeGenerationPool.js');
    const generated = generateRoutesParallel({
      isDaibaMap: false,
      buildingBounds: [{ minX: 20, maxX: 30, minZ: 20, maxZ: 30,
        ring: [[20, 20], [30, 20], [30, 30], [20, 30]] }],
      safeAnchors: [[0, 0]],
    }, 2, 0, { threeUrl: new URL('/node_modules/three/build/three.module.js', location.href).href, maxWorkers: 2 });
    return Promise.race([generated, new Promise((resolve, reject) => {
      setTimeout(() => reject(new Error('Vite worker smoke test timed out')), 30000);
    })]);
  });
  assert.deepEqual(noRoutes, [], 'Vite-served workers initialize and handle unavailable routes');
  await workerPage.close();
  await page.evaluate(routes => window.previewRoutes(routes), fixture.routes.slice(0, 1));
  await page.select('#modelSelect', 'shibuya.glb');
  await page.click('#exportBtn');
  await page.waitForFunction(() => document.getElementById('status').textContent.includes('daiba_route.json'));
  assert.equal(exported.stageId, 'daiba', 'Changing the selection alone must not rename the loaded map export');
  assert.deepEqual(exported.routes, fixture.routes.slice(0, 1));
  await page.click('#loadModelBtn');
  await page.waitForFunction(() => !window.editorState().loading, { polling: 100 });
  const shibuya = await page.evaluate(() => window.editorState());
  assert.equal(shibuya.modelKey, 'shibuya.glb');
  assert.equal(shibuya.structures, 758);
  assert.equal(shibuya.generated, 0);
  assert.equal(shibuya.renderedRoutes, 0);
  assert.equal(await page.$eval('#exportBtn', node => node.disabled), true);
  await page.select('#modelSelect', 'shinjuku.glb');
  await page.click('#loadModelBtn');
  await page.waitForFunction(() => !window.editorState().loading, { polling: 100 });
  const shinjuku = await page.evaluate(() => window.editorState());
  assert.equal(shinjuku.modelKey, 'shinjuku.glb');
  assert.equal(shinjuku.structures, 1135);
  assert.equal(shinjuku.generated, 0);
  assert.equal(shinjuku.renderedRoutes, 0);
  assert.equal(await page.$eval('#generateBtn', node => node.disabled), false);
  assert.deepEqual(errors, []);
  console.log('PASS: route/index6 loads all three cities, fits the map, exports daiba_route.json, and clears routes when switching models.');
} finally {
  await browser?.close();
  await server.close();
}
