import { normalizeBatchOptions } from './batchOptions.js';

// Public browser API. Starting returns immediately with a durable job ID.
// Nothing in this client owns the generation process or its lifetime.
export function createRouteBatchApi({ fetch = globalThis.fetch, baseUrl = '/__route-jobs' } = {}) {
    const request = async (suffix, options) => {
        const response = await fetch(baseUrl + suffix, { cache: 'no-store', ...options });
        let data;
        try { data = await response.json(); }
        catch { throw new Error('All-map export requires npm run dev of API is required.'); }
        if (!response.ok) throw Object.assign(new Error(data.error || `Job API: ${response.status}`), { jobId: data.jobId, statusCode: response.status });
        return data;
    };
    return {
        generateAll: options => request('', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(normalizeBatchOptions(options)) }),
        status: id => request('/' + encodeURIComponent(id)),
        results: id => request('/' + encodeURIComponent(id) + '/results'),
        save: id => request('/' + encodeURIComponent(id) + '/save', { method: 'POST' }),
        cancel: id => request('/' + encodeURIComponent(id), { method: 'DELETE' }),
    };
}
