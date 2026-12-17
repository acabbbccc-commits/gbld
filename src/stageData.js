import { CONFIG } from './config.js';
import { makeStreetObjectPlacement } from './streetObjectSpec.js';
import { SHIBUYA_GLB_Y_OFFSET } from './glbBuildingData.js';

const DEFAULT_PLAYER_HEIGHT = 4;
const LEGACY_ROUTE_FILE = './route.json';
// The normal game and its day-to-day development target these two city stages.
// Daiba is an optional stage package loaded by loadStageData() below so its
// assets and runtime patch cannot leak into the core stage implementation.
const CITY_STAGE_SOURCES = [
  {
    id: 'shibuya', name: 'SHIBUYA', description: 'Shibuya city stage',
    routeUrl: './route_shibuya.json', glbUrl: './shibuya.glb',
    gpuRouteUrl: './artifacts/routes-gpu/route_shibuya.json',
    glbYOffset: SHIBUYA_GLB_Y_OFFSET, jsonUrl: './shibuya_panels.json',
    stageFeatures: { usesOceanCombat: false, streetDestruction: true, lowAltitudeCombatMotion: true },
  },
  {
    id: 'shinjuku', name: 'SHINJUKU', description: 'Shinjuku city stage',
    routeUrl: './route_shinjuku.json', glbUrl: './shinjuku.glb',
    gpuRouteUrl: './artifacts/routes-gpu/route_shinjuku.json',
    glbYOffset: 100, jsonUrl: null,
    stageFeatures: { usesOceanCombat: false, streetDestruction: true, lowAltitudeCombatMotion: true },
  },
];

const makeStreetObjects = (count = 480) => Array.from({ length: count }, (_, index) =>
  makeStreetObjectPlacement(index));

function makeDefaultEngagements() {
  return [
    { t: 0.18, type: 'mixed', composition: ['ground', 'ground', 'tank', 'heli'], count: 4, spread: 20 },
    { t: 0.44, type: 'mixed', composition: ['ground', 'tank', 'tank', 'heli'], count: 4, spread: 22 },
    // The midboss shortcut is excluded from normal difficulty progression.
    { t: 0.70, type: 'mixed', mode: 'boss', composition: ['bossA', 'heli', 'ground'], count: 3, spread: 24, bossShortcut: 'mid', difficulties: [] },
    { t: 0.94, type: 'mixed', mode: 'boss', composition: ['bossA', 'heli', 'bossB'], count: 3, spread: 24 },
  ];
}

function makeEngagements(stops) {
  if (!Array.isArray(stops) || stops.length === 0) return makeDefaultEngagements();
  return stops.flatMap((stop, index) => {
    const t = Number(stop.t ?? stop.progress);
    if (!Number.isFinite(t)) return [];
    const isBoss = stop.encounterType === 'boss';
    const encounter = {
      t: Math.max(0, Math.min(0.985, t)),
      type: 'mixed',
      composition: isBoss ? ['bossA', 'heli', 'bossB'] : ['ground', 'ground', 'tank', 'heli'],
      count: isBoss ? 3 : 4,
      spread: isBoss ? 24 : 20,
    };
    if (isBoss) encounter.mode = 'boss';
    if (isBoss && stop.bossShortcut === 'mid') encounter.bossShortcut = 'mid';
    const difficulties = Array.isArray(stop.difficulties)
      ? stop.difficulties.filter(level => level !== 'all')
      : [];
    if (difficulties.length || encounter.bossShortcut) encounter.difficulties = difficulties;
    const headingDegrees = Number(stop.headingDegrees);
    if (Number.isFinite(headingDegrees)) encounter.hoverHeading = headingDegrees * Math.PI / 180;
    encounter.id = stop.id || `engagement-${index + 1}`;
    return [encounter];
  }).sort((left, right) => left.t - right.t);
}

