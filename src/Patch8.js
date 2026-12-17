import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Enemy } from './Enemy.js';
import { Game } from './Game.js';

// Rollback: remove the Patch8 import in main.js, then reload/rebuild.
// Models are baked at module load; each wreck is one mesh, one shared material,
// and one draw call. The scene's fixed mesh pool is prepared on the title screen.
// No model loading, geometry merging, particles or individual debris physics
// run on a kill. Scores, kill callbacks and weapon damage retain their behavior.
export const PATCH8_MAX_WRECKS = 24;
const wreckMaterial = new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 7 });
const charcoal = 0x24282a, steel = 0x515657, armor = 0x3b4438;

function bakeModel(build) {
  const parts = [];
  const transform = new THREE.Object3D();
  function part(geometry, color, position, rotation = [0, 0, 0]) {
    transform.position.set(...position);
    transform.rotation.set(...rotation);
    transform.updateMatrix();
    geometry.applyMatrix4(transform.matrix);
    geometry.deleteAttribute('uv');
    const tint = new THREE.Color(color);
    const colors = new Float32Array(geometry.attributes.position.count * 3);
    for (let i = 0; i < colors.length; i += 3) {
      colors[i] = tint.r; colors[i + 1] = tint.g; colors[i + 2] = tint.b;
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(geometry);
  }
  const box = (size, position, rotation, color = charcoal) =>
    part(new THREE.BoxGeometry(...size), color, position, rotation);
  const cylinder = (top, bottom, height, position, rotation, color = steel) =>
    part(new THREE.CylinderGeometry(top, bottom, height, 6), color, position, rotation);
  const head = (radius, position, color) =>
    part(new THREE.IcosahedronGeometry(radius, 0), color, position);
  // Icosahedra are already non-indexed; normalize all pieces for a single merge.
  build({ box, cylinder, head });
  const normalized = parts.map(geometry => geometry.index ? geometry.toNonIndexed() : geometry);
  const geometry = mergeGeometries(normalized, false);
  new Set([...parts, ...normalized]).forEach(partGeometry => partGeometry.dispose());
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

const wreckGeometries = {
  heli: bakeModel(({ box, cylinder }) => {
    // Caved-in cabin, a bent tail and three snapped, motionless rotor blades.
    box([1.5, .55, 2.6], [0, -.12, 0], [.08, .06, -.13], armor);
    box([1.1, .4, .85], [.12, -.05, 1.18], [-.28, 0, .2]);
    box([.3, .24, 1.5], [0, .02, -1.9], [.18, -.18, .12], armor);
    box([.24, .2, 1.05], [.35, -.18, -2.95], [-.25, -.6, .25], steel);
    box([.1, .5, .5], [.64, .08, -3.35], [.25, 0, -.7], armor);
    cylinder(.14, .18, .24, [0, .45, 0], [.2, 0, .3]);
    box([1.65, .07, .22], [-.85, .34, 0], [0, .15, .25], steel);
    box([1.1, .07, .22], [1.15, .17, .08], [0, -.3, -.4], steel);
    box([.2, .07, 1.8], [.1, .28, -.85], [.25, .25, 0], steel);
    box([.09, .09, 1.7], [-.65, -.48, .05], [.08, -.18, .2], steel);
    box([.09, .09, 1.4], [.62, -.43, .1], [-.12, .25, -.35], steel);
  }),
  tank: bakeModel(({ box, cylinder }) => {
    box([3.5, .75, 4.3], [0, .78, 0], [.03, 0, -.04], armor);
    box([1.95, .65, 1.8], [.24, 1.42, .18], [.18, .38, -.22], armor);
    cylinder(.13, .16, 1.3, [.64, 1.38, 1.52], [1.82, 0, -.38]);
    cylinder(.1, .13, .75, [.9, 1.12, 2.38], [2.15, 0, -.45]);
    box([.5, .55, 4.25], [-1.72, .38, 0], [0, .04, 0]);
    box([.5, .45, 2.65], [1.74, .31, -.8], [0, -.07, -.08]);
    box([.48, .32, 1.25], [1.91, .24, 1.12], [0, -.32, -.3], steel);
    box([.75, .1, .7], [-.38, 1.86, -.22], [.5, .2, .4], steel);
  }),
  ground: bakeModel(({ box, head }) => {
    // A slumped, non-graphic infantry silhouette; the root performs the fall.
    box([.65, .72, .34], [0, 1.8, 0], [.13, 0, -.13], 0x414b3a);
    head(.23, [.06, 2.29, .13], 0x89715c);
    head(.27, [.04, 2.45, .05], 0x414b3a);
    box([.23, .72, .27], [-.18, 1.07, .08], [.2, 0, .12], 0x414b3a);
    box([.23, .68, .27], [.21, 1.08, -.02], [-.15, 0, -.18], 0x414b3a);
    box([.28, .16, .4], [-.23, .68, .13]);
    box([.28, .16, .4], [.25, .71, .06]);
    box([.2, .64, .22], [-.4, 1.69, .24], [.55, 0, -.25], 0x414b3a);
    box([.2, .64, .22], [.4, 1.67, .18], [.25, 0, .5], 0x414b3a);
    box([.12, .12, 1.04], [.27, 1.24, .59], [.28, .45, -.2], steel);
  }),
  bossA: bakeModel(({ box, cylinder }) => {
    box([4, 1.6, 5.5], [0, -.3, 0], [.08, .06, -.14], 0x49322f);
    box([2, .85, 1.7], [.22, .02, 2.45], [-.3, .12, .2]);
    box([3.3, .2, 1.8], [-2.1, -.4, -.8], [0, -.15, -.22], steel);
    box([2.2, .24, 1.5], [2.22, -.9, -1.2], [.14, .3, -.4], steel);
    cylinder(.3, .34, 1.35, [-2.4, -.8, .72], [1.85, 0, .22]);
    cylinder(.3, .34, 1.1, [2.25, -.95, .7], [1.95, 0, -.4]);
    box([3.15, .09, .35], [-1.5, 1.01, 0], [0, .15, .2], steel);
    box([2.25, .09, .35], [1.72, .65, .2], [0, -.45, -.45], steel);
  }),
  bossB: bakeModel(({ box, cylinder }) => {
    box([6.4, 1.65, 8.4], [0, 1.45, -.35], [.025, 0, -.035], armor);
    box([4.1, 1, 3.9], [.4, 3.05, .35], [.22, .32, -.25], armor);
    box([7.4, .5, .5], [.12, .7, 4.8], [.12, 0, -.1], steel);
    box([1.1, 1.4, 9.9], [-3.8, .81, -.35]);
    box([1.1, 1.2, 6.8], [3.8, .71, -1.6], [0, -.04, -.08]);
    box([1.1, .75, 2.4], [4.18, .46, 3.15], [.12, -.25, -.32], steel);
    for (const side of [-1, 1]) {
      cylinder(.2, .3, 2.7, [.4 + side * .75, 3.13, 3.2], [1.88, 0, -.15]);
      cylinder(.18, .2, 1.35, [.58 + side * .78, 2.6, 5.05], [2.2, 0, -.3]);
    }
    box([1.25, .16, 1.15], [-.5, 3.86, -.35], [.65, .2, .4], steel);
  }),
  bossF: bakeModel(({ box, cylinder }) => {
    box([2.25,.7,4.25],[0,-.1,-.3],[.1,0,.12],0x51262a);
    box([.55,.38,3.4],[.22,-.12,3.3],[.06,-.12,.1],0x51262a);
    for (const side of [-1,1]) {
      box([1.6,.62,2.4],[side*2.08,.66,.1],[.15,side*.18,side*.2],steel);
      box([.8,.53,2.8],[side*3.28,-.33,-1.5],[.15,side*.08,side*.12],0x51262a);
      cylinder(.36,.4,.65,[side*3.53,-.45,-3.04],[Math.PI/2,0,.2]);
    }
  }),
  bossC: bakeModel(({ box, cylinder }) => {
    box([2.15, .68, 3.7], [0, .73, 0], [.08, 0, -.12], 0x303644);
    box([1.15, .58, 1.9], [.08, .84, 1.6], [-.28, .1, -.12], steel);
    box([1.95, .65, 2.15], [.22, 1.54, -.3], [.15, .4, -.3], 0x303644);
    cylinder(.12, .17, 1.8, [.7, 1.63, 1.53], [1.85, 0, -.24]);
    cylinder(.1, .12, .95, [.94, 1.23, 2.78], [2.18, 0, -.36]);
    // Six buckled legs stay attached to the baked chassis, with no leg updates.
    for (const side of [-1, 1]) {
      for (const z of [-1.25, 0, 1.25]) {
        box([2.5, .36, .42], [side * 2.05, .56, z], [0, side * z * .24, side * .13], 0x303644);
        box([1.65, .3, .4], [side * 3.65, .29, z + .5], [0, side * -.65, side * -.13], steel);
        box([.75, .22, .9], [side * 4.23, .15, z + .96], [0, side * .2, 0]);
      }
    }
  }),
};
// The stationary infantry variant keeps its tan uniform with the same shader.
wreckGeometries.groundSteady = wreckGeometries.ground.clone();
const steadyColors = wreckGeometries.groundSteady.attributes.color;
const mobileTint = new THREE.Color(0x414b3a), steadyTint = new THREE.Color(0x5e5140);
for (let i = 0; i < steadyColors.count; i++) {
  if (Math.abs(steadyColors.getX(i) - mobileTint.r) < 1e-6 &&
      Math.abs(steadyColors.getY(i) - mobileTint.g) < 1e-6) {
    steadyColors.setXYZ(i, steadyTint.r, steadyTint.g, steadyTint.b);
  }
}

const scenePools = new WeakMap();
// Boss D uses its own collapsed walker silhouette in the shared wreck pool.
wreckGeometries.bossD = bakeModel(({ box, cylinder }) => {
  const graphite = 0x39414a;
  cylinder(.85, .96, .29, [0, .54, 0], [0, 0, 0], charcoal);
  box([1.03, .73, 2.45], [.1, .91, .1], [.13, 0, -.14], graphite);
  box([.84, .68, .63], [.02, 1.06, 1.91], [.19, .08, -.12], steel);
  for (const s of [-1, 1]) {
    box([3.65, .35, 3.39], [s * 3.01, 1.13, .02], [.09, s * .055, s * -.08], graphite);
    box([1.53, .42, .64], [s * 3.12, 1.04, 1.52], [.1, s * .2, s * -.09], charcoal);
    box([1.65, .63, .72], [s * 3.03, 1.83, -.48], [.21, s * .13, s * .15], steel);
    box([.46, .51, .51], [s * 5.1, .7, .35], [.16, s * .15, s * .11], graphite);
    cylinder(.11, .14, 1.2, [s * 5.11, .71, 1.11], [1.7, s * .15, .1], charcoal);
    for (const z of [-1, 1]) {
      box([2.24, .39, .66], [s * 1.91, .49, z * 1.12], [.08, -s * z * .27, s * .13], graphite);
      box([1.32, .37, .53], [s * 3.29, .31, z * 1.83], [.09, s * z * .3, s * -.09], steel);
      box([.77, .54, .72], [s * 3.84, .3, z * 2.21], [.17, 0, s * .12], graphite);
    }
  }
});
const wrecks = new WeakMap();
const bounds = new THREE.Box3();

function poolFor(scene) {
  let pool = scenePools.get(scene);
  if (pool) return pool;
  pool = { free: [], active: [] };
  for (let i = 0; i < PATCH8_MAX_WRECKS; i++) {
    const mesh = new THREE.Mesh(wreckGeometries.heli, wreckMaterial);
    mesh.name = 'patch8-wreck';
    pool.free.push(mesh);
  }
  scenePools.set(scene, pool);
  return pool;
}

export function getPatch8WreckStats(scene) {
  const pool = scenePools.get(scene);
  return { maxActive: PATCH8_MAX_WRECKS, active: pool?.active.length || 0,
    free: pool?.free.length || 0, materialCount: 1,
    models: Object.fromEntries(Object.entries(wreckGeometries).map(([type, geometry]) =>
      [type, { meshes: 1, triangles: geometry.attributes.position.count / 3 }])) };
}

function releaseWreck(enemy) {
  const wreck = wrecks.get(enemy);
  if (!wreck) return;
  wreck.mesh.removeFromParent();
  const index = wreck.pool.active.indexOf(enemy);
  if (index >= 0) wreck.pool.active.splice(index, 1);
  wreck.pool.free.push(wreck.mesh);
  wrecks.delete(enemy);
  delete enemy.mesh.userData.patch8WreckType;
}

function removeCombatModel(enemy) {
  const geometries = new Set(), materials = new Set();
  enemy.mesh.traverse(part => {
    if (!part.isMesh) return;
    geometries.add(part.geometry);
    for (const material of Array.isArray(part.material) ? part.material : [part.material]) materials.add(material);
  });
  enemy.mesh.clear();
  geometries.forEach(geometry => geometry?.dispose());
  materials.forEach(material => material?.dispose());
  enemy.originalMaterials = [];
  for (const key of ['limbs', 'turret', 'muzzles', 'roadWheels']) delete enemy.mesh.userData[key];
  if (enemy.spiderTank) enemy.spiderTank.isMoving = false;
  enemy.spiderTank = null;
  enemy.walker = null;
  enemy.weaponController = null;
}

const takeDamage = Enemy.prototype.takeDamage;
Enemy.prototype.takeDamage = function (...args) {
  const wasAlive = this.alive;
  const score = takeDamage.apply(this, args);
  if (!wasAlive || this.alive) return score;
  // Boss A uses the new GLB roster. Keep that combat model for the existing
  // crashing/falling animation instead of replacing it with Patch8's baked
  // low-poly wreck silhouette.
  if ((this.type === 'bossA' || this.type === 'heli') && this.modelId) return score;
  // Later model patches can opt into an embedded death animation. Keep the
  // combat model intact so the later patch can play that clip instead of
  // replacing it with a pooled wreck mesh.
  if (this.patchAnimatedDeath) return score;
  const pool = poolFor(this.scene);
  if (!pool.free.length) {
    const oldest = pool.active[0];
    releaseWreck(oldest);
    oldest.markedForRemoval = true;
  }
  const type = this.type === 'ground' && this.variant === 'steady' ? 'groundSteady' : this.type;
  const mesh = pool.free.pop();
  mesh.geometry = wreckGeometries[type] || (type === 'bossE' ? wreckGeometries.heli : wreckGeometries.ground);
  removeCombatModel(this);
  this.mesh.add(mesh);
  this.mesh.userData.patch8WreckType = type;
  this.isPassive = true;
  this.attackWarning = false;
  this.pendingInfantryHit = false;
  this.hitFlashTimer = 0;
  // Custom state keeps EnemyManager's short burst/down timers from deleting a
  // tank immediately or releasing our shared geometry/material through dispose.
  this.deathState = 'patch8-wreck';
  const airborne = this.type === 'heli' || this.type === 'bossA' || this.type === 'bossE' || this.type === 'bossF';
  wrecks.set(this, { pool, mesh, elapsed: 0, airborne, landed: false,
    lifetime: this.type === 'ground' ? 2.2 : this.type === 'tank' ? 3 : 4,
    floor: this.stageConfig.groundLevel ?? 0,
    rotationX: this.mesh.rotation.x, rotationZ: this.mesh.rotation.z });
  pool.active.push(this);
  return score;
};

function floorOffset(enemy, wreck) {
  enemy.mesh.updateWorldMatrix(true, true);
  bounds.copy(wreck.mesh.geometry.boundingBox).applyMatrix4(wreck.mesh.matrixWorld);
  return wreck.floor + .025 - bounds.min.y;
}

const updateEnemy = Enemy.prototype.update;
Enemy.prototype.update = function (dt, ...args) {
  const wreck = wrecks.get(this);
  if (!wreck || this.alive) return updateEnemy.call(this, dt, ...args);
  if (this.markedForRemoval) return null;
  wreck.elapsed += dt;
  if (wreck.elapsed >= wreck.lifetime) {
    releaseWreck(this);
    this.markedForRemoval = true;
    return null;
  }
  if (wreck.airborne && !wreck.landed) {
    // Continue the existing drifting/tumbling crash, with gravity bringing the
    // wreck to the street instead of leaving it suspended when its timer ends.
    this.deathVelocity.y -= 28 * dt;
    this.mesh.position.addScaledVector(this.deathVelocity, dt);
    this.mesh.rotation.x += dt * 1.4;
    this.mesh.rotation.z += dt * 1.1;
    const offset = floorOffset(this, wreck);
    if (offset >= 0) {
      // Rest on the damaged underside rather than freezing nose-first at the
      // last tumbling angle. Recompute contact for this final orientation.
      this.mesh.rotation.x = .16;
      this.mesh.rotation.z = this.type === 'heli' ? .7 : .28;
      this.mesh.position.y += floorOffset(this, wreck);
      this.deathVelocity.set(0, 0, 0);
      wreck.landed = true;
    }
  } else if (!wreck.airborne && !wreck.landed) {
    const infantry = this.type === 'ground';
    const progress = Math.min(1, wreck.elapsed / (infantry ? .65 : .35));
    this.mesh.rotation.x = wreck.rotationX + progress * (infantry ? .95 : .035);
    this.mesh.rotation.z = wreck.rotationZ + progress * (infantry ?
      (this.mesh.position.x >= 0 ? 1 : -1) * 1.25 : -.055);
    this.mesh.position.y += floorOffset(this, wreck);
    if (progress === 1) wreck.landed = true;
  }
  return null;
};

const disposeEnemy = Enemy.prototype.dispose;
Enemy.prototype.dispose = function (...args) {
  // Detach pooled resources first. The normal dispose still owns live models.
  releaseWreck(this);
  return disposeEnemy.apply(this, args);
};

const animateGame = Game.prototype._animate;
Game.prototype._animate = function (...args) {
  const pool = poolFor(this.scene);
  const now = performance.now();
  const dt = Math.min(Math.max(0, (now - (pool.lastFrameMs ?? now)) / 1000), .05);
  pool.lastFrameMs = now;
  // Gameplay drives wrecks through EnemyManager. Continue only the remaining
  // wrecks after a win/loss, when Game stops calling the manager; pause freezes
  // them as usual. No surviving enemies or projectiles advance here.
  if (['victory', 'gameover', 'ending'].includes(this.state)) {
    for (let i = pool.active.length - 1; i >= 0; i--) {
      const enemy = pool.active[i];
      enemy.update(dt, null, this.camera);
      if (enemy.markedForRemoval) enemy.dispose();
    }
  }
  return animateGame.apply(this, args);
};
