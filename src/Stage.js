import * as THREE from 'three';
import { loadGlbMap, disposeGlbMap } from './glbMapLoader.js';
import { extractGlbBuildingFootprints, alignGlbBuildingBases, SHIBUYA_GLB_Y_OFFSET } from './glbBuildingData.js';
import { Ground } from './Ground.js';
import { CONFIG } from './config.js';
import { JsonPanelCity } from './JsonPanelCity.js';
import { beginPhase, startupMetrics } from './StartupMetrics.js';
import { getStreetObjectSpec } from './streetObjectSpec.js';

const DESTROYED_PROP_LIFETIME_MS = 1000;

/**
 * Point in polygon test using ray casting algorithm.
 * @param {number} x
 * @param {number} z
 * @param {Array<Array<number>>} ring - Array of [x, z] coordinates
 * @returns {boolean}
 */
function pointInPolygon(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1];
    const xj = ring[j][0], zj = ring[j][1];
    const intersect = ((zi > z) !== (zj > z)) &&
      (x < (xj - xi) * (z - zi) / (zj - zi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function distanceToPolygon(x, z, ring) {
  if (pointInPolygon(x, z, ring)) return 0;
  let minDistanceSq = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const lengthSq = dx * dx + dz * dz;
    const t = lengthSq
      ? THREE.MathUtils.clamp(((x - a[0]) * dx + (z - a[1]) * dz) / lengthSq, 0, 1)
      : 0;
    const offsetX = x - (a[0] + dx * t);
    const offsetZ = z - (a[1] + dz * t);
    minDistanceSq = Math.min(minDistanceSq, offsetX * offsetX + offsetZ * offsetZ);
  }
  return minDistanceSq;
}


export function disposeObject3D(scene, object, disposedGeometries, disposedMaterials) {
  if (!object) return;
  scene.remove(object);
  object.traverse(part => {
    if (!part.isMesh && !part.isLine) return;
    if (part.geometry && !disposedGeometries.has(part.geometry)) {
      disposedGeometries.add(part.geometry);
      part.geometry.dispose();
    }
    const materials = Array.isArray(part.material) ? part.material : [part.material];
    materials.forEach(material => {
      if (material && !disposedMaterials.has(material)) {
        disposedMaterials.add(material);
        material.dispose();
      }
    });
  });
}

export class Stage {
  constructor(scene, difficulty = 'hard', stageConfig, mode = 'easy') {
    this.scene = scene;
    this.config = stageConfig;
    this.difficulty = ['tutorial', 'easy', 'hell'].includes(difficulty) ? difficulty : 'hard';
    this.mode = mode;
    this.buildings = [];
    this.destructibles = [];
    this.destroyedCounts = { car: 0, tree: 0, streetlight: 0, trafficLight: 0 };
    this._destroyedPropTimers = new Set();
    this._spawnSightRay = new THREE.Raycaster();
    // Limit visibility raycasts to the buildings near each candidate line.
    this._buildingCellSize = 48;
    this._buildingCells = new Map();

    const cityPath = this.config.pathPoints.map(point => new THREE.Vector3(...point));
    this.curve = new THREE.CatmullRomCurve3(cityPath, false, 'catmullrom', 0.5);

    this._buildStage();
  }

  _createStreetProp(x, z, type) {
    if (!['car', 'streetlight', 'trafficLight'].includes(type)) return;
    const group = new THREE.Group();
    const mats = {
      car: new THREE.MeshPhongMaterial({
        color: [0xf05042, 0x48a5d8, 0xf0ca72][Math.floor(Math.random() * 3)],
        emissive: 0x281008,
      }),
      trim: new THREE.MeshPhongMaterial({ color: 0x555c68 }),
      glass: new THREE.MeshPhongMaterial({ color: 0x8bb5c2, transparent: true, opacity: 0.7 }),
      metal: new THREE.MeshPhongMaterial({ color: 0x9daabd }),
    };
    const add = (geo, mat, px, py, pz) => { const m = new THREE.Mesh(geo, mat); m.position.set(px, py, pz); group.add(m); return m; };
    if (type === 'car') {
      add(new THREE.BoxGeometry(4.4, 1, 2.1), mats.car, 0, 0.75, 0);
      add(new THREE.BoxGeometry(2.3, 0.8, 1.8), mats.glass, 0, 1.55, -0.05);
      for (const wx of [-1.5, 1.5]) for (const wz of [-1.12, 1.12]) add(new THREE.CylinderGeometry(0.38, 0.38, 0.18, 8), mats.trim, wx, 0.42, wz).rotation.z = Math.PI / 2;
    } else if (type === 'streetlight' || type === 'trafficLight') {
      const height = type === 'streetlight' ? 6 : 4.5;
      add(new THREE.CylinderGeometry(0.14, 0.2, height, 8), mats.metal, 0, height / 2, 0);
      add(new THREE.BoxGeometry(0.5, 0.25, 0.5), mats.trim, 0, 0.125, 0);
      if (type === 'streetlight') {
        add(new THREE.BoxGeometry(1.6, 0.16, 0.18), mats.metal, 0.7, height - 0.15, 0);
        add(new THREE.BoxGeometry(0.9, 0.22, 0.5), mats.trim, 1.3, height - 0.3, 0);
        const light = new THREE.MeshPhongMaterial({ color: 0xffedb0, emissive: 0xffd477 });
        add(new THREE.BoxGeometry(0.75, 0.06, 0.4), light, 1.3, height - 0.44, 0);
      } else {
        add(new THREE.BoxGeometry(1.8, 0.16, 0.18), mats.metal, 0.8, height - 0.15, 0);
        add(new THREE.BoxGeometry(1.65, 0.65, 0.45), mats.trim, 1.3, height - 0.55, 0);
        for (const [index, color] of [0x40db85, 0xffce48, 0xf04444].entries()) {
          const light = new THREE.MeshPhongMaterial({ color, emissive: color, emissiveIntensity: index === 0 ? 0.9 : 0.15 });
          add(new THREE.CylinderGeometry(0.18, 0.18, 0.08, 12), light,
            0.8 + index * 0.5, height - 0.55, 0.26).rotation.x = Math.PI / 2;
        }
      }
    }
    group.scale.setScalar(1.45 * 0.7);
    group.position.set(x, this.config.groundLevel, z);
    this.scene.add(group);
    this.destructibles.push({ group, type, hp: 1 });
  }

  damageAt(raycaster, damage = 1) {
    let target = null, hitPoint = null, nearest = Infinity;
    for (const prop of this.destructibles) {
      if (prop.hp <= 0) continue;
      const hits = raycaster.intersectObject(prop.group, true);
      if (hits.length && hits[0].distance < nearest) { target = prop; hitPoint = hits[0].point; nearest = hits[0].distance; }
    }
    if (!target) return null;
    const result = this.damageAtPoint(target, damage);
    return { hit: true, ...result, point: result.destroyed ? result.point : hitPoint };
  }

  damageInRadius(position, radius, damage = 1) {
    const destroyed = [];
    for (const target of this.destructibles) {
      if (target.hp <= 0) continue;
      const center = target.group.position.clone();
      target.group.updateMatrixWorld(true);
      target.group.traverse(part => {
        if (part.isMesh) part.getWorldPosition(center);
      });
      if (position.distanceTo(center) > radius) continue;
      const result = this.damageAtPoint(target, damage);
      if (result) destroyed.push({ ...result, type: target.type });
    }
    return destroyed;
  }

  damageAtPoint(target, damage = 1) {
    if (target.hp <= 0) return null;
    const center = target.group.position.clone();
    target.hp -= damage;
    if (target.hp > 0) return { destroyed: false, point: center };
    this.scene.remove(target.group);
    target.hp = 0;
    this.destroyedCounts[target.type] = (this.destroyedCounts[target.type] || 0) + 1;
    // Keep the destroyed model visible briefly so the hit has a readable
    // aftermath, then remove it from the stage. The logical record remains in
    // destructibles so rewards, statistics, and duplicate-hit protection stay
    // unchanged.
    const timer = setTimeout(() => {
      this._destroyedPropTimers.delete(timer);
      target.group.removeFromParent();
    }, DESTROYED_PROP_LIFETIME_MS);
    this._destroyedPropTimers.add(timer);
    return { destroyed: true, point: center };
  }

  getDestroyedStats() {
    return { ...this.destroyedCounts };
  }

  hasClearSpawnLine(origin, target) {
    const direction = new THREE.Vector3().subVectors(target, origin);
    const distance = direction.length();
    if (distance <= 1) return true;
    this._spawnSightRay.set(origin, direction.normalize());
    this._spawnSightRay.near = 0.5;
    this._spawnSightRay.far = distance - 0.75;
    // Only indestructible stage geometry blocks spawn visibility.
    const cellSize = this._buildingCellSize;
    const margin = 16; // Buildings are at most 20 units wide or deep.
    const minX = Math.floor((Math.min(origin.x, target.x) - margin) / cellSize);
    const maxX = Math.floor((Math.max(origin.x, target.x) + margin) / cellSize);
    const minZ = Math.floor((Math.min(origin.z, target.z) - margin) / cellSize);
    const maxZ = Math.floor((Math.max(origin.z, target.z) + margin) / cellSize);
    const nearbyBuildings = [];
    for (let x = minX; x <= maxX; x++) {
      for (let z = minZ; z <= maxZ; z++) {
        const cell = this._buildingCells.get(`${x},${z}`);
        if (cell) nearbyBuildings.push(...cell);
      }
    }
    return this._spawnSightRay.intersectObjects(nearbyBuildings, false).length === 0;
  }

  _createTree(x, z) {
    const tree = new THREE.Group();
    const height = 4 + Math.random() * 6;
    // Trunk
    const trunkGeo = new THREE.CylinderGeometry(0.5, 0.8, height);
    const trunkMat = new THREE.MeshPhongMaterial({ color: 0x4a2f1d });
    const trunk = new THREE.Mesh(trunkGeo, trunkMat);
    trunk.position.set(0, height / 2, 0);
    tree.add(trunk);

    // Leaves
    const leavesGeo = new THREE.DodecahedronGeometry(3 + Math.random() * 2);
    const leavesMat = new THREE.MeshPhongMaterial({ color: 0x226622 });
    const leaves = new THREE.Mesh(leavesGeo, leavesMat);
    leaves.position.set(0, height + 1, 0);
    leaves.material.emissive.setHex(0x082808);
    tree.add(leaves);
    tree.scale.setScalar(1.3 * 0.7);
    tree.position.set(x, this.config.groundLevel, z);
    this.scene.add(tree);
    this.destructibles.push({ group: tree, type: 'tree', hp: 1 });
  }

  isInsideBuilding(x, z, margin = 1.0) {
    if (!this._buildingBounds) return false;
    const marginSq = margin * margin;
    for (const b of this._buildingBounds) {
      if (x < b.minX - margin || x > b.maxX + margin ||
          z < b.minZ - margin || z > b.maxZ + margin) {
        continue;
      }
      if (distanceToPolygon(x, z, b.ring) <= marginSq) {
        return true;
      }
    }
    return false;
  }

  getNearbyBuildingRoofHeightAt(x, z, radius = 12) {
    if (!this._buildingBounds) return null;
    let roofHeight = null;
    const radiusSq = radius * radius;
    for (const building of this._buildingBounds) {
      if (x < building.minX - radius || x > building.maxX + radius ||
          z < building.minZ - radius || z > building.maxZ + radius ||
          distanceToPolygon(x, z, building.ring) > radiusSq) {
        continue;
      }
      roofHeight = Math.max(roofHeight ?? -Infinity, building.roofY ?? (this.config.groundLevel || 0) + building.height);
    }
    return roofHeight;
  }

  _buildStage() {
    this._streetGround = null;
    this._glbModel = null;
    this._buildingBounds = [];
    this._glbCollisionMeshes = [];
    this._glbLoadError = null;
    this.ready = new Promise((resolve, reject) => {
      this._resolveReady = resolve;
      this._rejectReady = reject;
    });
    if (this.config.mapType === 'json') this._buildJsonStage();
    else this._buildGlbStage();
  }

  _buildGlbCollisionIndex() {
    this._buildingCells.clear();
    const groundLevel = this.config.groundLevel || 0;
    for (const building of this._buildingBounds) {
      const ring = building.footprint[0];
      const shape = new THREE.Shape();
      shape.moveTo(ring[0][0], -ring[0][1]);
      for (let i = 1; i < ring.length; i++) shape.lineTo(ring[i][0], -ring[i][1]);
      shape.closePath();
      const height = Math.max(1, building.roofY - Math.max(groundLevel, building.minY));
      const geometry = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
      geometry.rotateX(-Math.PI / 2);
      const collider = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0,
        colorWrite: false,
        depthWrite: false,
      }));
      collider.position.set(0, Math.max(groundLevel, building.minY), 0);
      collider.userData.buildingId = building.id;
      collider.updateMatrixWorld(true);
      this._glbCollisionMeshes.push(collider);

      const minCellX = Math.floor(building.minX / this._buildingCellSize);
      const maxCellX = Math.floor(building.maxX / this._buildingCellSize);
      const minCellZ = Math.floor(building.minZ / this._buildingCellSize);
      const maxCellZ = Math.floor(building.maxZ / this._buildingCellSize);
      for (let cellX = minCellX; cellX <= maxCellX; cellX++) {
        for (let cellZ = minCellZ; cellZ <= maxCellZ; cellZ++) {
          const key = `${cellX},${cellZ}`;
          let cell = this._buildingCells.get(key);
          if (!cell) this._buildingCells.set(key, cell = []);
          cell.push(collider);
        }
      }
    }
  }

  raycastBuilding(raycaster, far = CONFIG.weapon.maxRange) {
    raycaster.far = far;
    const hits = raycaster.intersectObjects(this.buildings, false);
    return hits[0] || null;
  }

  _buildGlbStage() {
    const glbUrls = this.config.glbUrls || [this.config.glbUrl || './shibuya.glb'];
    const glbUrl = glbUrls.join(' + ');

    loadGlbMap(glbUrls, this.config.glbYOffset ?? SHIBUYA_GLB_Y_OFFSET).then(
      (model) => {
        if (!this.scene) {
          disposeGlbMap(model);
          this._resolveReady?.(false);
          return;
        }
        try {
          this._glbModel = model;
          if (this.config.alignBuildingBases !== false) alignGlbBuildingBases(this._glbModel, this.config.groundLevel || 0);

          this._glbModel.traverse((child) => {
            if (child.isMesh) {
              child.castShadow = true;
              child.receiveShadow = true;
              child.userData = {
                ...(child.userData || {}),
                isGlbBuilding: true,
              };
              this.buildings.push(child);
            }
          });

          this.scene.add(this._glbModel);
          this._buildingBounds = extractGlbBuildingFootprints(this._glbModel).map(building => ({
            ...building,
            ring: building.footprint[0],
            // Older configurations may omit building HP; use the matching tank HP.
            hp: (CONFIG.building?.hp ?? CONFIG.enemy.tank.hp) * (this.difficulty === 'hell' ? 2 : 1),
          }));
          this._buildGlbCollisionIndex();

          this._buildStreetGround();

          this._populateStreetProps();
          console.log(`[Stage] Successfully loaded ${this._buildingBounds.length} GLB building features from ${glbUrl}`);
          this._resolveReady?.(true);
        } catch (error) {
          this._glbLoadError = error;
          this._rejectReady?.(error);
        }
      },
      (error) => {
        this._glbLoadError = error;
        console.error(`[Stage] Failed to load the required GLB map from ${glbUrl}:`, error);
        this._rejectReady?.(error);
      }
    );
  }

  async _buildJsonStage() {
    try {
      const load = { id: startupMetrics.loads.length, url: this.config.jsonUrl || './shibuya_panels.json', startMs: performance.now() };
      startupMetrics.loads.push(load);
      const headersDone = beginPhase('jsonFetchHeaders', { loadId: load.id });
      const response = await fetch(this.config.jsonUrl || './shibuya_panels.json', { cache: 'no-store' });
      headersDone();
      if (!response.ok) throw new Error(`Panel JSON HTTP ${response.status}`);
      const bodyDone = beginPhase('jsonReadBody', { loadId: load.id });
      let text = await response.text();
      bodyDone();
      load.characters = text.length;
      const parseDone = beginPhase('jsonParse', { loadId: load.id });
      const data = JSON.parse(text);
      parseDone();
      text = null;
      if (!this.scene) { this._resolveReady?.(false); return; }
      const hp = (CONFIG.building?.hp ?? CONFIG.enemy.tank.hp) * (this.difficulty === 'hell' ? 2 : 1);
      const city = await JsonPanelCity.create(data, this.config.groundLevel || 0, hp, load.id);
      if (!this.scene) {
        city.group.traverse(object => {
          object.geometry?.dispose();
          for (const material of (Array.isArray(object.material) ? object.material : [object.material])) {
            material?.map?.dispose();
            material?.dispose();
          }
        });
        this._resolveReady?.(false);
        return;
      }
      this._jsonCity = city;
      city.profileLoadId = load.id;
      const stageDone = beginPhase('stagePostBuild', { loadId: load.id });
      this._glbModel = this._jsonCity.group;
      this.buildings.push(this._jsonCity.mesh);
      this.scene.add(this._glbModel);
      this._buildingBounds = extractGlbBuildingFootprints(this._glbModel).map(building => ({ ...building, ring: building.footprint[0], hp }));
      this._buildGlbCollisionIndex();
      this._buildStreetGround();
      this._populateStreetProps();
      stageDone();
      load.readyMs = performance.now();
      console.log(`[Stage] Loaded JSON city: ${this._buildingBounds.length} buildings, ${this._jsonCity.remainingPanels} panels`);
      this._resolveReady?.(true);
    } catch (error) {
      startupMetrics.errors.push({ ms: performance.now(), message: error.message });
      this._glbLoadError = error;
      this._rejectReady?.(error);
    }
  }

  _buildStreetGround() {
    const bossPoints = this.config.bossRoute?.pathPoints;
    this._streetGround = new Ground({
      curve: this.curve,
      additionalCurves: bossPoints
        ? [new THREE.CatmullRomCurve3(bossPoints.map(point => new THREE.Vector3(...point)), false, 'catmullrom', 0.5)]
        : [],
      buildings: this._buildingBounds,
      groundLevel: this.config.groundLevel || 0,
      isInsideBuilding: (x, z, margin) => this.isInsideBuilding(x, z, margin),
      options: this.config.groundOptions || {},
    });
    this.scene.add(this._streetGround.group);
  }

  _populateStreetProps() {
    if (this.mode === 'no-object-easy') {
      this.destructiblePlacementStats = {
        totalSpawned: 0,
        outbound: 0,
        boss: 0,
        cars: 0,
        trees: 0,
        streetlights: 0,
        trafficLights: 0,
      };
      return;
    }
    this._populateStreetPropsAlongCurve(this.curve, this.config.routeStreetObjects || [], 'outbound');
    const bossPoints = this.config.bossRoute?.pathPoints;
    if (bossPoints?.length >= 2) {
      const bossCurve = new THREE.CatmullRomCurve3(
        bossPoints.map(point => new THREE.Vector3(...point)), false, 'catmullrom', 0.5
      );
      this._populateStreetPropsAlongCurve(bossCurve,
        this.config.bossStreetObjects || [], 'boss', 2);
    }
    this.destructiblePlacementStats = {
      ...this.destructiblePlacementStats,
      totalSpawned: this.destructibles.length,
      outbound: this.destructibles.filter(d => d.streetRoute === 'outbound').length,
      boss: this.destructibles.filter(d => d.streetRoute === 'boss').length,
      cars: this.destructibles.filter(d => d.type === 'car').length,
      trees: this.destructibles.filter(d => d.type === 'tree').length,
      streetlights: this.destructibles.filter(d => d.type === 'streetlight').length,
      trafficLights: this.destructibles.filter(d => d.type === 'trafficLight').length,
    };
  }

  _populateStreetPropsAlongCurve(curve, requestedPlacements, streetRoute, spacing = 4) {
    const placements = requestedPlacements.filter(placement =>
      ['car', 'tree', 'streetlight', 'trafficLight'].includes(placement.type)
    );
    if (placements.length === 0) return;

    // Generate candidates along the actual spline route curve
    const candidates = [];
    const stepCount = Math.max(160, placements.length);
    for (let step = 1; step < stepCount; step++) {
      const progress = step / stepCount;
      const point = curve.getPointAt(progress);
      const tangent = curve.getTangentAt(progress);
      const normal = new THREE.Vector3(-tangent.z, 0, tangent.x).normalize();

      // Sample roadside offsets (sidewalks / street sides)
      const sideOffsets = streetRoute === 'boss'
        ? [-15, -13, -11, -9, -7.5, -5.5, -4, 4, 5.5, 7.5, 9, 11, 13, 15]
        : [-15, -11, -8, -5.5, 5.5, 8, 11, 15];
      for (const offset of sideOffsets) {
        const candidate = point.clone().addScaledVector(normal, offset);
        candidate.y = this.config.groundLevel || 0;

        // Verify candidate is outside all building footprints with 1.8m margin
        if (this.isInsideBuilding(candidate.x, candidate.z, 1.8)) continue;

        // Verify not too close to the flight center line
        const distToPath = Math.hypot(candidate.x - point.x, candidate.z - point.z);
        if (distToPath < 4.0) continue;

        // Verify candidate is not too close to previously chosen candidates
        const tooClose = candidates.some(c =>
          Math.hypot(candidate.x - c.x, candidate.z - c.z) < spacing
        );
        if (tooClose) continue;
        // Separate rails can share streets near their junction. Keep the added
        // boss scenery clear of objects already placed on the outbound route.
        if (this.destructibles.some(prop => prop.hp > 0 &&
          Math.hypot(candidate.x - prop.group.position.x, candidate.z - prop.group.position.z) < spacing)) continue;

        candidate.userData = { offset, heading: Math.atan2(normal.x, normal.z) };
        candidates.push(candidate);
      }
    }

    // Deterministic shuffle
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = (i * 2654435761 >>> 0) % (i + 1);
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }

    // Spawn props
    const spawnCount = Math.min(placements.length, candidates.length);
    for (let i = 0; i < spawnCount; i++) {
      const placement = placements[i % placements.length];
      const type = placement.type;
      const spec = getStreetObjectSpec(placement);
      if (spec?.preferredRoadOffset != null) {
        const roadsideIndex = candidates.findIndex((candidate, index) => index >= i &&
          Math.abs(candidate.userData.offset) === spec.preferredRoadOffset);
        if (roadsideIndex >= 0) [candidates[i], candidates[roadsideIndex]] = [candidates[roadsideIndex], candidates[i]];
      }
      const pos = candidates[i];
      if (type === 'tree') {
        this._createTree(pos.x, pos.z);
      } else {
        this._createStreetProp(pos.x, pos.z, type);
        if (spec?.faceRoad) {
          this.destructibles[this.destructibles.length - 1].group.rotation.y =
            pos.userData.heading + (pos.userData.offset > 0 ? Math.PI / 2 : -Math.PI / 2);
        }
      }
      this.destructibles.at(-1).streetRoute = streetRoute;
    }

    this.destructiblePlacementStats = {
      ...this.destructiblePlacementStats,
      candidatesEvaluated: (this.destructiblePlacementStats?.candidatesEvaluated || 0) + candidates.length,
    };
  }

  _featureIds(mesh) {
    return mesh.geometry?.getAttribute('_feature_id_0') ||
      mesh.geometry?.getAttribute('_FEATURE_ID_0') ||
      mesh.geometry?.getAttribute('feature_id_0');
  }

  damageBuildingAt(raycaster, hit = this.raycastBuilding(raycaster), damage = CONFIG.weapon.damage) {
    if (!hit || !hit.face) return null;
    if (this._jsonCity) return this._jsonCity.damageHit(hit, damage);
    const featureIds = this._featureIds(hit.object);
    if (!featureIds) return null;
    const featureId = Math.round(featureIds.getX(hit.face.a));
    return this._damageGlbBuildings(new Set([featureId]), hit.point, damage)[0] || null;
  }

  damageBuildingsInRadius(position, radius, damage = CONFIG.missile.damage) {
    if (this._jsonCity) return this._jsonCity.damageRadius(position, radius, damage);
    const ids = new Set();
    for (const collider of this._glbCollisionMeshes) {
      if (new THREE.Box3().setFromObject(collider).distanceToPoint(position) > radius) continue;
      // Use the actual extruded footprint, so empty corners of its bounding box do not count.
      const building = this._buildingBounds.find(item => item.id === collider.userData.buildingId);
      if (!building) continue;
      const horizontalDistanceSq = distanceToPolygon(position.x, position.z, building.ring);
      const baseY = Math.max(this.config.groundLevel || 0, building.minY);
      const verticalDistance = Math.max(baseY - position.y, position.y - building.roofY, 0);
      if (horizontalDistanceSq + verticalDistance * verticalDistance <= radius * radius) ids.add(building.featureId);
    }
    return this._damageGlbBuildings(ids, position, damage);
  }

  _damageGlbBuildings(featureIds, point, damage) {
    const results = [];
    const destroyedIds = new Set();
    for (const building of this._buildingBounds) {
      if (!featureIds.has(building.featureId)) continue;
      building.hp = Math.max(0, building.hp - damage);
      if (building.hp === 0) destroyedIds.add(building.featureId);
      else results.push({ hit: true, destroyed: false, buildingId: building.id, point: point.clone() });
    }
    return results.concat(this._destroyGlbBuildings(destroyedIds, point));
  }

  _destroyGlbBuildings(featureIds, point) {
    const targets = this._buildingBounds.filter(building => featureIds.has(building.featureId));
    if (!targets.length) return [];
    const targetIds = new Set(targets.map(building => building.featureId));
    if (this._jsonCity) this._jsonCity.removeBuildings(targetIds);
    else this._glbModel.traverse(mesh => {
      if (!mesh.isMesh) return;
      const ids = this._featureIds(mesh);
      if (!ids) return;
      const geometry = mesh.geometry;
      const source = geometry.index;
      const count = source ? source.count : geometry.attributes.position.count;
      const groups = geometry.groups.length ? geometry.groups : [{ start: 0, count, materialIndex: 0 }];
      const indices = [];
      const nextGroups = [];
      let changed = false;
      for (const group of groups) {
        const start = indices.length;
        for (let offset = group.start; offset + 2 < Math.min(group.start + group.count, count); offset += 3) {
          const a = source ? source.getX(offset) : offset;
          if (targetIds.has(Math.round(ids.getX(a)))) { changed = true; continue; }
          indices.push(a, source ? source.getX(offset + 1) : offset + 1, source ? source.getX(offset + 2) : offset + 2);
        }
        if (indices.length > start) nextGroups.push({ start, count: indices.length - start, materialIndex: group.materialIndex });
      }
      if (!changed) return;
      // Preserve shared vertex attributes and materials; only the rendered triangle index changes.
      const replacement = geometry.clone();
      replacement.setIndex(indices);
      replacement.clearGroups();
      for (const group of nextGroups) replacement.addGroup(group.start, group.count, group.materialIndex);
      mesh.geometry = replacement;
      geometry.dispose();
    });
    const buildingIds = new Set(targets.map(building => building.id));
    this._buildingBounds = this._buildingBounds.filter(building => !buildingIds.has(building.id));
    const removedColliders = new Set(this._glbCollisionMeshes.filter(mesh => buildingIds.has(mesh.userData.buildingId)));
    for (const [key, cell] of this._buildingCells) {
      const remaining = cell.filter(mesh => !removedColliders.has(mesh));
      if (remaining.length) this._buildingCells.set(key, remaining);
      else this._buildingCells.delete(key);
    }
    this._glbCollisionMeshes = this._glbCollisionMeshes.filter(mesh => !removedColliders.has(mesh));
    for (const collider of removedColliders) {
      collider.geometry.dispose();
      collider.material.dispose();
    }
    return targets.map(building => ({ hit: true, destroyed: true, buildingId: building.id, point: point.clone() }));
  }

  dispose() {
    for (const timer of this._destroyedPropTimers) clearTimeout(timer);
    this._destroyedPropTimers.clear();
    const disposedGeometries = new Set();
    const disposedMaterials = new Set();
    if (this._jsonCity && Array.isArray(this._jsonCity.mesh.material)) {
      for (const texture of new Set(this._jsonCity.mesh.material.map(material => material.map).filter(Boolean))) texture.dispose();
    }
    this._streetGround?.dispose();
    this._streetGround = null;
    for (const collider of this._glbCollisionMeshes || []) {
      collider.geometry.dispose();
      if (Array.isArray(collider.material)) collider.material.forEach(material => material.dispose());
      else collider.material.dispose();
    }
    this._glbCollisionMeshes = [];
    if (this._glbModel) {
      disposeObject3D(this.scene, this._glbModel, disposedGeometries, disposedMaterials);
      this._glbModel = null;
    }
    this.destructibles.forEach(o => disposeObject3D(this.scene, o.group, disposedGeometries, disposedMaterials));
    this.destructibles = [];
    this.buildings.forEach(b => disposeObject3D(this.scene, b, disposedGeometries, disposedMaterials));
    this.buildings = [];
    this._buildingCells.clear();
    this._jsonCity = null;
    this.scene = null;
  }
}
