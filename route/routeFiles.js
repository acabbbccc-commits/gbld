import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { routeTimestamp } from './routeFilesBrowser.js';
export { routeTimestamp } from './routeFilesBrowser.js';
export const isTimestampedRoute = name => /^(route_shibuya|route_shinjuku|daiba_route)\d{14}\.json$/.test(name);
export async function listRouteFiles(root) {
    const files = [];
    for (const directory of ['', 'artifacts/routes-gpu', 'daiba/routes', 'daiba/routes/generated/gpu']) {
        try {
            for (const entry of await readdir(path.join(root, directory), { withFileTypes: true })) {
                if (entry.isFile() && isTimestampedRoute(entry.name)) files.push('./' + (directory ? directory + '/' : '') + entry.name);
            }
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    return files.sort();
}
export async function saveTimestampedRoute(data, directory, baseName) {
    const now = new Date();
    for (let offset = 0; ; offset++) {
        const timestamp = routeTimestamp(new Date(now.getTime() + offset * 1000));
        const file = baseName.replace(/\.json$/, timestamp + '.json');
        const output = { ...data, savedAt: new Date().toISOString(), routeTimestamp: timestamp,
            routes: data.routes.map((route, index) => ({ ...route,
                id: `${route.id || data.stageId + '-route-' + (index + 1)}:${timestamp}`,
                name: `${route.name || 'Route ' + (index + 1)}(${timestamp})` })) };
        try {
            const target = path.join(directory, file);
            await mkdir(path.dirname(target), { recursive: true });
            await writeFile(target, JSON.stringify(output, null, 2) + '\n', { flag: 'wx' });
            return path.join(directory, file);
        } catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
}
export function routeCatalogPlugin(root) {
    return { name: 'route-catalog', configureServer(server) {
        server.middlewares.use('/route-files.json', async (request, response) => {
            try {
                response.setHeader('Content-Type', 'application/json');
                response.setHeader('Cache-Control', 'no-store');
                response.end(JSON.stringify(await listRouteFiles(root)));
            } catch (error) { response.statusCode = 500; response.end(error.message); }
        });
    } };
}
