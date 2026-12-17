import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';

// The background job owns Chromium; closing the editor does not stop computing.
// Use the same shader as the editor, without importing Node modules in the page.
export async function prepareNodeGpuSpatial(input, onProgress = () => {}) {
    let browser, server, timeout;
    try {
        const { default: puppeteer } = await import('puppeteer');
        const source = await readFile(new URL('./gpuSpatial.js', import.meta.url), 'utf8');
        server = createServer((request, response) => {
            if (request.url === '/gpuSpatial.js') {
                response.writeHead(200, { 'Content-Type': 'text/javascript' }); response.end(source);
            } else if (request.url === '/') {
                response.writeHead(200, { 'Content-Type': 'text/html' }); response.end('<!doctype html><title>Route GPU compute</title>');
            } else { response.writeHead(404); response.end(); }
        });
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        browser = await puppeteer.launch({ headless: true, timeout: 30000,
            args: ['--enable-features=Vulkan', '--enable-unsafe-webgpu'] });
        const page = await browser.newPage();
        page.setDefaultTimeout(120000);
        await page.exposeFunction('reportGpuProgress', onProgress);
        await page.goto(`http://127.0.0.1:${server.address().port}/`);
        // Serialize typed arrays as base64 rather than millions of JSON numbers.
        const packed = await Promise.race([page.evaluate(async data => {
            const { prepareGpuSpatial } = await import('/gpuSpatial.js');
            const field = await prepareGpuSpatial(data, message => { void window.reportGpuProgress(message); });
            const encode = array => {
                const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
                let text = '';
                for (let offset = 0; offset < bytes.length; offset += 16384) text += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
                return btoa(text);
            };
            return { ...field, distances: encode(field.distances), corridors: encode(field.corridors) };
        }, input), new Promise((_, reject) => {
            timeout = setTimeout(() => reject(new Error('GPU Precomputation timeout ( 120 seconds) exceeded')), 120000);
        })]);
        const distances = Buffer.from(packed.distances, 'base64');
        return { ...packed,
            distances: new Float32Array(distances.buffer.slice(distances.byteOffset, distances.byteOffset + distances.byteLength)),
            corridors: new Uint8Array(Buffer.from(packed.corridors, 'base64')) };
    } finally {
        clearTimeout(timeout);
        if (browser) await browser.close();
        if (server) await new Promise(resolve => server.close(resolve));
    }
}
