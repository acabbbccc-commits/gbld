import * as THREE from 'three';
import { createRouteGenerator } from '../../src/routeGenerator.js';
const round = value => Math.round(value * 1000) / 1000;

  function bridgeDistance(point, bridge) {
    let nearest = Infinity;
    for (let i = 1; i < (bridge?.samples.length || 0); i++) {
      const a = bridge.samples[i - 1], b = bridge.samples[i], dx = b.x - a.x, dz = b.z - a.z;
      const t = THREE.MathUtils.clamp(((point[0] - a.x) * dx + (point[2] - a.z) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      nearest = Math.min(nearest, Math.hypot(point[0] - a.x - dx * t, point[2] - a.z - dz * t));
    }
    return nearest;
  }
  export function elevateDaibaRoute(route, snapshot, roof, roofClearance = 12) {
    const bridge = snapshot.requiredBridge;
    const highBase = Math.max(30, roof + roofClearance);
    const pathBases = [];
    const raise = points => points.map(point => {
      const distance = bridgeDistance(point, bridge);
      // Preserve the validated bridge path and approach, blend over 80 metres.
      const blend = THREE.MathUtils.smoothstep(distance, (bridge?.halfWidth || 0) + 30, (bridge?.halfWidth || 0) + 110);
      const base = highBase * blend;
      pathBases.push([point[0], base, point[2]]);
      return [point[0], round(point[1] + base), point[2]];
    });
    const mainPoints = raise(route.pathPoints);
    const bossPoints = raise(route.bossRoute.pathPoints); bossPoints[0] = mainPoints.at(-1).slice();
    const generator = createRouteGenerator(THREE, { snapshot, isDaibaMap: true });
    const mainCurve = generator.makeCurve(mainPoints), bossCurve = generator.makeCurve(bossPoints);
    // These are production generation guards, not a test suite. Recheck the
    // changed curves rather than exporting a rail through the bridge structure.
    if (!generator.curveIsClear(mainCurve) || !generator.curveIsClear(bossCurve) || !generator.curvePassesRequiredBridge(mainCurve)) return null;
    route.pathPoints = mainPoints; route.bossRoute.pathPoints = bossPoints;
    route.totalLength = round(mainCurve.getLength()); route.bossRoute.totalLength = round(bossCurve.getLength());
    route.playerHeight = mainPoints[0][1];
    route.waypoints = mainPoints.map((position, i) => ({ sequence: i + 1, name: `Waypoint ${i + 1}`, position: position.slice() }));
    if (route.bossRoute.waypoints) route.bossRoute.waypoints = bossPoints.map((position, i) => ({ sequence: i + 1, name: `Boss Waypoint ${i + 1}`, position: position.slice() }));
    for (const stop of route.engagementStops || []) {
      const point = mainCurve.getPointAt(stop.t), tangent = mainCurve.getTangentAt(stop.t);
      stop.position = point.toArray().map(round);
      stop.headingDegrees = Math.round((THREE.MathUtils.radToDeg(Math.atan2(tangent.x, tangent.z)) + 360) % 360);
    }
    // Hover and chase also use this local virtual floor so they cannot clamp
    // the high rail back down to the original 2..15 metre band.
    const surfacePath = [...pathBases.slice(0, mainPoints.length)];
    const bossBases = pathBases.slice(mainPoints.length);
    // Put a duplicate endpoint between legs, avoiding an artificial connector.
    surfacePath.push(surfacePath.at(-1).slice(), ...bossBases);
    route.altitudeMotion = { ...route.altitudeMotion, surfaceWidth: 8,
      surfacePath: surfacePath.map(point => point.slice()), minHeight: 2, maxHeight: 15, hoverPeriod: 12,
      patch19HighRoute: true, patch19RoofHeight: round(roof) };
    // On the actual bridge the floor includes the real deck height.
    for (const point of route.altitudeMotion.surfacePath) {
      if (point[1] !== 0 || !bridge) continue;
      let nearest = bridge.halfWidth + 1;
      for (const sample of bridge.samples) {
        const distance = Math.hypot(point[0] - sample.x, point[2] - sample.z);
        if (distance <= nearest) { nearest = distance; point[1] = sample.deckY; }
      }
    }
    return route;
  }

