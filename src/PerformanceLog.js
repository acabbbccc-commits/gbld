// Historical investigation utility. The game entry point no longer imports or
// attaches this logger, so normal launches have no capture panel or downloads.
// Manual performance capture. Timing hooks are active only during a capture.
import { startupMetrics, textureProfile, destructionDebrisEnabled } from './StartupMetrics.js';
import { localizeElement, registerMessages } from './i18n.js';
import performanceMessages from './locales/performance.json' with { type: 'json' };

registerMessages(performanceMessages);

const STORAGE_KEY = 'aerial-assault-performance-log-v1';
const DURATION_MS = 30000;

function summarize(values) {
  if (!values.length) return { count: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  return { count: values.length, meanMs: values.reduce((a, b) => a + b, 0) / values.length,
    p50Ms: sorted[Math.floor((sorted.length - 1) * 0.5)],
    p95Ms: sorted[Math.ceil((sorted.length - 1) * 0.95)], maxMs: sorted.at(-1) };
}

export function attachPerformanceLog(game) {
  let active = null, timer, observer, lastFrame = null, lastSaved = null;
  const panel = document.createElement('div');
  panel.style.cssText = 'position:fixed;right:10px;bottom:10px;z-index:2000;background:#15202ddd;color:white;padding:8px;font:12px sans-serif;cursor:default';
  const status = document.createElement('span');
  function showStatus(state) {
    status.dataset.i18n = `performance.${state}`;
    localizeElement(status);
  }
  showStatus('ready');
  const condition = document.createElement('select');
  condition.dataset.i18nTitle = 'performance.condition';
  localizeElement(condition);
  for (const value of ['original', 'none', '4096', '2048']) {
    const option = document.createElement('option');
    option.value = value;
    option.dataset.i18n = `performance.image.${value}`;
    localizeElement(option);
    condition.append(option);
  }
  condition.value = textureProfile;
  condition.addEventListener('change', () => {
    if (active) stop('condition-change');
    const url = new URL(location.href); url.searchParams.set('textureProfile', condition.value); location.href = url.href;
  });
  const save = document.createElement('button');
  save.dataset.profileSave = '';
  save.dataset.i18n = 'performance.save';
  localizeElement(save);
  save.disabled = true;
  const again = document.createElement('button');
  again.dataset.i18n = 'performance.savePrevious';
  localizeElement(again);
  again.hidden = true;
  panel.append(condition, status, save, again); document.body.append(panel);
  for (const type of ['mousedown', 'mouseup', 'click']) panel.addEventListener(type, e => e.stopPropagation());
  const heap = () => performance.memory ? { usedBytes: performance.memory.usedJSHeapSize,
    totalBytes: performance.memory.totalJSHeapSize, limitBytes: performance.memory.jsHeapSizeLimit } : null;

  function download(saved) {
    const url = URL.createObjectURL(new Blob([saved.text], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = saved.filename;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  try { lastSaved = JSON.parse(localStorage.getItem(STORAGE_KEY)); again.hidden = !lastSaved; } catch { /* Storage may be unavailable. */ }
  again.addEventListener('click', () => { if (lastSaved) download(lastSaved); });

  function stop(reason = 'manual') {
    if (!active) return;
    const log = active; active = null; clearTimeout(timer);
    if (observer) {
      for (const e of observer.takeRecords()) log.longTasks.push({ tMs: e.startTime - log.startPerformanceMs, durationMs: e.duration });
      observer.disconnect(); observer = null;
    }
    log.finishedAt = new Date().toISOString(); log.elapsedMs = performance.now() - log.startPerformanceMs;
    log.stopReason = reason; log.finalHeap = heap();
    log.startup = structuredClone(startupMetrics);
    log.resourceTimings = performance.getEntriesByType('resource').filter(e => !e.name.startsWith('data:')).map(e => ({
      url: e.name, startMs: e.startTime, durationMs: e.duration, transferSize: e.transferSize, decodedBodySize: e.decodedBodySize }));
    log.summary = { frameInterval: summarize(log.frames.map(f => f.intervalMs).filter(Number.isFinite)),
      frameCPU: summarize(log.frames.map(f => f.cpuMs)), renderSubmission: summarize(log.frames.map(f => f.renderSubmissionMs)),
      methods: Object.fromEntries([...new Set(log.operations.map(o => o.name))].map(name => [name, summarize(log.operations.filter(o => o.name === name).map(o => o.ms))])),
      longTaskCount: log.longTasks.length, longTaskTotalMs: log.longTasks.reduce((sum, e) => sum + e.durationMs, 0) };
    log.scenarioSummary = Object.fromEntries([...new Set(log.frames.map(f => f.scenario))].map(name => {
      const frames = log.frames.filter(f => f.scenario === name);
      return [name, { frameCount: frames.length, frameInterval: summarize(frames.map(f => f.intervalMs).filter(Number.isFinite)),
        frameCPU: summarize(frames.map(f => f.cpuMs)), renderSubmission: summarize(frames.map(f => f.renderSubmissionMs)),
        maxParticles: Math.max(...frames.map(f => f.particles)), maxExplosions: Math.max(...frames.map(f => f.explosions)) }];
    }));
    const filename = `aerial-assault-${log.mapType}-${textureProfile}-debris-${destructionDebrisEnabled ? 'on' : 'off'}-easy-${log.startedAt.replace(/[:.]/g, '-')}.json`;
    log.localBackup = true;
    lastSaved = { filename, text: JSON.stringify(log, null, 2) };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(lastSaved)); }
    catch { log.localBackup = false; }
    lastSaved.text = JSON.stringify(log, null, 2);
    download(lastSaved); save.disabled = true; again.hidden = false;
    showStatus('saved');
  }
  save.addEventListener('click', () => stop());

  function wrap(object, name, label = name) {
    if (typeof object?.[name] !== 'function') return;
    const original = object[name];
    object[name] = function (...args) {
      const log = active;
      if (!log) return original.apply(this, args);
      const start = performance.now(), before = game.stage._jsonCity?.remainingPanels;
      const particlesBefore = game.effects.particles.length;
      try { return original.apply(this, args); }
      finally { log.operations.push({ name: label, tMs: start - log.startPerformanceMs,
        destructionEffect: label === 'effects.createExplosion' && args[2]?.destruction === true,
        particlesBefore, particlesAfter: game.effects.particles.length,
        ms: performance.now() - start, removedPanels: Math.max(0, (before ?? 0) - (game.stage._jsonCity?.remainingPanels ?? before ?? 0)) }); }
    };
  }

  let hookedStage;
  let hookedCity;
  function hookStage() {
    if (hookedStage !== game.stage) {
      hookedStage = game.stage;
      for (const name of ['raycastBuilding', 'damageBuildingAt', 'damageBuildingsInRadius']) wrap(game.stage, name, `stage.${name}`);
    }
    if (hookedCity !== game.stage._jsonCity) {
      hookedCity = game.stage._jsonCity;
      for (const name of ['rebuildIndex', 'damageHit', 'damageRadius']) wrap(hookedCity, name, `city.${name}`);
    }
  }
  let frameRenderMs = 0;
  const render = game.renderer.render;
  game.renderer.render = function (...args) {
    const city = game.stage._jsonCity;
    const load = startupMetrics.loads.find(load => load.id === city?.profileLoadId);
    if (load && !load.firstRender) {
      const startMs = performance.now();
      const result = render.apply(this, args);
      const submissionMs = performance.now() - startMs;
      if (active) frameRenderMs += submissionMs;
      const waitStart = performance.now();
      this.getContext().finish();
      load.firstRender = { startMs, submissionMs, completionWaitMs: performance.now() - waitStart,
        totalMs: performance.now() - startMs, includes: 'CPU submission + synchronous driver/GPU completion wait; once per loaded JSON city' };
      return result;
    }
    if (!active) return render.apply(this, args);
    const start = performance.now();
    try { return render.apply(this, args); }
    finally { frameRenderMs += performance.now() - start; }
  };
  const animate = game._animate;
  game._animate = function (...args) {
    const log = active;
    if (!log) return animate.apply(this, args);
    hookStage();
    const start = performance.now(), intervalMs = lastFrame === null ? null : start - lastFrame;
    const operationStart = log.operations.length;
    lastFrame = start; frameRenderMs = 0;
    try { return animate.apply(this, args); }
    finally {
      const info = game.renderer.info;
      const operations = log.operations.slice(operationStart);
      const destroyed = operations.some(o => o.removedPanels > 0 || o.destructionEffect);
      const rocket = operations.some(o => ['game.fireMissile', 'game.detonateMissile'].includes(o.name));
      const scenario = destroyed && rocket ? 'destruction+rocket' : rocket ? 'rocket' : destroyed ? 'destruction' : operations.some(o => o.name === 'game.shoot') ? 'shooting' : 'other';
      log.frames.push({ tMs: start - log.startPerformanceMs, intervalMs, cpuMs: performance.now() - start,
        scenario,
        operationStart, operationCount: log.operations.length - operationStart,
        particles: game.effects.particles.length, explosions: game.effects.explosions.length,
        destructionParticles: game.effects.particles.filter(p => p.kind === 'destruction').length,
        blastParticles: game.effects.particles.filter(p => p.kind === 'blast').length,
        pendingEffects: game.effects.pendingEffects.length, tracers: game.effects.tracers.length,
        missiles: game.missiles.length,
        renderSubmissionMs: frameRenderMs, state: game.state, hidden: document.hidden, shooting: game.input.isShooting,
        railProgress: game.player.railProgress, remainingPanels: game.stage._jsonCity?.remainingPanels,
        drawCalls: info.render.calls, triangles: info.render.triangles, lines: info.render.lines,
        geometries: info.memory.geometries, textures: info.memory.textures });
    }
  };
  wrap(game, '_startGame', 'game.startGame');
  wrap(game, '_handleShoot', 'game.shoot');
  wrap(game, '_fireMissile', 'game.fireMissile');
  wrap(game, '_detonateMissile', 'game.detonateMissile');
  wrap(game, '_updateMissiles', 'game.updateMissiles');
  for (const name of ['createExplosion', 'update']) {
    wrap(game.effects, name, `effects.${name}`);
  }

  function start() {
    if (active) stop('next-easy-start');
    const gl = game.renderer.getContext(), debug = gl.getExtension('WEBGL_debug_renderer_info');
    const textures = game.stage._jsonCity?.mesh.material;
    active = { schemaVersion: 3, startedAt: new Date().toISOString(), timezone: 'Asia/Tokyo', startPerformanceMs: performance.now(),
      trigger: 'EASY button click, capture phase before game start', mapType: game.mapType,
      textureProfile, destructionDebrisEnabled, startup: structuredClone(startupMetrics),
      stage: game.stageDefinition.id, route: game.routeDefinition.id, initialHeap: heap(),
      environment: { userAgent: navigator.userAgent, viewport: [innerWidth, innerHeight], devicePixelRatio,
        rendererPixelRatio: game.renderer.getPixelRatio(), hardwareConcurrency: navigator.hardwareConcurrency,
        gpu: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER), maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE) },
      textureImages: (Array.isArray(textures) ? textures : []).filter(m => m.map?.image).map(m => ({ width:m.map.image.width,height:m.map.image.height,generateMipmaps:m.map.generateMipmaps })),
      notes: ['Startup phases use page performance timestamps; gameplay timestamps are relative to EASY click.',
        '4096/2048 decode the original embedded JPEG then resize: this comparison measures resized rendering, not smaller-file transfer/decode.',
        'No-texture retains original JSON, UVs and material groups; skips image decode/loading.',
        'Scenarios are inferred from operations in each frame; lingering effects are recorded as particle/explosion/missile counts.',
        'All impact and destruction particles and scenery fragments are disabled. Particle counters remain zero for compatibility with historical captures. Blast spheres, damage and scoring remain enabled.',
        'renderSubmissionMs measures CPU submission, not GPU completion; frame intervals include scheduling and GPU backpressure.',
        'Operation timings are nested; do not sum parent and child durations.', 'Heap values are approximate; GPU memory is not measured.'],
      frames: [], operations: [], longTasks: [], visibilityChanges: [] };
    lastFrame = null; hookStage();
    if (PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
      const log = active;
      observer = new PerformanceObserver(list => { for (const e of list.getEntries()) if (e.startTime >= log.startPerformanceMs) log.longTasks.push({ tMs:e.startTime-log.startPerformanceMs,durationMs:e.duration }); });
      observer.observe({ type: 'longtask' });
    }
    timer = setTimeout(() => stop('30-second-limit'), DURATION_MS);
    showStatus('recording');
    save.disabled = false;
  }
  document.addEventListener('click', event => {
    const button = event.target.closest?.('[data-difficulty="easy"]');
    if (game.state === 'start' && button && !button.disabled) start();
  }, true);
  document.addEventListener('visibilitychange', () => {
    if (active) active.visibilityChanges.push({ tMs:performance.now()-active.startPerformanceMs,hidden:document.hidden });
  });
  window.addEventListener('pagehide', () => stop('pagehide'));
  return { stop, get active() { return Boolean(active); } };
}
