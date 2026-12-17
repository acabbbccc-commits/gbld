const query = new URLSearchParams(globalThis.location?.search || '');
const requested = query.get('textureProfile');
export const textureProfile = ['original', 'none', '4096', '2048'].includes(requested) ? requested : 'original';
// Kept in exported logs for comparison with historical captures.
export const destructionDebrisEnabled = false;
export const startupMetrics = { startedAt: new Date().toISOString(), startMs: performance.now(),
  navigationStartMs: 0, textureProfile, events: [], loads: [], errors: [], images: [] };

export function beginPhase(name, details = {}) {
  const startMs = performance.now();
  return () => startupMetrics.events.push({ name, startMs, durationMs: performance.now() - startMs, ...details });
}
