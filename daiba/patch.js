import * as THREE from 'three';
import { Stage } from '../src/Stage.js';
import { Enemy } from '../src/Enemy.js';
import { EnemyManager } from '../src/EnemyManager.js';
import { Game } from '../src/Game.js';
import { Effects } from '../src/Effects.js';
import { CONFIG } from '../src/config.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DAIBA_GLB_Y_OFFSET } from './patch/config.js';
import { elevateDaibaRoute } from './patch/routeAltitude.js';
import { modeDisablesEnemyType } from '../src/gameModes.js';

// Optional Daiba ocean experiment. Remove the ONE import from each main.js and
// reload/rebuild to roll back. Models, editor UI and gameplay all live here.
// No imports of other Patch files: removing this patch cannot enable another.
export const DAIBA_OCEAN_OPTIONS = {
  smallShipHp: 450, mediumShipHp: 1800, largeShipHp: 4200,
  sinkingSeconds: 3.5, helicoptersPerWave: 8, lightBossesPerWave: 3,
  lightBossHp: 70, roofInfantryPerWave: 4, maxRouteEnemies: 80,
  roofClearance: 12, highRoutesDefault: true,
};
const AIR_BOSSES = ['bossA', 'bossE', 'bossF'];
const AIR_MODES = new Set(['single-a', 'single-e', 'single-f', 'double-a', 'double-e', 'double-f', 'pair-ae', 'pair-af']);
const UP = new THREE.Vector3(0, 1, 0);
const isDaiba = config => config?.stageId === 'daiba';

function releaseModel(root) {
  const geometries = new Set(), materials = new Set();
  root.traverse(part => {
    if (!part.isMesh) return;
    geometries.add(part.geometry);
    (Array.isArray(part.material) ? part.material : [part.material]).forEach(material => materials.add(material));
  });
  root.removeFromParent();
  geometries.forEach(geometry => geometry.dispose());
  materials.forEach(material => material.dispose());
}

// A tapered, pointed hull, flat open deck, bridge, mast and gun turrets.
// Medium/large ships reserve the front of the deck for infantry.
export function createDaibaShipModel(kind = 'small') {
  const dimensions = {
    small: { width: 5, length: 14, deckY: 1.8, crew: 0 },
    medium: { width: 10, length: 30, deckY: 3.2, crew: 3 },
    large: { width: 16, length: 48, deckY: 4.5, crew: 6 },
  };
  const d = dimensions[kind] || dimensions.small;
  const root = new THREE.Group();
  root.name = `daiba-${kind}-ship`;
  const hull = new THREE.MeshPhongMaterial({ color: 0x405b68, flatShading: true });
  const deck = new THREE.MeshPhongMaterial({ color: 0x7e8888, flatShading: true });
  const cabin = new THREE.MeshPhongMaterial({ color: 0xb0bab5, flatShading: true });
  const dark = new THREE.MeshPhongMaterial({ color: 0x273945, flatShading: true });
  const glass = new THREE.MeshPhongMaterial({ color: 0x57afca, emissive: 0x103746 });
  const shape = new THREE.Shape();
  const outline = [[-d.width * .5, -d.length * .42], [d.width * .5, -d.length * .42],
    [d.width * .5, d.length * .23], [d.width * .27, d.length * .43],
    [0, d.length * .5], [-d.width * .27, d.length * .43], [-d.width * .5, d.length * .23]];
  outline.forEach(([x, z], i) => i ? shape.lineTo(x, -z) : shape.moveTo(x, -z));
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: d.deckY + .6, bevelEnabled: false });
  geometry.rotateX(-Math.PI / 2);
  const positions = geometry.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    if (positions.getY(i) < .1) { positions.setX(i, positions.getX(i) * .65); positions.setZ(i, positions.getZ(i) * .88); }
  }
  geometry.translate(0, -.6, 0);
  geometry.computeVertexNormals();
  root.add(new THREE.Mesh(geometry, [deck, hull]));
  const box = (size, position, material) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
    mesh.position.set(...position); root.add(mesh); return mesh;
  };
  box([d.width * .48, d.deckY * .8, d.length * .17], [0, d.deckY * 1.4, -d.length * .27], cabin);
  box([d.width * .5, d.deckY * .15, d.length * .18], [0, d.deckY * 1.85, -d.length * .27], dark);
  box([d.width * .49, d.deckY * .2, .12], [0, d.deckY * 1.6, -d.length * .18], glass);
  box([.2, d.deckY * 1.3, .2], [0, d.deckY * 2.45, -d.length * .27], dark);
  box([d.width * .35, .16, .16], [0, d.deckY * 2.8, -d.length * .27], cabin);
  const muzzle = new THREE.Object3D();
  const turret = new THREE.Group(); turret.position.set(0, d.deckY + .35, -d.length * .08); root.add(turret);
  const gun = new THREE.Mesh(new THREE.BoxGeometry(1.6, .7, 1.5), dark); turret.add(gun);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(.12, .18, 2.7, 6), cabin);
  barrel.rotation.x = Math.PI / 2; barrel.position.set(0, .15, 1.8); turret.add(barrel);
  muzzle.position.set(0, .15, 3.2); turret.add(muzzle);
  for (const side of [-1, 1]) box([.16, .55, d.length * .5], [side * d.width * .46, d.deckY + .27, -d.length * .07], cabin);
  root.traverse(part => { if (part.isMesh) { part.castShadow = true; part.receiveShadow = true; } });
  root.userData = { ...d, kind, turret, muzzle, displayName: { small: 'Patrol boat', medium: 'Medium warship', large: 'Large deck ship' }[kind] };
  return root;
}

