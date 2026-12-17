import { access, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { generateAllMaps } from './batchGeneration.js';
import { getAllMapsJob, jobDirectory, releaseJobLock, saveAllMapsResults, writeJobState } from './batchJobs.js';

const id = process.argv[2];
const state = await getAllMapsJob(id);
const controller = new AbortController();
let writes = Promise.resolve();
const persist = () => {
    const copy = structuredClone(state);
    writes = writes.catch(() => {}).then(() => writeJobState(copy));
    // Disk errors are handled at the next awaited persist, without unhandled rejection.
    void writes.catch(() => {});
    return writes;
};
state.pid = process.pid;
state.status = 'running';
state.startedAt = new Date().toISOString();
await persist();
const timer = setInterval(() => { void persist().catch(error => controller.abort(error)); }, 500);
const cancellation = setInterval(async () => {
    try { await access(path.join(jobDirectory(id), 'cancel')); controller.abort(); }
    catch (error) { if (error.code !== 'ENOENT') controller.abort(); }
}, 250);
try {
    const maps = await generateAllMaps(state.options, { signal: controller.signal, onProgress(stageId, update) {
        const map = state.maps.find(entry => entry.stageId === stageId);
        Object.assign(map, update);
        delete map.type;
    } });
    controller.signal.throwIfAborted();
    const bundle = { version: 1, jobId: id, createdAt: state.createdAt, maps };
    await writeFile(path.join(jobDirectory(id), 'route_all_maps.json'), JSON.stringify(bundle, null, 2) + '\n');
    for (const map of state.maps) map.phase = 'completed';
    clearInterval(cancellation);
    if (state.options.save) {
        state.status = 'saving';
        await persist();
        try { state.savedFiles = await saveAllMapsResults(bundle, state.outputDir); state.saved = true; }
        catch (error) { state.saveError = error.message; }
    }
    state.status = 'completed';
} catch (error) {
    state.status = controller.signal.aborted ? 'cancelled' : 'failed';
    state.error = error.message;
    for (const map of state.maps) if (map.phase !== 'completed') map.phase = state.status;
} finally {
    clearInterval(timer);
    clearInterval(cancellation);
    state.finishedAt = new Date().toISOString();
    try { await persist(); }
    finally { await releaseJobLock(id); }
}
