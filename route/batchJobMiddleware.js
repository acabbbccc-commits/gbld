import { startAllMapsJob, getAllMapsJob, getAllMapsResults, saveAllMapsJob, cancelAllMapsJob } from './batchJobs.js';

async function readJson(request) {
    let body = '', bytes = 0;
    for await (const chunk of request) {
        bytes += Buffer.byteLength(chunk);
        if (bytes > 4096) throw Object.assign(new Error('Request too large'), { statusCode: 413 });
        body += chunk;
    }
    return body ? JSON.parse(body) : {};
}

export function routeBatchJobsPlugin() {
    return { name: 'route-batch-jobs', configureServer(server) {
        server.middlewares.use('/__route-jobs', async (request, response) => {
            const send = (code, data) => {
                response.statusCode = code;
                response.setHeader('Content-Type', 'application/json; charset=utf-8');
                response.setHeader('Cache-Control', 'no-store');
                response.end(JSON.stringify(data));
            };
            try {
                // Same-origin mutations only. No arbitrary paths are accepted
                // by HTTP: all model inputs/output filenames are server owned.
                if (request.method !== 'GET') {
                    const origin = request.headers.origin;
                    if (origin && new URL(origin).host !== request.headers.host) {
                        return send(403, { error: 'Same-origin request required' });
                    }
                }
                const parts = new URL(request.url, 'http://localhost').pathname.split('/').filter(Boolean);
                if (!parts.length && request.method === 'POST') {
                    const options = await readJson(request);
                    if (Object.keys(options).some(key => !['requested', 'stopCount', 'daibaAltitude', 'save'].includes(key))) {
                        throw new Error('Unknown batch option');
                    }
                    return send(202, await startAllMapsJob(options));
                }
                const [id, action] = parts;
                if (parts.length > 2 || !id) return send(404, { error: 'Unknown job endpoint' });
                if (request.method === 'GET' && !action) return send(200, await getAllMapsJob(id));
                if (request.method === 'GET' && action === 'results') return send(200, await getAllMapsResults(id));
                if (request.method === 'POST' && action === 'save') return send(200, await saveAllMapsJob(id));
                if (request.method === 'DELETE' && !action) return send(202, await cancelAllMapsJob(id));
                return send(405, { error: 'Unsupported job operation' });
            } catch (error) {
                send(error.statusCode || (error.code === 'ENOENT' ? 404 : 400), { error: error.message, jobId: error.jobId });
            }
        });
    } };
}