let gamePatchInstalled = false;
let editorPatchInstalled = false;

export function installDaibaPatch() {
  if (gamePatchInstalled) return;
  gamePatchInstalled = true;
  const games = new WeakMap();
  const roofHits = new WeakMap();
  const hullSpheres = new WeakMap();

  const streetGround = Stage.prototype._buildStreetGround;
  Stage.prototype._buildStreetGround = function (...args) {
    if (!isDaiba(this.config)) return streetGround.apply(this, args);
    this._streetGround?.dispose();
    const bounds = new THREE.Box3();
    for (const point of [...this.config.pathPoints, ...(this.config.bossRoute?.pathPoints || [])]) bounds.expandByPoint(new THREE.Vector3(...point));
    for (const b of this._buildingBounds || []) {
      bounds.expandByPoint(new THREE.Vector3(b.minX, 0, b.minZ));
      bounds.expandByPoint(new THREE.Vector3(b.maxX, b.roofY, b.maxZ));
    }
    bounds.expandByScalar(160);
    const size = bounds.getSize(new THREE.Vector3()), center = bounds.getCenter(new THREE.Vector3());
    const base = new THREE.PlaneGeometry(size.x, size.z, Math.min(100, Math.ceil(size.x / 24)), Math.min(100, Math.ceil(size.z / 24)));
    base.rotateX(-Math.PI / 2);
    const vertices = base.attributes.position;
    for (let i = 0; i < vertices.count; i++) vertices.setY(i, Math.sin(vertices.getX(i) * .047) * Math.cos(vertices.getZ(i) * .063) * .12);
    const geometry = base.toNonIndexed(); base.dispose();
    const colors = new Float32Array(geometry.attributes.position.count * 3);
    const tint = new THREE.Color();
    for (let i = 0; i < colors.length / 3; i += 3) {
      tint.setHSL(.535 + Math.sin(i * 7.13) * .015, .58, .24 + Math.sin(i * 2.31) * .045);
      for (let n = 0; n < 3; n++) tint.toArray(colors, (i + n) * 3);
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3)); geometry.computeVertexNormals();
    const sea = new THREE.Mesh(geometry, new THREE.MeshPhongMaterial({ vertexColors: true, flatShading: true, shininess: 55, side: THREE.DoubleSide }));
    sea.name = 'Patch19-low-poly-ocean'; sea.position.set(center.x, (this.config.groundLevel || 0) - .15, center.z); sea.receiveShadow = true;
    const group = new THREE.Group(); group.add(sea); this.scene.add(group);
    this._streetGround = { group, dispose: () => releaseModel(group) };
    this.patch19RoofSites = makeRoofSites(this);
  };
  const populate = Stage.prototype._populateStreetProps;
  Stage.prototype._populateStreetProps = function (...args) { if (!isDaiba(this.config)) return populate.apply(this, args); };
  // Block both public weapons and direct collapse entry points before Patch7/16.
  for (const method of ['damageBuildingAt', 'damageBuildingsInRadius', '_damageGlbBuildings', '_destroyGlbBuildings']) {
    const original = Stage.prototype[method];
    Stage.prototype[method] = function (...args) {
      if (!isDaiba(this.config)) return original.apply(this, args);
      if (method !== 'damageBuildingAt') return [];
      const hit = args[1] || this.raycastBuilding(args[0]);
      return hit ? { hit: true, destroyed: false, point: hit.point.clone() } : null;
    };
  }

  function makeRoofSites(stage) {
    const sites = [], ray = new THREE.Raycaster();
    const colliders = new Map((stage._glbCollisionMeshes || []).map(mesh => [mesh.userData.buildingId, mesh]));
    for (const b of stage._buildingBounds || []) {
      // Bridges are passage surfaces, not infantry rooftops.
      if (!(b.height > 5) || b.maxX - b.minX < 3 || b.maxZ - b.minZ < 3) continue;
      const x = (b.minX + b.maxX) / 2, z = (b.minZ + b.maxZ) / 2;
      ray.set(new THREE.Vector3(x, b.roofY + 8, z), new THREE.Vector3(0, -1, 0)); ray.far = b.height + 10;
      const collider = colliders.get(b.id);
      if (!collider) continue;
      // Inspect the tiny feature collider here. Raycasting the entire original
      // city once per building would multiply loading work by the building count.
      const hit = ray.intersectObject(collider, false).find(hit => hit.face &&
        hit.face.normal.clone().transformDirection(hit.object.matrixWorld).y > .65);
      if (hit && hit.point.y > (stage.config.groundLevel || 0) + 5) sites.push(hit.point.clone().addScaledVector(UP, .08));
    }
    return sites;
  }
  function resolveRoof(stage, site) {
    if (roofHits.has(site)) return roofHits.get(site);
    const ray = new THREE.Raycaster(site.clone().addScaledVector(UP, 8), new THREE.Vector3(0, -1, 0), 0, 20);
    const hit = ray.intersectObjects(stage.buildings, false).find(hit => hit.face &&
      hit.face.normal.clone().transformDirection(hit.object.matrixWorld).y > .65);
    const point = hit && hit.point.y > (stage.config.groundLevel || 0) + 5 ? hit.point.clone().addScaledVector(UP, .08) : null;
    roofHits.set(site, point); return point;
  }
  function addEnemy(manager, enemy, stage, index, list, route, progress) {
    enemy.stage = stage; enemy.encounterIndex = route ? -1 : index; enemy.isRouteEnemy = route;
    enemy.onDestroyed = target => manager.recordDestroyed(target.type);
    list.push(enemy); manager.enemies.push(enemy);
    manager.spawnHistory.push({ type: enemy.type, position: enemy.mesh.position.clone(), spawnProgress: progress,
      encounterIndex: enemy.encounterIndex, isRouteEnemy: route, timestamp: Date.now(),
      ...(enemy.patch19Ship ? { shipKind: enemy.patch19Ship.kind } : {}), lightAirBoss: !!enemy.patch19LightBoss });
    return enemy;
  }
  function syncBounds(enemy) {
    enemy.mesh.updateMatrixWorld(true);
    if (enemy.patch19Ship) {
      enemy.patch19Ship.box.setFromObject(enemy.mesh).getBoundingSphere(enemy.boundingSphere);
      hullSpheres.set(enemy.boundingSphere, enemy);
    }
    else enemy.boundingSphere.center.copy(enemy.mesh.position).addScaledVector(UP, enemy.type === 'ground' ? 1.6 : 0);
  }
  function pinInfantry(enemy, position, host = null) {
    enemy.patch19Platform = { position: position.clone(), host };
    const world = host ? host.mesh.localToWorld(position.clone()) : position;
    enemy.mesh.position.copy(world); enemy.basePosition.copy(world); enemy.groundLevel = world.y;
    enemy.variant = 'steady'; enemy.speed = 0; enemy.moveAmplitude = 0; enemy.isPassive = false;
    enemy.attackInterval = 2.4; syncBounds(enemy);
  }
  function makeShip(manager, stage, position, kind, index, list, route, progress, allowInfantry = true) {
    const config = { ...manager.stageConfig, groundLevel: stage.config.groundLevel || 0 };
    const ship = new Enemy(manager.scene, 'tank', position.clone(), manager.difficulty, config);
    ship.dispose(); ship.mesh = createDaibaShipModel(kind); ship.mesh.position.copy(position);
    ship.mesh.rotation.y = Math.atan2(stage.curve.getTangentAt(progress).x, stage.curve.getTangentAt(progress).z);
    manager.scene.add(ship.mesh);
    const d = ship.mesh.userData;
    ship.patch19Ship = { kind, crew: [], elapsed: 0, box: new THREE.Box3(), seaY: position.y, deckY: d.deckY };
    ship.hp = DAIBA_OCEAN_OPTIONS[`${kind}ShipHp`] * (manager.difficulty === 'hell' ? 2 : 1); ship.maxHp = ship.hp;
    ship.scoreValue = { small: 180, medium: 600, large: 1200 }[kind]; ship.speed = 0; ship.isPassive = false;
    ship.originalMaterials = [];
    const emissives = new Map();
    ship.mesh.traverse(part => { if (part.isMesh) for (const m of Array.isArray(part.material) ? part.material : [part.material]) emissives.set(m, m.emissive?.clone()); });
    addEnemy(manager, ship, stage, index, list, route, progress); syncBounds(ship);
    ship.takeDamage = function (amount, { destructionEffects = true } = {}) {
      if (!this.alive) return 0;
      this.hp = Math.max(0, this.hp - amount); this.hitFlashTimer = .12;
      emissives.forEach((color, material) => material.emissive?.setHex(0xffffff));
      if (this.hp > 0) return 0;
      this.alive = false; this.isPassive = true; this.deathState = 'patch19-sinking'; this.onDestroyed?.(this, { destructionEffects });
      let score = this.scoreValue;
      const game = games.get(this.scene);
      for (const crew of this.patch19Ship.crew) {
        if (!crew.alive) continue;
        score += crew.takeDamage(crew.hp + 1, { destructionEffects: false });
        crew.mesh.visible = false; crew.markedForRemoval = true;
        game?._recordKillStreakKill(crew.mesh.position);
      }
      // Existing gun/rocket code awards this total once; no double score path.
      return score;
    };
    ship.update = function (dt, playerPosition) {
      const s = this.patch19Ship;
      if (!this.alive) {
        s.elapsed += dt;
        this.mesh.position.y = s.seaY - s.elapsed / DAIBA_OCEAN_OPTIONS.sinkingSeconds * (s.deckY + 8);
        this.mesh.rotation.z = Math.min(.4, s.elapsed * .12);
        if (s.elapsed >= DAIBA_OCEAN_OPTIONS.sinkingSeconds) this.markedForRemoval = true;
        return null;
      }
      this.movePhase += dt;
      this.mesh.position.y = s.seaY + Math.sin(this.movePhase) * .1;
      if (this.hitFlashTimer > 0) {
        this.hitFlashTimer -= dt;
        if (this.hitFlashTimer <= 0) emissives.forEach((color, material) => { if (color) material.emissive.copy(color); });
      }
      if (playerPosition) {
        const offset = playerPosition.clone().sub(this.mesh.position);
        d.turret.rotation.y = Math.atan2(offset.x, offset.z) - this.mesh.rotation.y;
      }
      this.mesh.updateMatrixWorld(true);
      for (const crew of s.crew) if (crew.alive) {
        crew.mesh.position.copy(this.mesh.localToWorld(crew.patch19Platform.position.clone()));
        crew.groundLevel = crew.mesh.position.y; syncBounds(crew);
      }
      syncBounds(this); this.attackTimer -= dt;
      if (this.attackTimer > 0 || !playerPosition) return null;
      this.attackTimer = this.attackInterval;
      return { origin: d.muzzle.getWorldPosition(new THREE.Vector3()), target: playerPosition.clone(), speed: this.projectileSpeed, damage: this.damage };
    };
    if (!allowInfantry) return ship;
    for (let i = 0; i < d.crew; i++) {
      const local = new THREE.Vector3((i % 2 ? 1 : -1) * d.width * .22, d.deckY + .06, d.length * (.08 + Math.floor(i / 2) * .09));
      const point = ship.mesh.localToWorld(local.clone());
      const crew = new Enemy(manager.scene, 'ground', point.clone(), manager.difficulty, { ...config, groundLevel: point.y });
      pinInfantry(crew, local, ship);
      addEnemy(manager, crew, stage, index, list, route, progress); ship.patch19Ship.crew.push(crew);
    }
    return ship;
  }
  function waterSlot(stage, origin, forward, side, slot, occupied, kind) {
    const radius = { small: 8, medium: 17, large: 27 }[kind];
    for (let attempt = 0; attempt < 100; attempt++) {
      const point = origin.clone().addScaledVector(forward, 30 + Math.floor(attempt / 10) * 12)
        .addScaledVector(side, ((slot + attempt) % 9 - 4) * 16);
      point.y = stage.config.groundLevel || 0;
      if (stage.isInsideBuilding(point.x, point.z, radius)) continue;
      if (occupied.some(other => Math.hypot(point.x - other.point.x, point.z - other.point.z) < radius + other.radius + 3)) continue;
      occupied.push({ point, radius }); return point;
    }
    return null; // Never put a hull through a building to force a spawn.
  }
  const spawn = EnemyManager.prototype._spawnEncounter;
  EnemyManager.prototype._spawnEncounter = function (encounter, progress, stage, index, list = this.engagementEnemies, route = false, playerPosition = null) {
    if (!isDaiba(this.stageConfig)) return spawn.apply(this, arguments);
    const t = Math.min(1, route ? progress : encounter.t), origin = (route ? playerPosition : null)?.clone() || stage.curve.getPointAt(t);
    const forward = stage.curve.getTangentAt(t).setY(0).normalize();
    const side = new THREE.Vector3(forward.z, 0, -forward.x);
    const composition = encounter.composition || [encounter.type || 'ground'];
    const allowHeli = !modeDisablesEnemyType(this.spawnMode, 'heli');
    const allowInfantry = !modeDisablesEnemyType(this.spawnMode, 'ground');
    const bossWave = !route && this.bossController.isBossEncounter(encounter);
    if (bossWave) {
      const types = composition.filter(type => AIR_BOSSES.includes(type));
      if (!types.length) types.push('bossF');
      for (const [slot, type] of types.entries()) {
        const point = origin.clone().addScaledVector(forward, 36).addScaledVector(side, (slot - (types.length - 1) / 2) * 22);
        point.y = Math.max(origin.y + 6, stage.getNearbyBuildingRoofHeightAt(point.x, point.z, 20) + 10);
        addEnemy(this, new Enemy(this.scene, type, point, this.difficulty, this.stageConfig), stage, index, list, route, t);
      }
      return;
    }
    if (route) {
      // Limit accumulated off-screen patrols during a long exported rail.
      for (const enemy of [...this.routeEnemies]) if (enemy.mesh.position.clone().sub(origin).dot(forward) < -90) enemy.markedForRemoval = true;
      if (this.routeEnemies.filter(enemy => enemy.alive && !enemy.markedForRemoval).length >= DAIBA_OCEAN_OPTIONS.maxRouteEnemies) return;
    }
    const occupied = [];
    if (composition.some(type => type !== 'heli' && !AIR_BOSSES.includes(type))) {
      const shipCount = Math.min(4, Math.max(3, Math.ceil((encounter.count || 4) / 3)));
      for (let i = 0; i < shipCount; i++) {
        const kind = ['medium', 'large', 'small', 'small'][i];
        const position = waterSlot(stage, origin, forward, side, i, occupied, kind);
        if (position) makeShip(this, stage, position, kind, index, list, route, t, allowInfantry);
      }
      const roofs = (stage.patch19RoofSites || []).filter(point => {
        const offset = point.clone().sub(origin);
        return offset.length() < 150 && offset.dot(forward) > 4 && stage.hasClearSpawnLine(origin, point.clone().addScaledVector(UP, 2));
      }).sort((a, b) => a.distanceToSquared(origin) - b.distanceToSquared(origin));
      let roofCount = 0;
      for (const site of roofs.slice(0, DAIBA_OCEAN_OPTIONS.roofInfantryPerWave * 3)) {
        const point = resolveRoof(stage, site);
        if (!point || !stage.hasClearSpawnLine(origin, point.clone().addScaledVector(UP, 2))) continue;
        if (!allowInfantry) continue;
        const infantry = new Enemy(this.scene, 'ground', point.clone(), this.difficulty, { ...this.stageConfig, groundLevel: point.y });
        pinInfantry(infantry, point); addEnemy(this, infantry, stage, index, list, route, t);
        if (++roofCount >= DAIBA_OCEAN_OPTIONS.roofInfantryPerWave) break;
      }
    }
    const heliCount = allowHeli
      ? Math.max(DAIBA_OCEAN_OPTIONS.helicoptersPerWave, Math.min(12, encounter.count || 0)) : 0;
    const total = heliCount + DAIBA_OCEAN_OPTIONS.lightBossesPerWave;
    for (let i = 0; i < total; i++) {
      const type = i < heliCount ? 'heli' : AIR_BOSSES[(i - heliCount) % AIR_BOSSES.length];
      const point = origin.clone().addScaledVector(forward, 26 + Math.floor(i / 5) * 13).addScaledVector(side, (i % 5 - 2) * 13);
      point.y = Math.max(origin.y + (i % 3 - 1) * 7, (stage.config.groundLevel || 0) + 18,
        stage.getNearbyBuildingRoofHeightAt(point.x, point.z, 15) + 10);
      const enemy = new Enemy(this.scene, type, point, this.difficulty, this.stageConfig);
      if (type !== 'heli') {
        enemy.patch19LightBoss = true;
        enemy.hp = DAIBA_OCEAN_OPTIONS.lightBossHp * (this.difficulty === 'hell' ? 2 : 1); enemy.maxHp = enemy.hp;
        enemy.mesh.scale.multiplyScalar(.55); enemy.size *= .55; enemy.boundingSphere.radius *= .55;
        enemy.scoreValue = 180; enemy.attackInterval *= 1.6;
        for (const weapon of enemy.bossEWeapons || enemy.bossFWeapons || []) {
          weapon.damage = Math.min(1, weapon.damage ?? 1); if (weapon.burstCount) weapon.burstCount = 3;
        }
      }
      addEnemy(this, enemy, stage, index, list, route, t);
    }
  };

  const enemyUpdate = Enemy.prototype.update;
  Enemy.prototype.update = function (dt, playerPosition, camera) {
    const platform = this.patch19Platform;
    if (!platform || !this.alive) return enemyUpdate.call(this, dt, playerPosition, camera);
    const point = platform.host ? platform.host.mesh.localToWorld(platform.position.clone()) : platform.position;
    this.mesh.position.copy(point); this.groundLevel = point.y; this.moveTarget = null;
    const attack = enemyUpdate.call(this, dt, playerPosition, camera);
    this.mesh.position.copy(point); syncBounds(this); return attack;
  };
  // Rooftop/deck deaths keep their own floor for the existing wreck implementation.
  const enemyDamage = Enemy.prototype.takeDamage;
  Enemy.prototype.takeDamage = function (...args) {
    const platform = this.patch19Platform;
    if (!platform) return enemyDamage.apply(this, args);
    const original = this.stageConfig;
    this.stageConfig = { ...original, groundLevel: this.mesh.position.y };
    try { return enemyDamage.apply(this, args); } finally { this.stageConfig = original; }
  };
  const disposeEnemy = Enemy.prototype.dispose;
  Enemy.prototype.dispose = function (...args) {
    if (this.patch19Ship) for (const crew of this.patch19Ship.crew) {
      // Despawning a patrol is not a scored sinking, but its crew must leave too.
      crew.markedForRemoval = true; crew.mesh.visible = false;
    }
    return disposeEnemy.apply(this, args);
  };

  // The existing straight rocket code calls Ray.intersectSphere directly.
  // Only the private spheres of our ships use hull geometry instead; ordinary
  // enemy/geometry spheres, including Three.js's internal culling, are untouched.
  const intersectSphere = THREE.Ray.prototype.intersectSphere;
  THREE.Ray.prototype.intersectSphere = function (sphere, target) {
    const ship = hullSpheres.get(sphere);
    if (!ship) return intersectSphere.call(this, sphere, target);
    if (!ship.alive) return null;
    ship.mesh.updateMatrixWorld(true);
    const hit = new THREE.Raycaster(this.origin, this.direction).intersectObject(ship.mesh, true)[0];
    return hit ? target.copy(hit.point) : null;
  };
  const detonate = Game.prototype._detonateMissile;
  Game.prototype._detonateMissile = function (missile, position) {
    if (isDaiba(this.stageConfig)) {
      const radius = Effects.getExplosionMaxRadius(CONFIG.missile.blastEffectSize);
      for (const ship of this.enemyManager.enemies) {
        if (!ship.patch19Ship || !ship.alive || ship.mesh.position.distanceTo(position) <= radius) continue;
        // Long hulls must take a bow/stern impact even when their origin is
        // outside the blast. Origins inside the blast use the existing path.
        const distance = ship.patch19Ship.box.distanceToPoint(position);
        if (distance > radius) continue;
        const score = ship.takeDamage(Math.round(CONFIG.missile.damage * (1 - .45 * distance / radius)), { destructionEffects: false });
        if (score > 0) { this.player.addScore(score); this._recordKillStreakKill(ship.mesh.position); }
      }
    }
    return detonate.call(this, missile, position);
  };

  // Precise hull intersections prevent a carrier's large bounding sphere from
  // swallowing shots aimed at its deck infantry or at the water beside it.
  const raycast = EnemyManager.prototype.raycastEnemy;
  EnemyManager.prototype.raycastEnemy = function (raycaster) {
    if (!isDaiba(this.stageConfig)) return raycast.call(this, raycaster);
    const original = this.enemies;
    let hit;
    this.enemies = original.filter(enemy => !enemy.patch19Ship);
    try { hit = raycast.call(this, raycaster); } finally { this.enemies = original; }
    for (const ship of original) {
      if (!ship.patch19Ship || !ship.alive) continue;
      ship.mesh.updateMatrixWorld(true);
      const hullHit = raycaster.intersectObject(ship.mesh, true)[0];
      if (hullHit && hullHit.distance <= CONFIG.weapon.maxRange && (!hit || hullHit.distance < hit.distance)) hit = { enemy: ship, point: hullHit.point, distance: hullHit.distance };
    }
    return hit;
  };

  function syncBossChoices(game) {
    const daiba = isDaiba(game.stageConfig);
    game.ui?.startScreen?.querySelectorAll('[data-patch13-boss]').forEach(button => {
      if (!AIR_MODES.has(button.dataset.patch13Boss)) button.hidden = daiba;
    });
  }
  const start = Game.prototype._startGame;
  Game.prototype._startGame = function (difficulty = 'hard', options = {}) {
    games.set(this.scene, this);
    if (isDaiba(this.stageConfig)) options = { ...options, bossBattle: AIR_MODES.has(options.bossBattle) ? options.bossBattle : difficulty === 'easy' ? 'single-e' : 'single-f' };
    const result = start.call(this, difficulty, options); adjustChaseBosses(this.enemyManager); return result;
  };
  for (const method of ['_selectStageRoute', '_waitForStage']) {
    const original = Game.prototype[method];
    Game.prototype[method] = function (...args) {
      const result = original.apply(this, args); syncBossChoices(this);
      if (result?.then) return result.then(value => { syncBossChoices(this); return value; });
      return result;
    };
  }
  function adjustChaseBosses(manager) {
    if (!isDaiba(manager.stageConfig)) return;
    for (const boss of manager.enemies) {
      if (!AIR_BOSSES.includes(boss.type) || boss.patch19LightBoss || !boss.routeControlled || boss.patch19Chase) continue;
      boss.patch19Chase = true;
      const update = boss.update;
      boss.update = function (dt, playerPosition, camera) {
        const attack = update.call(this, dt, playerPosition, camera);
        if (!this.alive) return attack;
        const height = Math.max(this.mesh.position.y, playerPosition?.y + 5 || 0,
          this.stage.getNearbyBuildingRoofHeightAt(this.mesh.position.x, this.mesh.position.z, 24) + 14);
        const lift = height - this.mesh.position.y;
        this.mesh.position.y = height; this.basePosition.y = height; this.boundingSphere.center.y += lift;
        this.mesh.updateMatrixWorld(true);
        for (const shot of attack?.shots || (attack ? [attack] : [])) shot.origin.y += lift;
        return attack;
      };
    }
  }
  const checkSpawns = EnemyManager.prototype.checkSpawns;
  EnemyManager.prototype.checkSpawns = function (...args) { const result = checkSpawns.apply(this, args); adjustChaseBosses(this); return result; };
  const frameTimes = new WeakMap(), animate = Game.prototype._animate;
  Game.prototype._animate = function (...args) {
    const now = performance.now(), dt = Math.min(.05, Math.max(0, (now - (frameTimes.get(this) ?? now)) / 1000));
    frameTimes.set(this, now);
    if (isDaiba(this.stageConfig) && ['victory', 'gameover', 'ending'].includes(this.state)) {
      for (const ship of this.enemyManager.enemies) if (ship.patch19Ship && !ship.alive && !ship.markedForRemoval) {
        ship.update(dt, null); if (ship.markedForRemoval) ship.dispose();
      }
    }
    return animate.apply(this, args);
  };
}