function makeRoute(route, index, stageId) {
  const pathPoints = Array.isArray(route.pathPoints) ? route.pathPoints : [];
  const playerHeight = Number(route.playerHeight) || DEFAULT_PLAYER_HEIGHT;
  const totalLength = Number(route.totalLength) || pathPoints.slice(1).reduce((length, point, pointIndex) => {
    const previous = pathPoints[pointIndex];
    return length + Math.hypot(point[0] - previous[0], point[1] - previous[1], point[2] - previous[2]);
  }, 0);
  const engagements = route.useDefaultEngagements === false && route.engagementStops?.length === 0
    ? [] : makeEngagements(route.engagementStops);
  // Add infantry patrols between encounter stops, spaced in world metres.
  const infantryPatrols = [];
  const finalStop = Math.max(0, ...engagements.map(encounter => encounter.t));
  for (let distance = 15; distance < finalStop * totalLength - 15; distance += 15) {
    const t = distance / totalLength;
    if (engagements.some(encounter => Math.abs(encounter.t - t) * totalLength < 15)) continue;
    infantryPatrols.push({ t, type: 'ground', count: 4, spread: 28, infantryPatrol: true });
  }
  return {
    id: route.id || `${stageId}-route-${index + 1}`,
    name: route.name || `Route ${index + 1}`,
    playerHeight,
    lowFlight: route.lowFlight === true,
    altitudeMotion: route.altitudeMotion,
    totalLength,
    finishProgress: Number(route.finishProgress) || 1.05,
    railSpeed: (Number(route.railSpeed) || 14) * CONFIG.player.movementSpeedMultiplier,
    pathPoints,
    bossRoute: route.bossRoute,
    waypoints: Array.isArray(route.waypoints) ? route.waypoints : [],
    engagements: engagements.map(encounter => ({
      ...encounter,
      count: encounter.mode === 'boss'
        ? (encounter.count || encounter.composition?.length || 1) * 2 : 9,
    })),
    routeEnemies: (Array.isArray(route.routeEnemies) ? route.routeEnemies : [
      { t: 0.08, type: 'heli', count: 2, spread: 20 },
      { t: 0.30, type: 'heli', count: 2, spread: 20 },
      { t: 0.58, type: 'tank', count: 2, spread: 18 },
      { t: 0.82, type: 'heli', count: 3, spread: 22 },
    ]).concat(infantryPatrols).sort((left, right) => left.t - right.t).map(encounter => ({
      ...encounter,
      count: Math.max(1, Math.round((encounter.count || encounter.composition?.length || 1) * 9 / 2)),
    })),
    routeStreetObjects: makeStreetObjects(),
    bossStreetObjects: makeStreetObjects(960),
    streetObjectScoreValue: 10,
  };
}

const CITY_ENVIRONMENT = {
  groundLevel: 0,
  playerHeight: DEFAULT_PLAYER_HEIGHT,
  cityBlockSize: 30,
  groundColor: 0x1b2330,
};

export let STAGE_DEFINITIONS = [];
export let DEFAULT_STAGE_ID = '';
export const DEFAULT_STAGE_FILES = CITY_STAGE_SOURCES.map(source => source.routeUrl);
export const GPU_STAGE_FILES = CITY_STAGE_SOURCES.map(source => source.gpuRouteUrl);

let allStageSourcesPromise;

export async function getStageSources() {
  if (!allStageSourcesPromise) {
    allStageSourcesPromise = import('../daiba/stageData.js')
      .then(({ DAIBA_STAGE_SOURCE }) => [...CITY_STAGE_SOURCES, DAIBA_STAGE_SOURCE])
      .catch(error => {
        console.warn('[StageData] Optional Daiba stage package unavailable:', error);
        return [...CITY_STAGE_SOURCES];
      });
  }
  return allStageSourcesPromise;
}

export function parseRouteDataJson(data, stageId = data?.stageId || 'shibuya', sourceOverride = null) {
  if (!data || !Array.isArray(data.routes) || data.routes.length === 0) return null;
  const source = sourceOverride || CITY_STAGE_SOURCES.find(stage => stage.id === stageId);
  if (!source || (data.stageId != null && data.stageId !== stageId)) return null;
  const routes = data.routes
    .filter(route => Array.isArray(route.pathPoints) && route.pathPoints.length >= 2 &&
      route.pathPoints.every(point => Array.isArray(point) && point.length >= 3 &&
        point.slice(0, 3).every(Number.isFinite)) && validBossRoute(route))
    .map((route, index) => makeRoute(route, index, stageId));
  if (!routes.length) return null;
  return {
    ...source,
    environment: CITY_ENVIRONMENT,
    rendering: {
      skyColor: 0x091424,
      fogColor: 0x142033,
      fogNear: 50,
      fogFar: 300,
    },
    routes,
  };
}

function validBossRoute(route) {
  if (route.bossRoute == null) return true; // index3 and older files remain usable.
  const points = route.bossRoute.pathPoints;
  if (!Array.isArray(points) || points.length < 2 || !points.every(point =>
    Array.isArray(point) && point.length >= 3 && point.slice(0, 3).every(Number.isFinite))) return false;
  const end = route.pathPoints.at(-1);
  if (Math.hypot(...points[0].slice(0, 3).map((value, i) => value - end[i])) > 0.05) return false;
  return points.some(point => Math.hypot(point[0] - end[0], point[2] - end[2]) > 1);
}

