import { createRouteGenerator } from '../src/routeGenerator.js';

let generator = null;

self.onmessage = async ({ data }) => {
    try {
        if (data.type === 'initialize') {
            // Workers do not inherit the document's import map. Receive its
            // resolved Three.js URL so both Vite and a plain HTTP server work.
            const THREE = await import(/* @vite-ignore */ data.threeUrl);
            generator = createRouteGenerator(THREE, {
                isDaibaMap: data.snapshot.isDaibaMap,
                snapshot: data.snapshot,
                // The worker can keep computing without browser timer delays.
                yieldControl: () => Promise.resolve(),
            });
            self.postMessage({ ready: true });
        } else if (data.type === 'generate') {
            if (!generator) throw new Error('Route generation Worker has not been initialized.');
            const route = await generator.createRoute(data.routeNumber, data.stopCount);
            self.postMessage({ route });
        } else {
            throw new Error('Unknown route-generation Worker request.');
        }
    } catch (error) {
        self.postMessage({ error: error.message || String(error) });
    }
};
