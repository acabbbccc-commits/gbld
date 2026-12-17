import { ROUTE_SAVE_NOTIFICATION_KEY } from './routeExport.js';

const JOB_KEY = 'aerial-assault-route-batch-job';
const active = job => job && ['queued', 'running', 'saving'].includes(job.status);
const phases = { queued: 'Queued', loading: 'GLB Load', preparing: 'Preparing waypoints', generating: 'Generating',
    completed: 'Completed', cancelled: 'Cancelled', failed: 'Failed' };

export function createBatchUi({ document, api, storage = globalThis.localStorage, schedule = globalThis.setTimeout }) {
    const element = id => document.getElementById(id);
    const generate = element('generateAllBtn'), generateSave = element('generateAllSaveBtn');
    const save = element('exportAllBtn'), download = element('downloadAllBtn'), cancel = element('cancelAllBtn');
    const status = element('batchStatus');
    let job = null, pending = false, timer = null;
    let announced = null;
    let uiError = '';

    function remember(id) { try { storage.setItem(JOB_KEY, id); } catch {} }
    function render() {
        generate.disabled = generateSave.disabled = pending || active(job);
        save.disabled = download.disabled = pending || job?.status !== 'completed';
        cancel.disabled = pending || !['queued', 'running'].includes(job?.status);
        if (!job) { if (uiError) status.textContent = uiError; return; }
        const rows = job.maps.map(map => `${map.stageId}: ${phases[map.phase] || map.phase} ${map.completed}/${map.requested}(succeeded ${map.generated})${map.phase === 'generating' && map.attempt > 1 ? ' Retry ' + map.attempt + '/3' : ''}${map.compute ? ' [' + (map.compute.backend === 'webgpu' ? 'GPU: WebGPU' : 'CPU: ' + map.compute.reason) + ']' : ''}`);
        const details = job.status === 'completed'
            ? (job.saved ? 'Batch saved JSON for all 3 maps.' : 'Generation complete. Batch save or JSON download is available.')
            : active(job) ? 'Running in the background. Processing continues after this page is closed.' : (job.error || phases[job.status]);
        const text = `Job: ${job.id}\n${rows.join('\n')}\n${details}${job.saveError ? '\n Save failed: ' + job.saveError : ''}${uiError ? '\n' + uiError : ''}`;
        if (status.textContent !== text) status.textContent = text;
        if (job.saved && announced !== job.id) {
            announced = job.id;
            try { storage.setItem(ROUTE_SAVE_NOTIFICATION_KEY, String(Date.now())); } catch {}
        }
    }
    function pollLater() {
        clearTimeout(timer);
        if (active(job)) timer = schedule(poll, 1000);
    }
    async function poll() {
        const polledId = job.id;
        try {
            const state = await api.status(polledId);
            if (job?.id === polledId && !pending) { job = state; uiError = ''; render(); }
        }
        catch (error) {
            uiError = 'Progress API retrying connection to: ' + error.message;
            if (error.statusCode === 404) {
                job = null; uiError = 'The previous job was not found. You can start a new job.';
                try { storage.removeItem(JOB_KEY); } catch {}
            }
            render();
        }
        pollLater();
    }
    async function perform(action) {
        if (pending) return;
        pending = true;
        uiError = '';
        clearTimeout(timer);
        render();
        try { await action(); }
        catch (error) {
            if (error.jobId) {
                remember(error.jobId);
                try { job = await api.status(error.jobId); } catch {}
            }
            uiError = error.message;
        } finally { pending = false; render(); pollLater(); }
    }
    function start(saveAutomatically) {
        return perform(async () => {
            job = await api.generateAll({ requested: Number(element('routeCount').value),
                stopCount: Number(element('stopCount').value), save: saveAutomatically,
                daibaAltitude: element('patch19-daiba-altitude')?.value || 'original',
            });
            remember(job.id);
        });
    }
    generate.addEventListener('click', () => { void start(false); });
    generateSave.addEventListener('click', () => { void start(true); });
    save.addEventListener('click', () => { void perform(async () => { job = await api.save(job.id); }); });
    cancel.addEventListener('click', () => { void perform(async () => { await api.cancel(job.id); }); });
    download.addEventListener('click', () => { void perform(async () => {
        const bundle = await api.results(job.id);
        const url = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url; link.download = 'route_all_maps.json'; link.click();
        schedule(() => URL.revokeObjectURL(url), 1000);
    }); });
    render();
    let remembered;
    try { remembered = storage.getItem(JOB_KEY); } catch {}
    if (remembered) { job = { id: remembered, status: 'queued', maps: [] }; render(); void poll(); }
    return { snapshot: () => job, track(state) { job = state; uiError = ''; remember(job.id); render(); pollLater(); return state; } };
}
