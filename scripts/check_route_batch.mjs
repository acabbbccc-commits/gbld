import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { generateAllMaps } from '../route/batchGeneration.js';
import { normalizeBatchOptions } from '../route/batchOptions.js';
import { saveAllMapsResults } from '../route/batchJobs.js';
import { createRouteBatchApi } from '../route/batchApi.js';

assert.deepEqual(normalizeBatchOptions(), { requested: 5, stopCount: 4, daibaAltitude: 'high', save: true });
assert.equal(normalizeBatchOptions({ requested: 20 }).requested, 20);
for (const options of [{ requested: 0 }, { requested: NaN }, { requested: 21 }, { stopCount: 13 },
    { stopCount: 1.5 }, { daibaAltitude: 'oops' }, { save: 'true' }, null]) assert.throws(() => normalizeBatchOptions(options));
let workers = [], active = 0, peak = 0;
class FakeWorker extends EventEmitter {
    constructor(data, fail = false) {
        super(); this.data = data; workers.push(this); active++; peak = Math.max(peak, active);
        this.timer = setTimeout(() => {
            this.emit('message', { type: 'progress', completed: 1, phase: 'generating' });
            if (fail) this.emit('message', { type: 'failure', error: 'Injected map failure' });
            else this.emit('message', { type: 'result', data: { stageId: data.key, routes: [{}] } });
        }, data.key === 'shibuya.glb' ? 35 : 10);
    }
    async terminate() {
        if (this.terminated) return;
        this.terminated = true; active--; clearTimeout(this.timer); this.emit('exit', 1);
    }
}
const updates = [];
const maps = await generateAllMaps({ requested: 2 }, { createWorker: data => new FakeWorker(data),
    onProgress: (stage, update) => updates.push([stage, update]) });
assert.equal(peak, 3, 'All maps execute concurrently');
assert.deepEqual(maps.map(map => map.stageId), ['shibuya.glb', 'shinjuku.glb', 'daiba'], 'Stable map order');
assert(workers.every(worker => worker.terminated));
assert.equal(updates.filter(([, update]) => update.phase === 'completed').length, 3);
workers = [];
await assert.rejects(generateAllMaps({}, { createWorker: data => new FakeWorker(data, data.key === 'daiba') }), /Injected/);
assert(workers.every(worker => worker.terminated), 'Cancel siblings on map failure');
workers = [];
const controller = new AbortController();
const pending = generateAllMaps({}, { signal: controller.signal, createWorker: data => new FakeWorker(data) });
controller.abort();
await assert.rejects(pending, /Job cancelled/);
assert(workers.every(worker => worker.terminated));

const routes = JSON.parse(await readFile('investigations/boss-routes/index4-routes.json', 'utf8')).routes.slice(0, 1);
const bundle = { maps: ['shibuya', 'shinjuku', 'daiba'].map(stageId => ({ stageId, routes })) };
await mkdir('artifacts', { recursive: true });
const directory = await mkdtemp(path.resolve('artifacts/route-batch-unit-'));
try {
    const saved = await saveAllMapsResults(bundle, directory);
    assert(saved.every(file => /(?:route_shibuya|route_shinjuku|daiba_route)\d{14}\.json$/.test(path.basename(file))));
    for (const file of saved) assert.equal(JSON.parse(await readFile(file, 'utf8')).routes.length, 1);
    const before = await readFile(saved[0], 'utf8');
    await assert.rejects(saveAllMapsResults({ maps: bundle.maps.slice(0, 2) }, directory));
    await assert.rejects(saveAllMapsResults({ maps: bundle.maps.map(map => ({ ...map, routes: [] })) }, directory));
    assert.equal(await readFile(saved[0], 'utf8'), before, 'Invalid batches preserve existing routes');
    const second = await saveAllMapsResults(bundle, directory);
    assert(second.every(file => !saved.includes(file)), 'Repeated saves create separate files');
    assert.equal(await readFile(saved[0], 'utf8'), before, 'Repeated saves preserve earlier outputs');
    for (const file of second) {
        const data = JSON.parse(await readFile(file, 'utf8'));
        assert(data.routes[0].name.includes(data.routeTimestamp));
    }
} finally { await rm(directory, { recursive: true, force: true }); }
const requests = [];
const api = createRouteBatchApi({ fetch: async (url, options) => {
    requests.push([url, options]); return { ok: true, json: async () => ({ id: 'test' }) };
} });
assert.equal((await api.generateAll()).id, 'test');
assert.deepEqual(JSON.parse(requests[0][1].body), normalizeBatchOptions());
await api.status('test'); await api.results('test'); await api.save('test'); await api.cancel('test');
assert.deepEqual(requests.map(([url, options]) => [url, options.method || 'GET']), [
    ['/__route-jobs', 'POST'], ['/__route-jobs/test', 'GET'], ['/__route-jobs/test/results', 'GET'],
    ['/__route-jobs/test/save', 'POST'], ['/__route-jobs/test', 'DELETE'],
]);
const unavailable = createRouteBatchApi({ fetch: async () => ({ json: async () => { throw new Error(); } }) });
await assert.rejects(unavailable.generateAll(), /npm run dev/);
console.log('PASS: map concurrency/order, worker cancellation and failure cleanup, option validation, batch save validation, existing-output preservation and browser API.');
