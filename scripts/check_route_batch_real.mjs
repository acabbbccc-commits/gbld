import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { getAllMapsJob, getAllMapsResults, isJobActive, cancelAllMapsJob } from '../route/batchJobs.js';
import { parseRouteDataJson } from '../src/stageData.js';

// Keep this harness alive after CLI exit; the tool host itself owns a Windows
// process job and may kill its tree when a tool command returns.
const started = performance.now();
const { stdout } = await promisify(execFile)(process.execPath, ['scripts/generate_all_routes.mjs',
    '--background', '--count', '1', '--stops', '4', '--out', 'artifacts/route-batch-smoke']);
const id = stdout.match(/Job: ([a-f0-9-]+)/)?.[1];
assert(id, stdout);
console.log(`CLI exited after starting background job ${id}`);
let state, previous;
try {
    do {
        await new Promise(resolve => setTimeout(resolve, 1000));
        state = await getAllMapsJob(id);
        const line = state.maps.map(map => `${map.stageId} ${map.phase} ${map.completed}/${map.requested}`).join(' | ');
        if (line !== previous) { console.log(line); previous = line; }
        assert(performance.now() - started < 900000, 'Real generation timeout');
    } while (isJobActive(state));
    assert.equal(state.status, 'completed', JSON.stringify(state));
    assert.equal(state.saved, true, state.saveError);
    const bundle = await getAllMapsResults(id);
    assert.deepEqual(bundle.maps.map(map => map.stageId), ['shibuya', 'shinjuku', 'daiba']);
    for (const data of bundle.maps) {
        assert.equal(data.routes.length, 1, data.stageId);
        assert.equal(parseRouteDataJson(data, data.stageId).routes.length, 1);
        const route = data.routes[0];
        assert.equal(route.engagementStops.length, 4);
        assert.deepEqual(route.pathPoints.at(-1), route.bossRoute.pathPoints[0]);
        assert(route.totalLength >= 900 && route.bossRoute.totalLength >= 450);
        const file = state.savedFiles.find(file => file.includes(state.maps.find(map => map.stageId === data.stageId).file));
        assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), data);
    }
    assert(bundle.maps.find(map => map.stageId === 'daiba').routes[0].altitudeMotion.patch19HighRoute,
        'Shared Daiba altitude transform applies to CLI');
    console.log(`PASS: background CLI survives caller exit; all 3 real maps generated and saved in ${((performance.now() - started) / 1000).toFixed(1)}s. Job ${id}`);
} finally { if (state && isJobActive(state)) await cancelAllMapsJob(id); }
