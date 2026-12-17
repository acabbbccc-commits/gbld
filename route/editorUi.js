export const EMPTY_RESULT = 'No routes have been generated yet.';

export function createEditorUi(document) {
    const ids = ['modelSelect', 'loadModelBtn', 'routeCount', 'stopCount', 'generateBtn',
        'exportBtn', 'loading', 'status', 'result', 'legend'];
    const elements = Object.fromEntries(ids.map(id => [id, document.getElementById(id)]));

    return {
        selectedModel: () => elements.modelSelect.value,
        generationOptions: () => ({
            requested: Number(elements.routeCount.value) || 1,
            stopCount: Number(elements.stopCount.value) || 0,
        }),
        bindActions({ load, generate, save }) {
            elements.loadModelBtn.addEventListener('click', load);
            elements.generateBtn.addEventListener('click', generate);
            elements.exportBtn.addEventListener('click', save);
        },
        syncButtons({ busy, hasModel, hasRoutes }) {
            elements.modelSelect.disabled = busy;
            elements.loadModelBtn.disabled = busy;
            elements.generateBtn.disabled = busy || !hasModel;
            elements.exportBtn.disabled = busy || !hasRoutes;
        },
        setStatus(message) { elements.status.textContent = message; },
        setResult(message) { elements.result.textContent = message; },
        showLoading(message) {
            elements.loading.textContent = message;
            elements.loading.style.display = 'block';
        },
        hideLoading() { elements.loading.style.display = 'none'; },
        setLegend(entries) {
            elements.legend.replaceChildren(...entries.map(({ color, label }) => {
                const row = document.createElement('div');
                row.className = 'legend-row';
                const swatch = document.createElement('span');
                swatch.className = 'swatch';
                swatch.style.backgroundColor = '#' + color.toString(16).padStart(6, '0');
                const text = document.createElement('span');
                text.textContent = label;
                row.append(swatch, text);
                return row;
            }));
        },
    };
}
