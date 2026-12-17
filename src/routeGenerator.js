// Shared geometry checks for the editor and its route-generation workers.
export const CURVE_CLEARANCE = 0.5;
const ROUTE_HEIGHT = 0;
const GRID_SIZE = 1;
const BUILDING_CELL_SIZE = 48;
const ROUTE_CLEARANCE = 0.75;
const ANCHOR_STEP = 4;

export function createRouteGenerator(THREE, {
    isDaibaMap = false,
    onProgress = () => {},
    yieldControl = () => new Promise(resolve => setTimeout(resolve, 0)),
    snapshot = null,
    requiredBridge = null,
    prepareSpatial = null,
} = {}) {
    let buildingBounds = [];
    let buildingCells = new Map();
    let worldBounds = null;
    let safeAnchors = [];
    let spatial = snapshot?.spatial ?? null;
    let compute = snapshot?.compute ?? { backend: 'cpu', reason: 'GPU Compute backend unspecified' };
    function spatialIndex(x, z) {
        if (!spatial || !Number.isInteger(x) || !Number.isInteger(z)) return -1;
        const dx = x - spatial.minX, dz = z - spatial.minZ;
        return dx >= 0 && dz >= 0 && dx < spatial.width && dz < spatial.height ? dz * spatial.width + dx : -1;
    }
    const corridorCache = new Map();
    // This requirement is supplied only by index6's Daiba editor and survives
    // the structured clone into each route-generation worker.
    const bridgePassage = isDaibaMap ? snapshot?.requiredBridge ?? requiredBridge : null;
    const bridgeIds = new Set(bridgePassage?.structureIds);
    const bridgeCells = new Map();
    if (bridgePassage) {
        for (let i = 0; i < bridgePassage.samples.length - 1; i++) {
            const a = bridgePassage.samples[i], b = bridgePassage.samples[i + 1];
            const radius = bridgePassage.halfWidth;
            for (let x = Math.floor((Math.min(a.x, b.x) - radius) / 16); x <= Math.floor((Math.max(a.x, b.x) + radius) / 16); x++) {
                for (let z = Math.floor((Math.min(a.z, b.z) - radius) / 16); z <= Math.floor((Math.max(a.z, b.z) + radius) / 16); z++) {
                    const key = x + ',' + z;
                    if (!bridgeCells.has(key)) bridgeCells.set(key, []);
                    bridgeCells.get(key).push([a, b]);
                }
            }
        }
    }

    function bridgeProfile(x, z) {
        let closest = null, nearest = bridgePassage?.halfWidth ?? 0;
        for (const [a, b] of bridgeCells.get(Math.floor(x / 16) + ',' + Math.floor(z / 16)) || []) {
            const dx = b.x - a.x, dz = b.z - a.z;
            const t = THREE.MathUtils.clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz), 0, 1);
            const distance = Math.hypot(x - a.x - t * dx, z - a.z - t * dz);
            if (distance > nearest) continue;
            nearest = distance;
            closest = { deckY: a.deckY + (b.deckY - a.deckY) * t,
                ceilingY: Math.min(a.ceilingY ?? Infinity, b.ceilingY ?? Infinity) };
        }
        return closest;
    }

    function isCityCorridor(x, z) {
        const index = spatialIndex(x, z);
        if (index >= 0 && spatial.corridors[index] !== 2) return spatial.corridors[index] === 1;
        const key = x + ',' + z;
        if (corridorCache.has(key)) return corridorCache.get(key);
        // Daiba includes wide roads and waterfront edges with structures on
        // only one side. Keep routes near the map's structures there.
        if (isDaibaMap) {
            const corridor = pointToBuildingDistance(x, z, 120) <= 120;
            corridorCache.set(key, corridor);
            return corridor;
        }
        const sides = [];
        for (const building of nearbyBuildings(x, z, 55)) {
            const boxDx = Math.max(building.minX - x, 0, x - building.maxX);
            const boxDz = Math.max(building.minZ - z, 0, z - building.maxZ);
            if (Math.hypot(boxDx, boxDz) > 55) continue;
            let distance = Infinity;
            let closest = null;
            for (let i = 0, j = building.ring.length - 1; i < building.ring.length; j = i++) {
                const a = building.ring[j], b = building.ring[i];
                const dx = b[0] - a[0], dz = b[1] - a[1];
                const t = THREE.MathUtils.clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
                const vx = a[0] + t * dx - x, vz = a[1] + t * dz - z;
                const d = Math.hypot(vx, vz);
                if (d < distance) { distance = d; closest = [vx / (d || 1), vz / (d || 1)]; }
            }
            if (distance <= 55) {
                if (sides.some(side => Math.min(side.distance, distance) <= 26 &&
                    side.direction[0] * closest[0] + side.direction[1] * closest[1] < -0.35)) {
                    corridorCache.set(key, true);
                    return true;
                }
                sides.push({distance, direction: closest});
            }
        }
        // Buildings must lie on opposite sides; a lone city edge is not a corridor.
        const corridor = sides.some(a => a.distance <= 26 && sides.some(b =>
            a !== b && a.direction[0] * b.direction[0] + a.direction[1] * b.direction[1] < -0.35));
        corridorCache.set(key, corridor);
        return corridor;
    }

    function rounded(value) {
        return Number(value.toFixed(3));
    }

    function pointInPolygon(x, z, ring) {
        let inside = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const xi = ring[i][0], zi = ring[i][1];
            const xj = ring[j][0], zj = ring[j][1];
            if (((zi > z) !== (zj > z)) &&
                (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) {
                inside = !inside;
            }
        }
        return inside;
    }

    function distanceToSegment(px, pz, ax, az, bx, bz) {
        const dx = bx - ax;
        const dz = bz - az;
        const lengthSquared = dx * dx + dz * dz;
        if (lengthSquared === 0) return Math.hypot(px - ax, pz - az);
        const t = THREE.MathUtils.clamp(((px - ax) * dx + (pz - az) * dz) / lengthSquared, 0, 1);
        return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
    }

    function nearbyBuildings(x, z, radius = 0) {
        const minCellX = Math.floor((x - radius) / BUILDING_CELL_SIZE);
        const maxCellX = Math.floor((x + radius) / BUILDING_CELL_SIZE);
        const minCellZ = Math.floor((z - radius) / BUILDING_CELL_SIZE);
        const maxCellZ = Math.floor((z + radius) / BUILDING_CELL_SIZE);
        const nearby = new Set();
        for (let cellX = minCellX; cellX <= maxCellX; cellX++) {
            for (let cellZ = minCellZ; cellZ <= maxCellZ; cellZ++) {
                const cell = buildingCells.get(cellX + ',' + cellZ);
                if (cell) for (const building of cell) nearby.add(building);
            }
        }
        return nearby;
    }

    function pointToBuildingDistance(x, z, radius = 42) {
        const index = spatialIndex(x, z);
        if (index >= 0 && spatial.radius === radius) {
            const distance = spatial.distances[index];
            // Resolve safety thresholds using the original double precision geometry.
            if (distance > 1e29) return Infinity;
            if (Math.abs(distance - ROUTE_CLEARANCE) > 0.002 && Math.abs(distance - radius) > 0.002) return distance;
        }
        let nearest = Infinity;
        for (const building of nearbyBuildings(x, z, radius)) {
            const dx = Math.max(building.minX - x, 0, x - building.maxX);
            const dz = Math.max(building.minZ - z, 0, z - building.maxZ);
            if (Math.hypot(dx, dz) >= nearest) continue;
            if (pointInPolygon(x, z, building.ring)) return 0;
            for (let i = 0, j = building.ring.length - 1; i < building.ring.length; j = i++) {
                nearest = Math.min(nearest, distanceToSegment(x, z, building.ring[i][0], building.ring[i][1], building.ring[j][0], building.ring[j][1]));
            }
        }
        return nearest;
    }

    function isBlocked(x, z, margin = ROUTE_CLEARANCE, y = null) {
        // Polygon distance is 1-Lipschitz: subtracting the distance to the
        // sampled grid point gives a conservative lower bound at this point.
        // This accelerates path/segment queries even at fractional positions.
        // Near buildings/bridges and every final altitude check use exact CPU geometry.
        if (spatial && y === null) {
            const gx = Math.round(x), gz = Math.round(z), index = spatialIndex(gx, gz);
            const offset = Math.hypot(x - gx, z - gz);
            const tolerance = Math.max(0.01, Math.abs(gx) * 0.00001, Math.abs(gz) * 0.00001);
            if (index >= 0 && spatial.radius >= margin + offset + tolerance &&
                spatial.distances[index] > margin + offset + tolerance) return false;
        }
        const profile = bridgeProfile(x, z);
        for (const building of nearbyBuildings(x, z, margin)) {
            if (x < building.minX - margin || x > building.maxX + margin ||
                z < building.minZ - margin || z > building.maxZ + margin) continue;
            if (profile && bridgeIds.has(building.featureId)) {
                // Permit planning on the deck in 2D, then verify the exported
                // 3D curve against the roadway and any overhead crossbeam.
                if (y !== null && (y < profile.deckY + margin || y > profile.ceilingY - margin)) return true;
                continue;
            }
            if (pointInPolygon(x, z, building.ring)) return true;
            if (margin > 0) {
                for (let i = 0, j = building.ring.length - 1; i < building.ring.length; j = i++) {
                    if (distanceToSegment(x, z, building.ring[i][0], building.ring[i][1], building.ring[j][0], building.ring[j][1]) < margin) return true;
                }
            }
        }
        return false;
    }

    function segmentIsClear(a, b, margin = ROUTE_CLEARANCE) {
        const distance = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const steps = Math.max(1, Math.ceil(distance / 0.5));
        for (let step = 0; step <= steps; step++) {
            const t = step / steps;
            if (isBlocked(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, margin)) return false;
        }
        return true;
    }

    function initializeBuildings(bounds) {
        corridorCache.clear();
        buildingBounds = bounds;
        if (!buildingBounds.length) throw new Error('No building outline data was found.');
        buildingCells = new Map();
        for (const building of buildingBounds) {
            const minCellX = Math.floor(building.minX / BUILDING_CELL_SIZE);
            const maxCellX = Math.floor(building.maxX / BUILDING_CELL_SIZE);
            const minCellZ = Math.floor(building.minZ / BUILDING_CELL_SIZE);
            const maxCellZ = Math.floor(building.maxZ / BUILDING_CELL_SIZE);
            for (let cellX = minCellX; cellX <= maxCellX; cellX++) {
                for (let cellZ = minCellZ; cellZ <= maxCellZ; cellZ++) {
                    const key = cellX + ',' + cellZ;
                    let cell = buildingCells.get(key);
                    if (!cell) buildingCells.set(key, cell = []);
                    cell.push(building);
                }
            }
        }

        worldBounds = {
            minX: Math.min(...buildingBounds.map(building => building.minX)),
            maxX: Math.max(...buildingBounds.map(building => building.maxX)),
            minZ: Math.min(...buildingBounds.map(building => building.minZ)),
            maxZ: Math.max(...buildingBounds.map(building => building.maxZ)),
        };
    }

    async function prepareBuildingData(bounds) {
        spatial = null;
        initializeBuildings(bounds);
        if (prepareSpatial) {
            try {
                spatial = await prepareSpatial({ buildings: buildingBounds, worldBounds, isDaibaMap }, onProgress);
                compute = { backend: spatial.backend, adapter: spatial.adapter, cells: spatial.width * spatial.height };
            } catch (error) {
                compute = { backend: 'cpu', reason: error.message || String(error) };
                onProgress('Switching to CPU processing: ' + compute.reason);
            }
        }
        safeAnchors = [];
        const anchorStep = isDaibaMap ? 8 : ANCHOR_STEP;
        const anchorRadius = isDaibaMap ? 120 : 42;
        const minX = Math.ceil((worldBounds.minX + 12) / anchorStep) * anchorStep;
        const maxX = Math.floor((worldBounds.maxX - 12) / anchorStep) * anchorStep;
        const minZ = Math.ceil((worldBounds.minZ + 12) / anchorStep) * anchorStep;
        const maxZ = Math.floor((worldBounds.maxZ - 12) / anchorStep) * anchorStep;
        for (let x = minX; x <= maxX; x += anchorStep) {
            if (((x - minX) / anchorStep) % 32 === 0) {
                onProgress('Preparing safe waypoints: ' + Math.round((x - minX) / Math.max(1, maxX - minX) * 100) + '%');
                await yieldControl();
            }
            for (let z = minZ; z <= maxZ; z += anchorStep) {
                if (isBlocked(x, z, ROUTE_CLEARANCE)) continue;
                if (!isCityCorridor(x, z)) continue;
                const nearestBuilding = pointToBuildingDistance(x, z, anchorRadius);
                if (nearestBuilding >= ROUTE_CLEARANCE && nearestBuilding <= anchorRadius) safeAnchors.push([x, z]);
            }
        }
        if (safeAnchors.length < 12) throw new Error('Could not create enough safe waypoints between buildings.');
    }

    class MinHeap {
        constructor() { this.items = []; }
        push(item) {
            const items = this.items;
            items.push(item);
            let index = items.length - 1;
            while (index > 0) {
                const parent = (index - 1) >> 1;
                if (items[parent].f <= item.f) break;
                items[index] = items[parent];
                index = parent;
            }
            items[index] = item;
        }
        pop() {
            const items = this.items;
            if (!items.length) return null;
            const first = items[0];
            const last = items.pop();
            if (items.length) {
                let index = 0;
                while (true) {
                    const left = index * 2 + 1;
                    const right = left + 1;
                    if (left >= items.length) break;
                    const child = right < items.length && items[right].f < items[left].f ? right : left;
                    if (items[child].f >= last.f) break;
                    items[index] = items[child];
                    index = child;
                }
                items[index] = last;
            }
            return first;
        }
        get size() { return this.items.length; }
    }

    function nodeKey(x, z) {
        return x + ',' + z;
    }

    function findClearPath(start, goal, visited = new Set(), avoided = new Set()) {
        const startX = Math.round(start[0] / GRID_SIZE);
        const startZ = Math.round(start[1] / GRID_SIZE);
        const goalX = Math.round(goal[0] / GRID_SIZE);
        const goalZ = Math.round(goal[1] / GRID_SIZE);
        const startKey = nodeKey(startX, startZ);
        const goalKey = nodeKey(goalX, goalZ);
        const open = new MinHeap();
        const cameFrom = new Map();
        const gScore = new Map([[startKey, 0]]);
        const closed = new Set();
        const heuristic = (x, z) => Math.hypot((x - goalX) * GRID_SIZE, (z - goalZ) * GRID_SIZE);
        open.push({ x: startX, z: startZ, g: 0, f: heuristic(startX, startZ) });

        // Each leg is at most 96 m. On the larger Daiba map, bound failed
        // searches to that leg's surroundings instead of exploring the city.
        const searchMargin = isDaibaMap ? 64 / GRID_SIZE : Infinity;
        const minX = Math.max(Math.floor((worldBounds.minX - 16) / GRID_SIZE), Math.min(startX, goalX) - searchMargin);
        const maxX = Math.min(Math.ceil((worldBounds.maxX + 16) / GRID_SIZE), Math.max(startX, goalX) + searchMargin);
        const minZ = Math.max(Math.floor((worldBounds.minZ - 16) / GRID_SIZE), Math.min(startZ, goalZ) - searchMargin);
        const maxZ = Math.min(Math.ceil((worldBounds.maxZ + 16) / GRID_SIZE), Math.max(startZ, goalZ) + searchMargin);
        const directions = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
        let iterations = 0;

        while (open.size && iterations++ < (isDaibaMap ? 16000 : 96000)) {
            const current = open.pop();
            const currentKey = nodeKey(current.x, current.z);
            if (closed.has(currentKey)) continue;
            if (currentKey === goalKey) {
                const path = [];
                let key = currentKey;
                while (key) {
                    const parts = key.split(',').map(Number);
                    path.push([parts[0] * GRID_SIZE, parts[1] * GRID_SIZE]);
                    if (!cameFrom.has(key)) break;
                    key = cameFrom.get(key);
                }
                path.reverse();
                path[0] = [start[0], start[1]];
                path[path.length - 1] = [goal[0], goal[1]];
                return path;
            }
            closed.add(currentKey);

            for (const [dx, dz] of directions) {
                const nx = current.x + dx;
                const nz = current.z + dz;
                if (nx < minX || nx > maxX || nz < minZ || nz > maxZ) continue;
                const nextKey = nodeKey(nx, nz);
                if (closed.has(nextKey) || visited.has(nextKey)) continue;
                const x = nx * GRID_SIZE;
                const z = nz * GRID_SIZE;
                if (isBlocked(x, z, ROUTE_CLEARANCE)) continue;
                if (!isCityCorridor(x, z)) continue;
                if (dx !== 0 && dz !== 0 &&
                    (isBlocked((current.x + dx) * GRID_SIZE, current.z * GRID_SIZE, ROUTE_CLEARANCE) ||
                     isBlocked(current.x * GRID_SIZE, (current.z + dz) * GRID_SIZE, ROUTE_CLEARANCE))) continue;
                if (!segmentIsClear([current.x * GRID_SIZE, current.z * GRID_SIZE], [x, z])) continue;

                // Favor building-side corridors; earlier legs are forbidden above.
                const clearance = pointToBuildingDistance(x, z);
                const openSpacePenalty = isDaibaMap ? 0 : Number.isFinite(clearance) ? Math.max(0, clearance - 16) / 12 : 4;
                const reusePenalty = avoided.has(nextKey) ? 30 : 0;
                const tentativeG = current.g + (dx !== 0 && dz !== 0 ? Math.SQRT2 : 1) * GRID_SIZE * (1 + openSpacePenalty + reusePenalty);
                if (tentativeG >= (gScore.get(nextKey) ?? Infinity)) continue;
                cameFrom.set(nextKey, currentKey);
                gScore.set(nextKey, tentativeG);
                open.push({ x: nx, z: nz, g: tentativeG, f: tentativeG + heuristic(nx, nz) });
            }
        }
        return null;
    }

    function simplifyPath(path, tolerance = 1.5) {
        if (path.length < 3) return path.slice();
        const result = [path[0]];
        let index = 0;
        while (index < path.length - 1) {
            let farthest = index + 1;
            for (let next = Math.min(path.length - 1, index + 120); next > index + 1; next--) {
                // Remove grid stair steps on straight roads, preserving real turns.
                const a = path[index], b = path[next];
                if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 80) continue;
                const incomingX = path[index + 1][0] - a[0], incomingZ = path[index + 1][1] - a[1];
                const outgoingX = b[0] - path[next - 1][0], outgoingZ = b[1] - path[next - 1][1];
                if (incomingX * outgoingX + incomingZ * outgoingZ <
                    0.5 * Math.hypot(incomingX, incomingZ) * Math.hypot(outgoingX, outgoingZ)) continue;
                let followsRoad = true;
                for (let i = index + 1; i < next; i++) {
                    if (distanceToSegment(...path[i], ...a, ...b) > tolerance) {
                        followsRoad = false;
                        break;
                    }
                }
                if (!followsRoad || !segmentIsClear(a, b, ROUTE_CLEARANCE)) continue;
                const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5));
                for (let step = 0; step <= steps; step++) {
                    const t = step / steps;
                    if (!isCityCorridor(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)) {
                        followsRoad = false;
                        break;
                    }
                }
                if (followsRoad) {
                    farthest = next;
                    break;
                }
            }
            result.push(path[farthest]);
            index = farthest;
        }
        return result;
    }

    function densifyPath(path, maxSpacing) {
        if (path.length < 2) return path.slice();
        const result = [];
        for (let i = 0; i < path.length - 1; i++) {
            const a = path[i], b = path[i + 1];
            const distance = Math.hypot(b[0] - a[0], b[1] - a[1]);
            const steps = Math.max(1, Math.ceil(distance / maxSpacing));
            for (let step = 0; step < steps; step++) {
                const t = step / steps;
                result.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
            }
        }
        result.push(path[path.length - 1]);
        return result;
    }

    function makeCurve(path) {
        const points = path.map(point => point.length === 3
            ? new THREE.Vector3(...point)
            : new THREE.Vector3(point[0], ROUTE_HEIGHT, point[1]));
        if (points.length < 2) return null;
        return new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.5);
    }

    function routeDistances(path) {
        const distances = [0];
        path.forEach(([x, z], index) => {
            if (index) distances.push(distances[index - 1] + Math.hypot(x - path[index - 1][0], z - path[index - 1][1]));
        });
        return distances;
    }

    function addRouteAltitude(path, { cycleLength, startDistance = 0, maxHeight = 15 } = {}) {
        const distances = routeDistances(path);
        const length = distances.at(-1);
        const cycles = Math.max(2, Math.min(4, Math.floor(length / 450)));
        cycleLength ??= length / cycles;
        const points = path.map(([x, z], index) => {
            const phase = (startDistance + distances[index]) / cycleLength * Math.PI * 2;
            return [rounded(x), (1 - Math.cos(phase)) / 2, rounded(z)];
        });
        // Normalize the spline's cubic extrema, including overshoot between
        // control points, so the exported flight stays within its height limits.
        const profile = makeCurve(points);
        let min = Infinity, max = -Infinity;
        for (let i = 0; i < points.length - 1; i++) {
            const a = points[Math.max(0, i - 1)][1];
            const b = points[i][1], c = points[i + 1][1];
            const d = points[Math.min(points.length - 1, i + 2)][1];
            const v0 = i === 0 ? c - b : (c - a) / 2;
            const v1 = i === points.length - 2 ? c - b : (d - b) / 2;
            const p = 2 * b - 2 * c + v0 + v1;
            const q = -3 * b + 3 * c - 2 * v0 - v1;
            const candidates = [0, 1];
            const discriminant = 4 * q * q - 12 * p * v0;
            if (Math.abs(p) < 1e-12) {
                if (Math.abs(q) > 1e-12) candidates.push(-v0 / (2 * q));
            } else if (discriminant >= 0) {
                candidates.push((-2 * q + Math.sqrt(discriminant)) / (6 * p), (-2 * q - Math.sqrt(discriminant)) / (6 * p));
            }
            for (const t of candidates) {
                if (t < 0 || t > 1) continue;
                const height = profile.getPoint((i + t) / (points.length - 1)).y;
                min = Math.min(min, height);
                max = Math.max(max, height);
            }
        }
        return points.map(([x, y, z]) => {
            const height = ROUTE_HEIGHT + (y - min) / (max - min) * (maxHeight - ROUTE_HEIGHT);
            const bridge = bridgeProfile(x, z);
            return [x, bridge ? bridge.deckY + Math.max(2, height) : height, z];
        });
    }

    function curveIsClear(curve, checkAltitude = true) {
        const samples = Math.max(600, Math.ceil(curve.getLength() * 4));
        for (let i = 0; i <= samples; i++) {
            const point = curve.getPointAt(i / samples);
            if (isBlocked(point.x, point.z, CURVE_CLEARANCE, checkAltitude ? point.y : null)) return false;
            if (!isCityCorridor(point.x, point.z)) return false;
        }
        return true;
    }

    function curvePassesRequiredBridge(curve) {
        if (!bridgePassage) return true;
        let gate = 0;
        const samples = Math.ceil(curve.getLength() * 2);
        for (let i = 0; i <= samples; i++) {
            const point = curve.getPointAt(i / samples);
            const target = bridgePassage.gates[gate];
            if (Math.hypot(point.x - target.x, point.z - target.z) <= bridgePassage.halfWidth &&
                point.y >= target.deckY + CURVE_CLEARANCE) {
                if (++gate === bridgePassage.gates.length) return true;
            }
        }
        return false;
    }

    function shuffled(items) {
        const result = items.slice();
        for (let i = result.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [result[i], result[j]] = [result[j], result[i]];
        }
        return result;
    }

    function curveDoesNotRetrace(curve) {
        // Check the actual exported curve, including shortcuts and rounded bends.
        const length = curve.getLength();
        const samples = Math.max(1, Math.ceil(length * 2));
        const cells = new Map();
        const separation = 1;
        for (let i = 0; i <= samples; i++) {
            const point = curve.getPointAt(i / samples);
            const cellX = Math.floor(point.x / separation);
            const cellZ = Math.floor(point.z / separation);
            const distance = i * length / samples;
            for (let dx = -1; dx <= 1; dx++) {
                for (let dz = -1; dz <= 1; dz++) {
                    for (const earlier of cells.get(nodeKey(cellX + dx, cellZ + dz)) || []) {
                        // Nearby samples on the same bend are not a repeated leg.
                        if (distance - earlier.distance <= 12) continue;
                        if (Math.hypot(point.x - earlier.x, point.z - earlier.z) < separation) return false;
                    }
                }
            }
            const key = nodeKey(cellX, cellZ);
            if (!cells.has(key)) cells.set(key, []);
            cells.get(key).push({ x: point.x, z: point.z, distance });
        }
        return true;
    }

    async function chooseRouteAnchors() {
        const prefix = bridgePassage ? densifyPath(bridgePassage.samples.map(({ x, z }) => [x, z]), 1) : [];
        const start = prefix.at(-1) ?? safeAnchors[Math.floor(Math.random() * safeAnchors.length)];
        const anchors = prefix.length ? [prefix[0], start] : [start];
        const routePath = prefix.length ? prefix : [start];
        const used = new Set(routePath.map(point => point.join(',')));
        const visited = new Set(routePath.map(([x, z]) => nodeKey(Math.round(x / GRID_SIZE), Math.round(z / GRID_SIZE))));
        // Double the number of legs (formerly 13–19) at the same leg spacing.
        const desiredCount = 1 + 2 * (13 + Math.floor(Math.random() * 7));

        while (anchors.length < desiredCount) {
            await yieldControl();
            const previous = anchors[anchors.length - 1];
            let candidates = safeAnchors.filter(anchor => {
                const distance = Math.hypot(anchor[0] - previous[0], anchor[1] - previous[1]);
                return !used.has(anchor.join(',')) && distance >= 36 && distance <= 96 &&
                    !visited.has(nodeKey(Math.round(anchor[0] / GRID_SIZE), Math.round(anchor[1] / GRID_SIZE)));
            });
            if (!candidates.length) break;
            candidates = shuffled(candidates);
            const before = anchors.at(-2);
            if (before) {
                const incoming = new THREE.Vector2(previous[0] - before[0], previous[1] - before[1]).normalize();
                const score = candidate => {
                    const outgoing = new THREE.Vector2(candidate[0] - previous[0], candidate[1] - previous[1]).normalize();
                    // Prefer substantial turns, but avoid immediate U-turns.
                    return Math.abs(incoming.dot(outgoing) - 0.15) + pointToBuildingDistance(...candidate) / 80;
                };
                candidates.sort((a, b) => score(a) - score(b));
            }
            let found = null;
            let foundPath = null;
            // Keep new legs away from older legs, including diagonal crossings.
            // Leave the last 12 m available so the route can turn at its endpoint.
            const unavailable = new Set(visited);
            let distanceFromEnd = 0;
            for (let i = routePath.length - 2; i >= 0; i--) {
                distanceFromEnd += Math.hypot(routePath[i + 1][0] - routePath[i][0], routePath[i + 1][1] - routePath[i][1]);
                if (distanceFromEnd <= 12) continue;
                const cellX = Math.round(routePath[i][0] / GRID_SIZE);
                const cellZ = Math.round(routePath[i][1] / GRID_SIZE);
                for (let dx = -2; dx <= 2; dx++) {
                    for (let dz = -2; dz <= 2; dz++) {
                        if (Math.hypot(dx, dz) * GRID_SIZE <= 2) unavailable.add(nodeKey(cellX + dx, cellZ + dz));
                    }
                }
            }
            candidates = candidates.filter(candidate =>
                !unavailable.has(nodeKey(Math.round(candidate[0] / GRID_SIZE), Math.round(candidate[1] / GRID_SIZE))));
            for (const candidate of candidates.slice(0, 10)) {
                const leg = findClearPath(previous, candidate, unavailable);
                if (leg) {
                    found = candidate;
                    foundPath = leg;
                    break;
                }
            }
            if (!found) break;
            anchors.push(found);
            used.add(found.join(','));
            routePath.push(...foundPath.slice(1));
            for (const [x, z] of foundPath) visited.add(nodeKey(Math.round(x / GRID_SIZE), Math.round(z / GRID_SIZE)));
        }
        // The same 900 m length and curve checks below still apply to Daiba.
        return anchors.length >= (isDaibaMap ? 12 : 19) ? routePath : null;
    }

    async function createRoute(routeNumber, stopCount) {
        for (let attempt = 0; attempt < 12; attempt++) {
            const rawPath = await chooseRouteAnchors();
            if (!rawPath || rawPath.length < 2) continue;

            const smoothed = densifyPath(simplifyPath(rawPath), 3);
            let path2D = smoothed;
            let curve = makeCurve(path2D);
            if (!curveIsClear(curve, false) || !curveDoesNotRetrace(curve)) {
                // Use tighter straightening near narrow bends; do not export
                // the original staircase as a fallback.
                path2D = densifyPath(simplifyPath(rawPath, 0.75), 1);
                curve = makeCurve(path2D);
                if (!curveIsClear(curve, false) || !curveDoesNotRetrace(curve)) continue;
            }

            const horizontalLength = routeDistances(path2D).at(-1);
            const altitudeProfile = {
                maxHeight: isDaibaMap ? 15 : Number(routeNumber) % 2 === 0 ? 30 : 20,
                cycleLength: horizontalLength / Math.max(2, Math.min(4, Math.floor(horizontalLength / 450))),
            };
            const pathPoints = addRouteAltitude(path2D, altitudeProfile);
            curve = makeCurve(pathPoints);
            if (!curveIsClear(curve) || !curveDoesNotRetrace(curve)) continue;
            if (!curvePassesRequiredBridge(curve)) continue;
            const totalLength = rounded(curve.getLength());
            if (totalLength < 900) continue;
            const engagementStops = [];
            const numberOfStops = Math.min(12, Math.max(0, Number(stopCount)));
            for (let i = 1; i <= numberOfStops; i++) {
                const t = rounded(0.08 + i * 0.84 / (numberOfStops + 1));
                const point = curve.getPointAt(t);
                const tangent = curve.getTangentAt(t);
                const headingDegrees = Math.round((THREE.MathUtils.radToDeg(Math.atan2(tangent.x, tangent.z)) + 360) % 360);
                engagementStops.push({
                    id: 'engagement-' + i,
                    t,
                    position: [rounded(point.x), rounded(point.y), rounded(point.z)],
                    headingDegrees,
                    encounterType: 'wave',
                });
            }

            const bossRoute = await createBossRoute(curve, pathPoints, {
                ...altitudeProfile, startDistance: horizontalLength,
            });
            if (!bossRoute) continue;
            return {
                id: 'auto_route_' + Date.now() + '_' + routeNumber,
                name: 'Auto Route ' + routeNumber,
                playerHeight: pathPoints[0][1],
                lowFlight: true,
                altitudeMotion: { minHeight: 2, maxHeight: altitudeProfile.maxHeight, hoverPeriod: 12,
                    ...(bridgePassage ? {
                        surfacePath: bridgePassage.samples.map(({ x, z, deckY }) => [x, deckY, z]),
                        surfaceWidth: bridgePassage.halfWidth,
                    } : {}),
                },
                pathPoints,
                bossRoute,
                waypoints: pathPoints.map((position, index) => ({
                    sequence: index + 1,
                    name: 'Waypoint ' + (index + 1),
                    position,
                })),
                totalLength,
                engagementStops,
                // With zero stops, keep travelling without default encounters.
                useDefaultEngagements: false,
            };
        }
        return null;
    }

    function routeCells(curve, radius = 3, leaveTail = 12) {
        const cells = new Set();
        const length = curve.getLength();
        const samples = Math.ceil(length * 2);
        for (let i = 0; i <= samples; i++) {
            if (length * (1 - i / samples) < leaveTail) continue;
            const point = curve.getPointAt(i / samples);
            const x = Math.round(point.x / GRID_SIZE), z = Math.round(point.z / GRID_SIZE);
            for (let dx = -radius; dx <= radius; dx++) {
                for (let dz = -radius; dz <= radius; dz++) {
                    if (Math.hypot(dx, dz) <= radius) cells.add(nodeKey(x + dx, z + dz));
                }
            }
        }
        return cells;
    }

    function overlapRatio(curve, avoided) {
        const length = curve.getLength();
        const samples = Math.ceil(length * 2);
        let reused = 0, measured = 0;
        // The first 12 metres are the shared handoff area, not a repeated road.
        for (let i = 0; i <= samples; i++) {
            if (i * length / samples < 12) continue;
            const point = curve.getPointAt(i / samples);
            measured++;
            if (avoided.has(nodeKey(Math.round(point.x / GRID_SIZE), Math.round(point.z / GRID_SIZE)))) reused++;
        }
        return reused / Math.max(1, measured);
    }

    async function chooseBossPath(start, incoming, avoided, strict) {
        const path = [start];
        const used = new Set([start.join(',')]);
        const desiredCount = 14 + Math.floor(Math.random() * 7);
        for (let legIndex = 1; legIndex < desiredCount; legIndex++) {
            await yieldControl();
            const previous = path.at(-1);
            const unavailable = new Set();
            let distanceFromEnd = 0;
            for (let i = path.length - 2; i >= 0; i--) {
                distanceFromEnd += Math.hypot(path[i + 1][0] - path[i][0], path[i + 1][1] - path[i][1]);
                if (distanceFromEnd <= 12) continue;
                const x = Math.round(path[i][0] / GRID_SIZE), z = Math.round(path[i][1] / GRID_SIZE);
                for (let dx = -2; dx <= 2; dx++) {
                    for (let dz = -2; dz <= 2; dz++) {
                        if (Math.hypot(dx, dz) <= 2) unavailable.add(nodeKey(x + dx, z + dz));
                    }
                }
            }
            if (strict) for (const key of avoided) unavailable.add(key);
            let candidates = shuffled(safeAnchors.filter(anchor => {
                const distance = Math.hypot(anchor[0] - previous[0], anchor[1] - previous[1]);
                return distance >= 36 && distance <= 96 && !used.has(anchor.join(',')) &&
                    !unavailable.has(nodeKey(Math.round(anchor[0] / GRID_SIZE), Math.round(anchor[1] / GRID_SIZE)));
            }));
            const before = path.length > 1 ? path.at(-2) : [start[0] - incoming.x, start[1] - incoming.z];
            const heading = new THREE.Vector2(previous[0] - before[0], previous[1] - before[1]).normalize();
            const score = anchor => {
                const direction = new THREE.Vector2(anchor[0] - previous[0], anchor[1] - previous[1]).normalize();
                const reused = avoided.has(nodeKey(Math.round(anchor[0] / GRID_SIZE), Math.round(anchor[1] / GRID_SIZE)));
                return (reused ? 10 : 0) + (1 - heading.dot(direction)) + pointToBuildingDistance(...anchor) / 80;
            };
            candidates.sort((a, b) => score(a) - score(b));
            let found = false;
            for (const candidate of candidates.slice(0, 12)) {
                const leg = findClearPath(previous, candidate, unavailable, strict ? new Set() : avoided);
                if (!leg) continue;
                path.push(...leg.slice(1));
                used.add(candidate.join(','));
                found = true;
                break;
            }
            if (!found) break;
        }
        return path;
    }

    async function createBossRoute(outboundCurve, outboundPoints, altitudeProfile) {
        const endpoint = outboundPoints.at(-1);
        const start = [endpoint[0], endpoint[2]];
        const incoming = outboundCurve.getTangentAt(1);
        const avoided = routeCells(outboundCurve);
        let best = null;
        // First forbid old roads. Only if those attempts fail, use a strong
        // distance penalty so unavoidable junctions do not block generation.
        for (let attempt = 0; attempt < 6; attempt++) {
            const strict = attempt < 3;
            const rawPath = await chooseBossPath(start, incoming, avoided, strict);
            if (rawPath.length < 2) continue;
            for (const [tolerance, spacing] of [[1.5, 3], [0.75, 1]]) {
                // Continue the outbound flight's rise/fall cycle on the boss
                // rail instead of restarting a cycle based on its own length.
                const points = addRouteAltitude(densifyPath(simplifyPath(rawPath, tolerance), spacing), altitudeProfile);
                points[0] = endpoint.slice(); // Exact 3D handoff, including height.
                const curve = makeCurve(points);
                const length = curve.getLength();
                if (length < 450 || !curveIsClear(curve) || !curveDoesNotRetrace(curve)) continue;
                const ratio = overlapRatio(curve, avoided);
                if (strict && ratio > 0.01) continue;
                const candidate = {
                    pathPoints: points,
                    totalLength: rounded(length),
                    overlapRatio: ratio,
                    avoidanceMode: strict ? 'excluded' : 'penalized',
                };
                if (!best || ratio < best.overlapRatio) best = candidate;
                if (ratio <= 0.01) return best;
                break;
            }
        }
        return best;
    }

    if (snapshot) {
        initializeBuildings(snapshot.buildingBounds);
        safeAnchors = snapshot.safeAnchors;
        for (const [x, z] of safeAnchors) corridorCache.set(x + ',' + z, true);
    }

    return {
        prepareBuildingData, createRoute, makeCurve, curveIsClear, curveDoesNotRetrace, curvePassesRequiredBridge,
        stats: () => ({ structures: buildingBounds.length, anchors: safeAnchors.length, worldBounds, compute }),
        snapshot: () => ({
            isDaibaMap,
            requiredBridge: bridgePassage,
            buildingBounds: buildingBounds.map(({ featureId, minX, maxX, minZ, maxZ, ring }) => ({ featureId, minX, maxX, minZ, maxZ, ring })),
            safeAnchors,
            spatial,
            compute,
        }),
    };
}
