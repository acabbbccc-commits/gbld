import { routeCatalogPlugin, saveTimestampedRoute } from './route/routeFiles.js';
import { defineConfig } from 'vite';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getStageSources, parseRouteDataJson } from './src/stageData.js';
import { routeBatchJobsPlugin } from './route/batchJobMiddleware.js';

const projectRoot = path.dirname(fileURLToPath(import.meta.url));

function routeJsonWriter() {
  return {
    name: 'route-json-writer',
    configureServer(server) {
      server.middlewares.use('/__save-route', (request, response, next) => {
        if (request.method !== 'POST') {
          response.statusCode = 405;
          response.end('POST required');
          return;
        }

        let body = '';
        let received = 0;
        let tooLarge = false;
        request.setEncoding('utf8');
        request.on('data', chunk => {
          received += Buffer.byteLength(chunk);
          // Eight pairs of dense rails can exceed the old single-rail limit.
          if (received > 8 * 1024 * 1024) {
            tooLarge = true;
            response.statusCode = 413;
            response.end('Route file is too large');
            request.resume();
            return;
          }
          if (!tooLarge) body += chunk;
        });
        request.on('end', async () => {
          if (tooLarge) return;
          try {
            const routeSet = JSON.parse(body);
            const stageFiles = Object.fromEntries((await getStageSources()).map(source => [source.id, source.routeUrl.slice(2)]));
            if (routeSet?.stageId != null && !Object.hasOwn(stageFiles, routeSet.stageId)) {
              response.statusCode = 400;
              response.end('Unknown route stage');
              return;
            }
            // Older generators still save route.json; index5 names the city explicitly.
            const filename = routeSet?.stageId == null ? 'route.json' : stageFiles[routeSet.stageId];
            const source = (await getStageSources()).find(candidate => candidate.id === routeSet?.stageId);
            const parsed = parseRouteDataJson(routeSet, routeSet?.stageId, source);
            const validRoutes = parsed && parsed.routes.length === routeSet.routes.length;
            if (!validRoutes) {
              response.statusCode = 400;
              response.end('Expected a route-only JSON object with valid routes');
              return;
            }
            const output = JSON.stringify({
              ...(routeSet.stageId == null ? {} : { stageId: routeSet.stageId }),
              routes: routeSet.routes,
            }, null, 2) + '\n';
            let savedFilename = filename;
            if (routeSet.timestamped === true) savedFilename = path.basename(await saveTimestampedRoute(routeSet, projectRoot, filename));
            else await writeFile(path.join(projectRoot, filename), output, 'utf8');
            response.setHeader('Content-Type', 'application/json; charset=utf-8');
            response.end(JSON.stringify({ saved: true, file: savedFilename }));
          } catch (error) {
            response.statusCode = 400;
            response.end(`Invalid route JSON: ${error.message}`);
          }
        });
      });
    },
  };
}

export default defineConfig({
  configFile: false,
  base: './',
  plugins: [routeJsonWriter(), routeBatchJobsPlugin(), routeCatalogPlugin(projectRoot)],
  server: { open: true, watch: { ignored: ['**/.route-jobs/**'] } },
});
