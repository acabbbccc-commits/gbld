import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import puppeteer from 'puppeteer';
import { routeBatchJobsPlugin } from '../route/batchJobMiddleware.js';
import { JOB_ROOT, getAllMapsJob } from '../route/batchJobs.js';
import path from 'node:path';

const server = await createServer({ configFile: false, plugins: [routeBatchJobsPlugin()], optimizeDeps: { entries: ['route/index6.html'] },
    server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
const origin = server.resolvedUrls.local[0];
const post = options => fetch(origin + '__route-jobs', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(options) });
let browser;
try {
    assert.equal((await post({ requested: 0 })).status, 400);
    assert.equal((await post({ outputDir: '../outside' })).status, 400);
    assert.equal((await fetch(origin + '__route-jobs', { method: 'POST', headers: {
        Origin: 'https://example.com', 'Content-Type': 'application/json',
    }, body: '{}' })).status, 403);
    assert.equal((await fetch(origin + '__route-jobs/not-a-job')).status, 400);
    try {
        const { id } = JSON.parse(await readFile(path.join(JOB_ROOT, 'active.json'), 'utf8'));
        const state = await getAllMapsJob(id);
        const monitored = await (await fetch(origin + '__route-jobs/' + id)).json();
        assert.equal(monitored.id, state.id, 'HTTP can monitor the same real job started by CLI');
        assert.deepEqual(monitored.maps.map(map => map.stageId), state.maps.map(map => map.stageId));
        if (['queued', 'running', 'saving'].includes(state.status)) {
            const busy = await post({ requested: 1, save: false });
            assert.equal(busy.status, 409);
            assert.equal((await busy.json()).jobId, id, 'Duplicate start returns the running job ID');
        }
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
    const page = await browser.newPage();
    const html = (await readFile('route/index6.html', 'utf8')).replace(/<script type="module" src="\.\/main.js"><\/script>/,
        `<script type="module">
            import { createRouteBatchApi } from './batchApi.js';
            import { createBatchUi } from './batchUi.js';
            window.api = createRouteBatchApi();
            window.batch = createBatchUi({ document, api });
            window.ready = true;
        </script>`);
    const fixture = JSON.parse(await readFile('investigations/boss-routes/index4-routes.json', 'utf8')).routes.slice(0, 1);
    let job, startCount = 0, saved = false, completed = false, failure = false, cancelCount = 0;
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setRequestInterception(true);
    page.on('request', request => {
        const url = new URL(request.url());
        if (url.pathname === '/route/index6.html') return request.respond({ contentType: 'text/html', body: html });
        if (url.pathname.startsWith('/__route-jobs')) {
            if (failure) return request.respond({ status: 503, contentType: 'application/json', body: '{"error":"Injected API failure"}' });
            if (url.pathname.endsWith('/results')) return request.respond({ contentType: 'application/json',
                body: JSON.stringify({ version: 1, maps: ['shibuya', 'shinjuku', 'daiba'].map(stageId => ({ stageId, routes: fixture })) }) });
            if (request.method() === 'POST' && url.pathname === '/__route-jobs') {
                const options = JSON.parse(request.postData()); startCount++;
                assert.equal(options.requested, 3); assert.equal(options.stopCount, 6);
                saved = false; completed = false;
                job = { id: '11111111-1111-4111-8111-111111111111', status: 'running', saved,
                    options, maps: ['shibuya', 'shinjuku', 'daiba'].map(stageId => ({ stageId,
                        phase: 'generating', completed: 0, requested: 3, generated: 0 })) };
            } else if (url.pathname.endsWith('/save')) { saved = true; }
            else if (request.method() === 'DELETE') { cancelCount++; job.status = 'cancelled'; }
            const state = { ...job, saved, status: completed ? 'completed' : job.status,
                maps: job.maps.map(map => ({ ...map, ...(completed ? { phase: 'completed', completed: 3, generated: 3 } : {}) })) };
            return request.respond({ contentType: 'application/json', body: JSON.stringify(state) });
        }
        request.continue();
    });
    await page.goto(origin + 'route/index6.html');
    await page.waitForFunction(() => window.ready);
    assert.equal(await page.$eval('#generateAllBtn', node => node.disabled), false,
        'Batch generation is available independently of preview model loading');
    await page.select('#routeCount', '3'); await page.select('#stopCount', '6');
    await page.click('#generateAllBtn');
    await page.waitForFunction(() => document.getElementById('batchStatus').textContent.includes('Running in the background'));
    assert.equal(startCount, 1);
    assert.equal(await page.$eval('#generateAllSaveBtn', node => node.disabled), true);
    assert.equal(await page.$eval('#cancelAllBtn', node => node.disabled), false);
    await page.reload(); await page.waitForFunction(() => window.ready);
    await page.waitForFunction(() => document.getElementById('batchStatus').textContent.includes('shibuya'));
    assert.equal(startCount, 1, 'Reload attaches to the same durable job, without restarting');
    completed = true;
    await page.waitForFunction(() => !document.getElementById('exportAllBtn').disabled);
    await page.evaluate(() => {
        const create = URL.createObjectURL;
        URL.createObjectURL = blob => { window.downloadBlob = blob; return create(blob); };
        HTMLAnchorElement.prototype.click = function () { window.downloadName = this.download; };
    });
    await page.click('#downloadAllBtn');
    await page.waitForFunction(() => window.downloadName);
    const downloaded = await page.evaluate(async () => ({ name: downloadName, data: JSON.parse(await downloadBlob.text()) }));
    assert.equal(downloaded.name, 'route_all_maps.json');
    assert.deepEqual(downloaded.data.maps.map(map => map.stageId), ['shibuya', 'shinjuku', 'daiba']);
    await page.waitForFunction(() => !document.getElementById('exportAllBtn').disabled);
    await page.click('#exportAllBtn');
    await page.waitForFunction(() => document.getElementById('batchStatus').textContent.includes('Batch saved'));
    assert(saved);
    assert(await page.evaluate(() => localStorage.getItem('aerial-assault-routes-saved')));
    failure = true;
    await page.click('#generateAllBtn');
    await page.waitForFunction(() => document.getElementById('batchStatus').textContent.includes('Injected API failure'));
    assert.equal(await page.$eval('#generateAllBtn', node => node.disabled), false, 'Failure releases button lock');
    failure = false;
    await page.select('#routeCount', '3'); await page.select('#stopCount', '6');
    await page.click('#generateAllSaveBtn');
    await page.waitForFunction(() => !document.getElementById('cancelAllBtn').disabled);
    assert.equal(job.options.save, true, 'Generate/save button opts into automatic batch save');
    await page.click('#cancelAllBtn');
    await page.waitForFunction(() => document.getElementById('batchStatus').textContent.includes('Cancelled'));
    assert.equal(cancelCount, 1);
    assert.deepEqual(errors, []);
    await page.screenshot({ path: 'artifacts/route-batch-ui.png', fullPage: true });
    console.log('PASS: real HTTP validation, all-map buttons, progress, reload recovery, one-click generation/save, manual save notification, cancellation and API failure recovery.');
} finally { await browser?.close(); await server.close(); }
