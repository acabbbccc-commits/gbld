import { routeTimestamp } from './routeFilesBrowser.js';
export const ROUTE_SAVE_NOTIFICATION_KEY = 'aerial-assault-routes-saved';

export async function saveRouteSet(definition, routes, {
    fetch = globalThis.fetch,
    document = globalThis.document,
    url = globalThis.URL,
    schedule = globalThis.setTimeout,
    notifySaved = () => globalThis.localStorage.setItem(ROUTE_SAVE_NOTIFICATION_KEY, String(Date.now())),
    logger = console,
} = {}) {
    const { stageId } = definition;
    let exportFileName = definition.exportFileName.replace(/\.json$/, routeTimestamp() + '.json');
    const exportData = { stageId, routes, timestamped: true };
    try {
        const response = await fetch('/__save-route', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(exportData),
        });
        if (!response.ok) throw new Error(`Save API is unavailable (${response.status})`);
        if (response.json) exportFileName = (await response.json()).file || exportFileName;
        try {
            notifySaved();
        } catch (error) {
            logger.warn('Route save notification unavailable.', error);
        }
        return routes.length + ' routes saved to ' + exportFileName + ' in the GBLD project root. Select the matching stage in index.html.';
    } catch (error) {
        const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
        const objectUrl = url.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = objectUrl;
        link.download = exportFileName;
        link.click();
        schedule(() => url.revokeObjectURL(objectUrl), 1000);
        logger.warn('Direct ' + exportFileName + ' save unavailable; downloaded the file instead.', error);
        return exportFileName + ' downloaded. Save it in the GBLD project root and select the matching stage in index.html.';
    }
}
