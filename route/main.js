import '../daiba/patch.js'; // The route editor opts into the isolated Daiba package explicitly.
import { createEditorUi } from './editorUi.js';
import { createSceneView } from './sceneView.js';
import { createRoutePreview } from './routePreview.js';
import { createRouteEditor } from './editor.js';
import { loadEditorModel, disposeEditorModel } from './modelData.js';
import { generateRoutesParallel } from './routeGenerationPool.js';
import { saveRouteSet } from './routeExport.js';
import { createRouteBatchApi } from './batchApi.js';
import { createBatchUi } from './batchUi.js';

// One line from the HTML console: await routeApi.generateAll({ save: true });
const routeApi = createRouteBatchApi();
const batchUi = createBatchUi({ document, api: routeApi });
globalThis.routeApi = { ...routeApi,
    generateAll: async options => batchUi.track(await routeApi.generateAll(options)),
    save: async id => batchUi.track(await routeApi.save(id)),
};

const ui = createEditorUi(document);
const view = createSceneView();
const preview = createRoutePreview(view.scene);
const editor = createRouteEditor({
    ui, view, preview,
    loadModel: loadEditorModel,
    disposeModel: disposeEditorModel,
    generateRoutes: (snapshot, requested, stopCount, options) => generateRoutesParallel(snapshot, requested, stopCount, {
        ...options, threeUrl: import.meta.resolve('three'),
    }),
    saveRoutes: saveRouteSet,
});

view.start();
editor.load();
