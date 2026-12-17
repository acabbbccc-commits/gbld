function createClient() {
    const worker = new Worker(new URL('./routeGenerationWorker.js', import.meta.url), { type: 'module' });
    let rejectPending = null;

    return {
        request(message) {
            return new Promise((resolve, reject) => {
                const finish = (callback, value) => {
                    worker.onmessage = worker.onerror = worker.onmessageerror = null;
                    rejectPending = null;
                    callback(value);
                };
                rejectPending = error => finish(reject, error);
                worker.onmessage = ({ data }) => {
                    if (data.error) finish(reject, new Error(data.error));
                    else finish(resolve, data.route);
                };
                worker.onerror = event => {
                    event.preventDefault();
                    finish(reject, new Error(event.message || 'Route generation Worker could not be started.'));
                };
                worker.onmessageerror = () => finish(reject, new Error('Route generation Worker results could not be loaded.'));
                try {
                    worker.postMessage(message);
                } catch (error) {
                    finish(reject, error);
                }
            });
        },
        dispose() {
            worker.terminate();
            rejectPending?.(new Error('Route generation Worker has stopped.'));
        },
    };
}

export async function generateRoutesParallel(snapshot, requested, stopCount, {
    threeUrl,
    onProgress = () => {},
    maxWorkers = Math.min(4, Math.max(1, (globalThis.navigator?.hardwareConcurrency || 2) - 1)),
} = {}) {
    // Each worker owns its geometry caches and handles one route pair at a time.
    // Bound concurrency to leave capacity for rendering and avoid cloning the map
    // into a separate worker for every requested route.
    const workerCount = Math.min(requested, Math.max(1, Math.floor(maxWorkers)));
    const clients = [];
    const results = new Array(requested);
    let nextIndex = 0;
    let completed = 0;

    try {
        await Promise.all(Array.from({ length: workerCount }, async () => {
            const client = createClient();
            clients.push(client);
            await client.request({ type: 'initialize', snapshot, threeUrl });
            while (nextIndex < requested) {
                const index = nextIndex++;
                results[index] = await client.request({ type: 'generate', routeNumber: index + 1, stopCount });
                onProgress(++completed, requested);
            }
        }));
        // Preserve route numbering even when workers finish out of order.
        return results.filter(Boolean);
    } finally {
        clients.forEach(client => client.dispose());
    }
}
