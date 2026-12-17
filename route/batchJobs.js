import { saveTimestampedRoute } from './routeFiles.js';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODEL_DEFINITIONS } from './models.js';
import { normalizeBatchOptions } from './batchOptions.js';
import { parseRouteDataJson } from '../src/stageData.js';
import { parseDaibaRouteDataJson } from '../daiba/stageData.js';

export const PROJECT_ROOT = fileURLToPath(new URL('../', import.meta.url));
export const JOB_ROOT = path.join(PROJECT_ROOT, '.route-jobs');
export const isJobActive = state => ['queued', 'running', 'saving'].includes(state.status);
export function jobDirectory(id) {
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)) throw new Error('Invalid job ID');
    return path.join(JOB_ROOT, id);
}
async function replaceFile(source, target) {
    // Windows readers/virus scanners may briefly hold a destination handle.
    // Retry the atomic replacement instead of losing a long-running job.
    for (let attempt = 0; ; attempt++) {
        try { await rename(source, target); return; }
        catch (error) {
            if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt >= 20) throw error;
            await new Promise(resolve => setTimeout(resolve, Math.min(200, 25 * (attempt + 1))));
        }
    }
}
export async function writeJobState(state) {
    const file = path.join(jobDirectory(state.id), 'status.json');
    const temporary = file + '.tmp';
    await writeFile(temporary, JSON.stringify(state, null, 2) + '\n');
    await replaceFile(temporary, file);
}
function alive(pid) {
    try { process.kill(pid, 0); return true; }
    catch (error) { return error.code !== 'ESRCH'; }
}
export async function getAllMapsJob(id) {
    const state = JSON.parse(await readFile(path.join(jobDirectory(id), 'status.json'), 'utf8'));
    if (isJobActive(state) && (state.pid ? !alive(state.pid) : Date.now() - Date.parse(state.createdAt) > 30000)) {
        return { ...state, status: 'failed', error: 'The background process stopped. Please run it again.' };
    }
    return state;
}
export async function getAllMapsResults(id) {
    return JSON.parse(await readFile(path.join(jobDirectory(id), 'route_all_maps.json'), 'utf8'));
}
export async function releaseJobLock(id) {
    const lock = path.join(JOB_ROOT, 'active.json');
    try {
        if (JSON.parse(await readFile(lock, 'utf8')).id === id) await rm(lock);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
}
export async function startAllMapsJob(options = {}, { outputDir = PROJECT_ROOT } = {}) {
    const normalized = normalizeBatchOptions(options);
    await mkdir(JOB_ROOT, { recursive: true });
    const id = randomUUID();
    const lock = path.join(JOB_ROOT, 'active.json');
    let handle;
    for (let attempt = 0; attempt < 2; attempt++) {
        try { handle = await open(lock, 'wx'); break; }
        catch (error) {
            if (error.code !== 'EEXIST') throw error;
            let current;
            try { current = JSON.parse(await readFile(lock, 'utf8')); }
            catch {
                const age = Date.now() - (await stat(lock)).mtimeMs;
                if (age < 30000) throw Object.assign(new Error('An all-map job is starting.'), { statusCode: 409 });
                await rm(lock, { force: true });
                continue;
            }
            let active;
            try { active = await getAllMapsJob(current.id); }
            catch (readError) {
                const age = Date.now() - (await stat(lock)).mtimeMs;
                if (readError.code === 'ENOENT' && age >= 30000) { await releaseJobLock(current.id); continue; }
                throw Object.assign(new Error('An all-map job is starting. Wait briefly and retry.'), { statusCode: 409 });
            }
            if (isJobActive(active)) {
                const busy = new Error(`All-map job ${active.id} is running.`);
                busy.statusCode = 409;
                busy.jobId = active.id;
                throw busy;
            }
            await releaseJobLock(current.id);
        }
    }
    if (!handle) throw new Error('Could not acquire the all-map job execution lock.');
    await handle.writeFile(JSON.stringify({ id }));
    await handle.close();
    const state = { id, status: 'queued', createdAt: new Date().toISOString(), options: normalized,
        outputDir: path.resolve(outputDir), saved: false,
        maps: Object.values(MODEL_DEFINITIONS).map(({ stageId, exportFileName }) => ({
            stageId, file: exportFileName, phase: 'queued', completed: 0, requested: normalized.requested, generated: 0,
        })),
    };
    try {
        await mkdir(jobDirectory(id));
        await writeJobState(state);
        const log = await open(path.join(jobDirectory(id), 'job.log'), 'a');
        try {
            const child = spawn(process.execPath, [fileURLToPath(new URL('./batchJobRunner.js', import.meta.url)), id], {
                cwd: PROJECT_ROOT, detached: true, windowsHide: true, stdio: ['ignore', log.fd, log.fd],
            });
            await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
            child.unref();
        } finally { await log.close(); }
        return state;
    } catch (error) {
        await releaseJobLock(id);
        throw error;
    }
}

// Validate every map before creating any new output.
export async function saveAllMapsResults(bundle, outputDir) {
    const definitions = Object.values(MODEL_DEFINITIONS);
    if (!Array.isArray(bundle.maps) || bundle.maps.length !== definitions.length) throw new Error('Expected all map results');
    const entries = definitions.map(definition => {
        const data = bundle.maps.find(map => map.stageId === definition.stageId);
        const parsed = data && definition.stageId === 'daiba'
            ? parseDaibaRouteDataJson(data)
            : data && parseRouteDataJson(data, definition.stageId);
        if (!parsed || !data.routes.length || parsed.routes.length !== data.routes.length) throw new Error(`Invalid routes for ${definition.stageId}`);
        return { definition, data };
    });
    await mkdir(outputDir, { recursive: true });
    const saved = [];
    try {
        for (const { definition, data } of entries) {
            const outputName = definition.stageId === 'daiba'
                ? path.join('daiba', 'routes', definition.exportFileName)
                : definition.exportFileName;
            saved.push(await saveTimestampedRoute(data, outputDir, outputName));
        }
        return saved;
    } catch (error) {
        await Promise.all(saved.map(file => rm(file, { force: true })));
        throw error;
    }
}
export async function saveAllMapsJob(id) {
    const state = await getAllMapsJob(id);
    if (state.status !== 'completed') throw new Error('Batch saving is available after generation completes.');
    const lock = path.join(jobDirectory(id), 'save.lock');
    let handle;
    try { handle = await open(lock, 'wx'); }
    catch (error) {
        if (error.code === 'EEXIST') throw Object.assign(new Error('Batch save in progress.'), { statusCode: 409 });
        throw error;
    }
    try {
        state.savedFiles = await saveAllMapsResults(await getAllMapsResults(id), state.outputDir);
        state.saved = true;
        delete state.saveError;
        await writeJobState(state);
        return state;
    } finally { await handle.close(); await rm(lock, { force: true }); }
}
export async function cancelAllMapsJob(id) {
    const state = await getAllMapsJob(id);
    if (['queued', 'running'].includes(state.status)) await writeFile(path.join(jobDirectory(id), 'cancel'), 'cancel');
    return state;
}
