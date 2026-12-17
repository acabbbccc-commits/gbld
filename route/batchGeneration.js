import { Worker } from 'node:worker_threads';
import { MODEL_DEFINITIONS } from './models.js';
import { normalizeBatchOptions } from './batchOptions.js';

// One independent worker per map: model preparation and route searches never
// block the server or browser. Within each map reuse the same geometry caches.
export async function generateAllMaps(options, { onProgress = () => {}, signal,
    createWorker = data => new Worker(new URL('./batchMapWorker.js', import.meta.url), { workerData: data }),
} = {}) {
    const normalized = normalizeBatchOptions(options);
    signal?.throwIfAborted();
    const workers = [];
    const cancel = () => workers.forEach(worker => { void worker.terminate(); });
    signal?.addEventListener('abort', cancel, { once: true });
    try {
        return await Promise.all(Object.values(MODEL_DEFINITIONS).map(definition => new Promise((resolve, reject) => {
            const worker = createWorker({ key: definition.key, options: normalized });
            workers.push(worker);
            let finished = false;
            worker.on('message', message => {
                if (finished) return;
                if (message.type === 'progress') onProgress(definition.stageId, message);
                if (message.type === 'failure') { finished = true; reject(new Error(message.error)); }
                if (message.type === 'result') {
                    finished = true;
                    onProgress(definition.stageId, { phase: 'completed', completed: normalized.requested,
                        generated: message.data.routes.length, stats: message.stats });
                    resolve(message.data);
                }
            });
            worker.on('error', reject);
            worker.on('exit', code => {
                if (!finished) reject(signal?.aborted ? new Error('Job cancelled.')
                    : new Error(`${definition.stageId}: Worker exited before returning results (${code})`));
            });
        })));
    } finally {
        signal?.removeEventListener('abort', cancel);
        await Promise.allSettled(workers.map(worker => worker.terminate()));
    }
}