async function readStageRoutes(routeFile, source, allowMissing = false) {
  const response = await fetch(routeFile, { cache: 'no-store' });
  if (allowMissing && response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Route data ${routeFile} could not be loaded (${response.status} ${response.statusText})`);
  }
  const stage = parseRouteDataJson(await response.json(), source.id, source);
  if (!stage) throw new Error(`${routeFile} has no valid routes. Check routes and pathPoints.`);
  console.log(`[StageData] Loaded ${stage.routes.length} routes from ${routeFile}; map: ${stage.glbUrl}`);
  return stage;
}

function sourceOwnsRouteFile(source, routeFile) {
  if (typeof routeFile !== 'string') return false;
  const normalized = routeFile.replace(/^\.\//, '');
  const candidates = [source.routeUrl, source.gpuRouteUrl].filter(Boolean)
    .map(file => file.replace(/^\.\//, ''));
  if (candidates.includes(normalized)) return true;
  const base = source.routeUrl.split('/').at(-1).replace(/\.json$/, '');
  return new RegExp(`(?:^|/)${base}\\d{14}\\.json$`).test(routeFile);
}

export async function loadStageData(routeFile) {
  const stageSources = await getStageSources();
  let stages;
  if (routeFile) {
    const source = stageSources.find(stage => sourceOwnsRouteFile(stage, routeFile))
      || stageSources[0];
    stages = [await readStageRoutes(routeFile, source)];
  } else {
    const results = await Promise.allSettled(stageSources.map(async source => {
      const stage = await readStageRoutes(source.routeUrl, source, true);
      // Preserve existing Shibuya routes until that city is saved from index5.
      return stage || (source.id === 'shibuya' ? readStageRoutes(LEGACY_ROUTE_FILE, source, true) : null);
    }));
    stages = results.flatMap((result, index) => {
      if (result.status === 'rejected') {
        console.warn(`[StageData] Unable to load ${stageSources[index].routeUrl}:`, result.reason);
        return [];
      }
      return result.value ? [result.value] : [];
    });
    const gpuResults = await Promise.allSettled(stageSources.map(source =>
      readStageRoutes(source.gpuRouteUrl, source, true)));
    gpuResults.forEach((result, index) => {
      if (result.status === 'rejected') {
        console.warn(`[StageData] Unable to load ${stageSources[index].gpuRouteUrl}:`, result.reason);
        return;
      }
      if (!result.value) return;
      const gpuStage = result.value;
      let stage = stages.find(item => item.id === gpuStage.id);
      if (!stage) {
        stage = { ...gpuStage, routes: [] };
        stages.push(stage);
      }
      const usedIds = new Set(stage.routes.map(route => route.id));
      for (const route of gpuStage.routes) {
        let id = `gpu:${route.id}`;
        while (usedIds.has(id)) id = `gpu:${id}`;
        usedIds.add(id);
        stage.routes.push({ ...route, id, name: `${route.name}(GPU generation)`,
          generationSource: 'gpu', routeUrl: stageSources[index].gpuRouteUrl });
      }
    });
    let extraFiles = [];
    try {
      const response = await fetch('./route-files.json', { cache: 'no-store' });
      if (response.ok) extraFiles = await response.json();
    } catch (error) { console.warn('[StageData] Route catalog unavailable:', error); }
    if (Array.isArray(extraFiles)) for (const file of new Set(extraFiles)) {
      const source = stageSources.find(candidate => {
        const base = candidate.routeUrl.split('/').at(-1).replace(/\.json$/, '');
        return typeof file === 'string' && new RegExp(`(?:^|/)${base}\\d{14}\\.json$`).test(file);
      });
      const match = source && file.match(/(\d{14})\.json$/);
      if (!source || !match) continue;
      try {
        const loaded = await readStageRoutes(file, source, true);
        if (!loaded) continue;
        let stage = stages.find(stage => stage.id === source.id);
        if (!stage) { stage = { ...loaded, routes: [] }; stages.push(stage); }
        const stamp = match[1];
        const label = `${stamp.slice(0,4)}/${stamp.slice(4,6)}/${stamp.slice(6,8)} ${stamp.slice(8,10)}:${stamp.slice(10,12)}:${stamp.slice(12,14)}`;
        for (const [index, route] of loaded.routes.entries()) stage.routes.push({ ...route,
          id: `${file}:${index}:${route.id}`, name: `${route.name} [${label}]`, routeUrl: file,
          generationSource: file.includes('routes-gpu/') ? 'gpu' : 'generated' });
      } catch (error) { console.warn(`[StageData] Unable to load ${file}:`, error); }
    }
    if (!stages.length) {
      throw new Error('No valid stage routes are available. Generate routes in index5.html or route/index6.html and save the city-stage route JSON.');
    }
  }
  STAGE_DEFINITIONS = stages;
  DEFAULT_STAGE_ID = stages[0].id;
  return STAGE_DEFINITIONS;
}

export function getStageDefinition(stageId) {
  return STAGE_DEFINITIONS.find(stage => stage.id === stageId) || STAGE_DEFINITIONS[0];
}

export function getRouteDefinition(stageDefinition, routeId) {
  return stageDefinition.routes.find(route => route.id === routeId) || stageDefinition.routes[0];
}

export function createStageConfig(stageDefinition, routeDefinition, mapType = 'glb') {
  return {
    ...stageDefinition.environment,
    ...routeDefinition,
    glbUrl: stageDefinition.glbUrl,
    glbUrls: stageDefinition.glbUrls,
    glbYOffset: stageDefinition.glbYOffset,
    alignBuildingBases: stageDefinition.alignBuildingBases,
    mapType: mapType === 'glb' || !stageDefinition.jsonUrl ? 'glb' : 'json',
    jsonUrl: stageDefinition.jsonUrl,
    stageId: stageDefinition.id,
    stageName: stageDefinition.name,
    routeName: routeDefinition.name,
    stageDescription: stageDefinition.description,
    rendering: { ...CONFIG.rendering, ...stageDefinition.rendering },
    stageFeatures: stageDefinition.stageFeatures,
  };
}
