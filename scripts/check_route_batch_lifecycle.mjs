import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import { routeBatchJobsPlugin } from '../route/batchJobMiddleware.js';
import { getAllMapsJob, cancelAllMapsJob, isJobActive } from '../route/batchJobs.js';

const filenames = ['route_shibuya.json', 'route_shinjuku.json', 'daiba_route.json'];
const existing = async () => Promise.all(filenames.map(async file => {
    try { return await readFile(file, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}));
const before = await existing();
async function serve() {
    const server = await createServer({ configFile: false, plugins: [routeBatchJobsPlugin()],
        optimizeDeps: { entries: ['route/index6.html'] }, server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
    await server.listen();
    return server;
}
let server, id;
try {
    server = await serve();
    const response = await fetch(server.resolvedUrls.local[0] + '__route-jobs', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requested: 1, save: false }),
    });
    assert.equal(response.status, 202, await response.clone().text());
    id = (await response.json()).id;
    const deadline = Date.now() + 30000;
    while ((await getAllMapsJob(id)).status === 'queued') {
        assert(Date.now() < deadline); await new Promise(resolve => setTimeout(resolve, 100));
    }
    await server.close(); server = null;
    assert.equal((await getAllMapsJob(id)).status, 'running', 'Generation survives the originating server closing');
    server = await serve();
    const url = server.resolvedUrls.local[0] + '__route-jobs/' + id;
    assert.equal((await (await fetch(url)).json()).id, id, 'A restarted server reconnects to the same job');
    assert.equal((await fetch(url, { method: 'DELETE' })).status, 202);
    let state;
    do {
        assert(Date.now() < deadline, 'Cancellation timeout');
        await new Promise(resolve => setTimeout(resolve, 100)); state = await getAllMapsJob(id);
    } while (isJobActive(state));
    assert.equal(state.status, 'cancelled', JSON.stringify(state));
    assert.deepEqual(await existing(), before, 'Cancellation does not update game route files');
    console.log('PASS: real HTTP start, background survival across Vite shutdown/restart, durable cancellation and preservation of game JSONs.');
} finally {
    if (id && isJobActive(await getAllMapsJob(id))) await cancelAllMapsJob(id);
    await server?.close();
}