export function installDaibaEditorPatch() {
  if (editorPatchInstalled) return;
  editorPatchInstalled = true;
  let highestRoof = 40;
  const loadAsync = GLTFLoader.prototype.loadAsync;
  GLTFLoader.prototype.loadAsync = async function (url, ...args) {
    const model = await loadAsync.call(this, url, ...args);
    if (/daiba_building\.glb(?:[?#]|$)/.test(String(url))) highestRoof = new THREE.Box3().setFromObject(model.scene).max.y + DAIBA_GLB_Y_OFFSET;
    return model;
  };
  const label = document.createElement('label');
  label.textContent = 'Daiba flight altitude';
  const select = document.createElement('select'); select.id = 'patch19-daiba-altitude';
  for (const [value, text] of [['high', 'Prefer flight above buildings (low over the bridge)'], ['original', 'Original low-altitude route']]) {
    const option = document.createElement('option'); option.value = value; option.textContent = text; select.append(option);
  }
  select.value = DAIBA_OCEAN_OPTIONS.highRoutesDefault ? 'high' : 'original'; label.append(select);
  document.getElementById('generateBtn').before(label);
  const modelSelect = document.getElementById('modelSelect');
  const sync = () => { label.hidden = modelSelect.value !== 'daiba'; };
  modelSelect.addEventListener('change', sync); sync();
  const description = document.querySelector('#ui .panel p');
  if (description) description.append(' Daiba high-altitude routes preserve the bridge crossing and fly above the tallest buildings elsewhere.');

  // Wrap only the existing index6 generation workers. Mutate the returned
  // route BEFORE the editor sees it, so preview, stops and saved JSON agree.
  const NativeWorker = globalThis.Worker;
  globalThis.Worker = class extends NativeWorker {
    constructor(url, options) {
      super(url, options);
      this.patch19Generator = /routeGenerationWorker(?:[-.]|\.js)/.test(String(url));
      this.addEventListener('message', event => {
        if (!this.patch19High || !event.data?.route) return;
        try { event.data.route = elevateDaibaRoute(event.data.route, this.patch19Snapshot, this.patch19Roof, DAIBA_OCEAN_OPTIONS.roofClearance); }
        catch (error) { event.data.error = `Daiba high-altitude route generation: ${error.message}`; }
      });
    }
    postMessage(message, ...args) {
      if (this.patch19Generator && message?.type === 'initialize') {
        this.patch19Snapshot = message.snapshot;
        this.patch19High = message.snapshot?.isDaibaMap && select.value === 'high';
        this.patch19Roof = highestRoof;
      }
      return super.postMessage(message, ...args);
    }
  };
}

// The route editor still loads this package as an explicit Daiba tool. The
// game does not call this side effect: Game imports the package dynamically
// after the player chooses Daiba on the start screen.
if (typeof document !== 'undefined' && document.getElementById('generateBtn') && document.getElementById('modelSelect')) {
  installDaibaEditorPatch();
}

