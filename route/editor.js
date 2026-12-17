import { CURVE_CLEARANCE } from '../src/routeGenerator.js';
import { getModelDefinition } from './models.js';
import { EMPTY_RESULT } from './editorUi.js';

// Keep asynchronous operations and their UI state in one owner. Model metadata
// always comes from the loaded model, even if the select's value has changed.
export function createRouteEditor({ ui, view, preview, loadModel, disposeModel, generateRoutes, saveRoutes, logger = console }) {
    let phase = 'idle';
    let model = null;
    let routes = [];

    function syncButtons() {
        ui.syncButtons({ busy: phase !== 'idle', hasModel: Boolean(model), hasRoutes: routes.length > 0 });
    }

    function clearRoutes(message = EMPTY_RESULT) {
        routes = [];
        preview.clear();
        ui.setLegend([]);
        ui.setResult(message);
    }

    function displayRoutes(generated) {
        const entries = preview.render(generated, model.generator);
        ui.setLegend(entries);
        routes = generated;
        ui.setResult(routes.length
            ? routes.length + ' route pairs generated. Solid lines: skirmish, dashed lines: boss routes. Starts are colored; 100% connection marker is yellow; the boss endpoint is white.'
            : 'No safe route could be generated. Please try again.');
    }

    async function load() {
        if (phase !== 'idle') return;
        const definition = getModelDefinition(ui.selectedModel());
        phase = 'loading';
        clearRoutes();
        if (model) {
            view.removeModel(model.object);
            disposeModel(model);
            model = null;
        }
        syncButtons();
        ui.showLoading(definition.label + ' loading...');
        ui.setStatus('Preparing building data and safe waypoints for the selected model.');
        let loaded = null;
        try {
            loaded = await loadModel(definition, message => ui.setStatus(message));
            view.addModel(loaded.object);
            model = loaded;
            ui.hideLoading();
            ui.setStatus(definition.label + ': ' + model.stats.structures + ' buildings and structures loaded; ' +
                model.stats.anchors + ' safe waypoints prepared.' +
                (model.stats.compute?.backend === 'webgpu' ? ' GPU preferred (WebGPU)' : ' CPU processing') +
                (model.stats.compute?.reason ? ':' + model.stats.compute.reason : ''));
        } catch (error) {
            if (loaded) {
                view.removeModel(loaded.object);
                disposeModel(loaded);
            }
            model = null;
            ui.showLoading(error.message + ' — GBLD in the project root: ' + definition.files.join(' and ') + ' please check the file.');
            ui.setStatus('Route generation is paused because building data could not be loaded. Open this page through an HTTP server.');
            logger.error(error);
        } finally {
            phase = 'idle';
            syncButtons();
        }
    }

    async function generate() {
        if (phase !== 'idle' || !model) return;
        const { requested, stopCount } = ui.generationOptions();
        phase = 'generating';
        clearRoutes('Generating routes...');
        syncButtons();
        const progress = completed => ui.setStatus('Generating routes in parallel (completed): ' + completed + ' / ' + requested);
        progress(0);
        try {
            displayRoutes(await generateRoutes(model.generator.snapshot(), requested, stopCount, { onProgress: progress }));
            const skipped = requested - routes.length;
            ui.setStatus(routes.length + ' / ' + requested + ' routes generated. Each route curve has verified building clearance of ' +
                CURVE_CLEARANCE + ' m or more.' +
                (model.definition.isDaibaMap && routes.length ? ' At least one crossing of the central Rainbow Bridge has also been verified.' : '') +
                (skipped ? ' ' + skipped + ' routes skipped because no safe path was found.' : ''));
        } catch (error) {
            clearRoutes('Route generation failed. Please try again.');
            ui.setStatus('Route generation failed: ' + error.message);
            logger.error(error);
        } finally {
            phase = 'idle';
            syncButtons();
        }
    }

    async function save() {
        if (phase !== 'idle' || !routes.length || !model) return;
        phase = 'saving';
        syncButtons();
        try {
            ui.setStatus(await saveRoutes(model.definition, routes));
        } catch (error) {
            ui.setStatus('Route save failed: ' + error.message);
            logger.error(error);
        } finally {
            phase = 'idle';
            syncButtons();
        }
    }

    const actions = { load, generate, save };
    ui.bindActions(actions);
    syncButtons();
    return { ...actions, snapshot: () => ({ phase, model, routes: [...routes] }) };
}
