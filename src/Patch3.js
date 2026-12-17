import * as THREE from 'three';
import { Game } from './Game.js';
import { Input } from './Input.js';
import { Player } from './Player.js';
import { UI } from './UI.js';
import { Help } from './Help.js';
import { SoundSystem } from './Audio.js';
import { CONFIG } from './config.js';
import { localizeElement } from './patchText.js';

// Rollback: remove only the Patch3 import from main.js and rebuild/reload.
// Legacy missile fields/methods remain compatibility hooks for the original rocket.
const STEP = 0.05; // Shared interval for each lock and each automatic launch.
const MISSILE_SPEED = 160;
const MISSILE_LIFETIME = 10;
const MISSILE_LEAD_LIMIT = 0.8;
const MISSILE_FUSE_MARGIN = 0.6;
const SMOKE_LIFETIME = 1.5;
const SMOKE_SAMPLES = 192;
const FORWARD = new THREE.Vector3(0, 0, -1);
const sessions = new WeakMap();
const uiSessions = new WeakMap();
const helpGames = new WeakMap();
const inputGames = new WeakMap();
const configuredHints = new WeakSet();
const airborne = enemy => enemy.alive && ['heli', 'bossA', 'boss', 'bossE', 'bossF'].includes(enemy.type);

// Both weapons leave the underside of the helicopter, including in low flight.
// Local coordinates follow the model's scale, pitch and bank, not camera shake.
Player.prototype.getMissileLaunchPosition = function (tubeIndex = null) {
  const side = tubeIndex === null ? 0 : (tubeIndex % 2 === 0 ? -0.8 : 0.8);
  this.mesh.updateWorldMatrix(true, false);
  const origin = this.mesh.localToWorld(new THREE.Vector3(side, -1.2, 0));
  // Keep the rocket's wide tail fins clear of the street at minimum altitude.
  // Apply this after transforming either tube so banking cannot lower it underground.
  origin.y = Math.max(origin.y, this.stageConfig.groundLevel + 1);
  return origin;
};

function sessionFor(game) {
  let session = sessions.get(game);
  if (!session) {
    session = { sequence: null, projectiles: [], trails: [] };
    sessions.set(game, session);
    uiSessions.set(game.ui, session);
    helpGames.set(game.help, game);
    inputGames.set(game.input, game);
  }
  return session;
}

// Later missile patches can add lifecycle guards without duplicating the
// private projectile update loop. The returned object is owned by Patch3.
export function getPatch3Session(game) {
  return sessionFor(game);
}

function inView(enemy, camera) {
  const point = enemy.mesh.position.clone().project(camera);
  return Boolean(enemy.mesh.parent) && enemy.mesh.visible && point.z >= -1 && point.z <= 1
    && Math.abs(point.x) <= 1 && Math.abs(point.y) <= 1;
}

function disposeObject(object) {
  object.removeFromParent();
  const geometries = new Set();
  const materials = new Set();
  object.traverse(part => {
    if (part.geometry) geometries.add(part.geometry);
    if (part.material) {
      for (const material of Array.isArray(part.material) ? part.material : [part.material]) materials.add(material);
    }
  });
  geometries.forEach(geometry => geometry.dispose());
  materials.forEach(material => material.dispose());
}

const onMouseDown = Input.prototype._onMouseDown;
Input.prototype._onMouseDown = function (event) {
  if (event.button === 2) {
    event.preventDefault();
    if (!this.isPaused) {
      const game = inputGames.get(this);
      if (game && game.state !== 'playing') return;
      // Cancel pending work immediately, even before the next simulation frame.
      if (game) sessionFor(game).sequence = null;
      this.airMissileRequested = true;
    }
    return;
  }
  return onMouseDown.call(this, event);
};
const stopShooting = Input.prototype.stopShooting;
Input.prototype.stopShooting = function () {
  this.airMissileRequested = false;
  return stopShooting.call(this);
};

SoundSystem.prototype.playMissileLock = function () {
  if (!this.initialized) return;
  const start = this.ctx.currentTime;
  const oscillator = this.ctx.createOscillator();
  const gain = this.ctx.createGain();
  oscillator.type = 'sine';
  oscillator.frequency.setValueAtTime(1450, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.28, start + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.065);
  oscillator.connect(gain);
  gain.connect(this.masterGain);
  oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
  oscillator.start(start);
  oscillator.stop(start + 0.07);
};

SoundSystem.prototype.playMissileLaunch = function () {
  if (!this.initialized) return;
  const start = this.ctx.currentTime;
  const source = this.ctx.createBufferSource();
  source.buffer = this._createNoiseBuffer(0.28);
  const filter = this.ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(650, start);
  filter.frequency.exponentialRampToValueAtTime(2400, start + 0.24);
  const gain = this.ctx.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.5, start + 0.025);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.28);
  source.connect(filter);
  filter.connect(gain);
  gain.connect(this.masterGain);
  source.onended = () => { source.disconnect(); filter.disconnect(); gain.disconnect(); };
  source.start(start);
  source.stop(start + 0.28);
};

function createMissile() {
  const mesh = new THREE.Group();
  mesh.name = 'patch3-air-missile';
  const bodyMaterial = new THREE.MeshPhongMaterial({ color: 0xe8e9e4, shininess: 90 });
  const finMaterial = new THREE.MeshPhongMaterial({ color: 0x596472 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.13, 3.3, 10), bodyMaterial);
  body.rotation.x = Math.PI / 2;
  mesh.add(body);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.105, 0.65, 10), finMaterial);
  nose.rotation.x = -Math.PI / 2;
  nose.position.z = -1.975;
  mesh.add(nose);
  for (const angle of [0, Math.PI / 2]) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.035, 0.55), finMaterial);
    fin.rotation.z = angle;
    fin.position.z = 1.35;
    mesh.add(fin);
  }
  const exhaust = new THREE.Mesh(new THREE.ConeGeometry(0.19, 1.5, 8),
    new THREE.MeshBasicMaterial({ color: 0xffb64d, transparent: true, opacity: 0.9, depthWrite: false }));
  exhaust.rotation.x = Math.PI / 2;
  exhaust.position.z = 2;
  mesh.add(exhaust);
  return mesh;
}

// A camera-facing, fading ribbon stays in world space instead of following the missile.
function createTrail(scene, origin) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SMOKE_SAMPLES * 6), 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('alpha', new THREE.BufferAttribute(new Float32Array(SMOKE_SAMPLES * 2), 1).setUsage(THREE.DynamicDrawUsage));
  const edges = new Float32Array(SMOKE_SAMPLES * 2);
  const indices = [];
  for (let i = 0; i < SMOKE_SAMPLES; i++) {
    edges[i * 2] = -1;
    edges[i * 2 + 1] = 1;
    if (i < SMOKE_SAMPLES - 1) {
      const v = i * 2;
      indices.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
    }
  }
  geometry.setAttribute('edge', new THREE.BufferAttribute(edges, 1));
  geometry.setIndex(indices);
  geometry.setDrawRange(0, 0);
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: `attribute float alpha; attribute float edge;
      varying float smokeAlpha; varying float smokeEdge;
      void main() { smokeAlpha = alpha; smokeEdge = edge;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `varying float smokeAlpha; varying float smokeEdge;
      void main() { gl_FragColor = vec4(0.82, 0.85, 0.88,
        smokeAlpha * (1.0 - smoothstep(0.15, 1.0, abs(smokeEdge)))); }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'patch3-missile-smoke';
  mesh.frustumCulled = false;
  scene.add(mesh);
  return { mesh, points: [{ position: origin.clone(), age: 0 }], emitting: true };
}

function updateTrail(trail, camera, dt) {
  trail.points.forEach(point => { point.age += dt; });
  trail.points = trail.points.filter(point => point.age < SMOKE_LIFETIME).slice(-SMOKE_SAMPLES);
  const geometry = trail.mesh.geometry;
  const positions = geometry.attributes.position;
  const alpha = geometry.attributes.alpha;
  const tangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  for (let i = 0; i < trail.points.length; i++) {
    const point = trail.points[i];
    const before = trail.points[Math.max(0, i - 1)].position;
    const after = trail.points[Math.min(trail.points.length - 1, i + 1)].position;
    tangent.subVectors(after, before).normalize();
    side.subVectors(camera.position, point.position).cross(tangent);
    if (side.lengthSq() < 0.0001) side.set(1, 0, 0);
    const cameraDistance = camera.position.distanceTo(point.position);
    side.normalize().multiplyScalar(Math.min(0.12 + point.age * 0.38, cameraDistance * 0.06));
    for (let edge = 0; edge < 2; edge++) {
      const sign = edge === 0 ? -1 : 1;
      positions.setXYZ(i * 2 + edge, point.position.x + side.x * sign,
        point.position.y + side.y * sign, point.position.z + side.z * sign);
      alpha.setX(i * 2 + edge, 0.65 * (1 - point.age / SMOKE_LIFETIME)
        * THREE.MathUtils.clamp((cameraDistance - 0.75) / 1.5, 0, 1));
    }
  }
  positions.needsUpdate = true;
  alpha.needsUpdate = true;
  geometry.setDrawRange(0, Math.max(0, trail.points.length - 1) * 6);
}

Game.prototype._fireAirMissile = function (target, index = 0) {
  const session = sessionFor(this);
  const origin = this.player.getMissileLaunchPosition(index);
  const mesh = createMissile();
  mesh.position.copy(origin);
  const targetPosition = target.mesh.getWorldPosition(new THREE.Vector3());
  mesh.quaternion.setFromUnitVectors(FORWARD, targetPosition.clone().sub(origin).normalize());
  this.scene.add(mesh);
  const trail = createTrail(this.scene, origin);
  session.trails.push(trail);
  session.projectiles.push({ mesh, target, lastTarget: targetPosition,
    targetVelocity: new THREE.Vector3(), trail, age: 0 });
  this.audio.playMissileLaunch();
  this.effects.triggerShake(0.18);
};

Game.prototype._startMissileSequence = function () {
  const session = sessionFor(this);
  session.sequence = null; // A new click always replaces unfinished locking/launching.
  if (this.state !== 'playing' || this.missileAmmo <= 0) return;
  this.camera.updateMatrixWorld(true);
  // Snapshot the visible targets for this volley; later arrivals belong to the next click.
  const targets = [...new Set(this.enemyManager.enemies)]
    .filter(enemy => airborne(enemy) && inView(enemy, this.camera));
  if (!targets.length) return;
  targets.sort((a, b) => {
    const left = a.mesh.position.clone().project(this.camera);
    const right = b.mesh.position.clone().project(this.camera);
    return left.x - right.x || right.y - left.y;
  });
  session.sequence = { targets, locked: [], lockIndex: 0, launchIndex: 0,
    launched: new Set(), phase: 'lock', elapsed: 0, nextEvent: STEP, paid: false };
};

function launchSequenceTarget(game, session, sequence, target, index) {
  if (sequence.launched.has(target) || !airborne(target)) return true;
  if (!sequence.paid && game.missileAmmo <= 0) {
    session.sequence = null;
    return false;
  }
  if (!sequence.paid) {
    sequence.paid = true;
    game.missileAmmo -= 1; // One shared ammo per entire automatic salvo.
    game.ui.updateMissileAmmo(game.missileAmmo);
  }
  // Record before launch so each target fires at most once in this salvo.
  sequence.launched.add(target);
  game._fireAirMissile(target, index);
  return true;
}

function updateSequence(game, session, dt) {
  const sequence = session.sequence;
  if (!sequence) return;
  sequence.elapsed += dt;
  while (session.sequence === sequence && sequence.elapsed + 1e-9 >= sequence.nextEvent) {
    if (sequence.phase === 'lock') {
      const target = sequence.targets[sequence.lockIndex++];
      if (airborne(target) && inView(target, game.camera)) {
        sequence.locked.push(target);
        game.audio.playMissileLock();
      }
      if (sequence.lockIndex < sequence.targets.length) {
        sequence.nextEvent += STEP;
        continue;
      }
      // Automatically fire the first missile as soon as all targets are processed.
      // Locked targets stay in this queue even if they leave the viewport.
      sequence.phase = 'launch';
    }
    // Targets killed during locking/launching never waste a shot or retarget ground units.
    while (sequence.launchIndex < sequence.locked.length
      && (!airborne(sequence.locked[sequence.launchIndex]) || sequence.launched.has(sequence.locked[sequence.launchIndex]))) {
      sequence.launchIndex++;
    }
    if (sequence.launchIndex >= sequence.locked.length || (!sequence.paid && game.missileAmmo <= 0)) {
      session.sequence = null;
      break;
    }
    const index = sequence.launchIndex++;
    if (!launchSequenceTarget(game, session, sequence, sequence.locked[index], index)) break;
    if (sequence.launchIndex === sequence.locked.length) {
      session.sequence = null;
      break;
    }
    sequence.nextEvent += STEP;
  }
}

function interceptPoint(origin, target, velocity) {
  const relative = target.clone().sub(origin);
  const a = velocity.lengthSq() - MISSILE_SPEED ** 2;
  const b = 2 * relative.dot(velocity);
  const c = relative.lengthSq();
  const discriminant = b * b - 4 * a * c;
  const time = discriminant >= 0 && Math.abs(a) > 0.001
    ? (-b - Math.sqrt(discriminant)) / (2 * a) : 0;
  return target.clone().addScaledVector(velocity, THREE.MathUtils.clamp(time, 0, MISSILE_LEAD_LIMIT));
}

function updateProjectiles(game, session, dt) {
  for (let i = session.projectiles.length - 1; i >= 0; i--) {
    const missile = session.projectiles[i];
    missile.age += dt;
    const targetActive = airborne(missile.target) && game.enemyManager.enemies.includes(missile.target);
    if (targetActive) {
      const position = missile.target.mesh.getWorldPosition(new THREE.Vector3());
      if (dt > 0) {
        // Smooth velocity noise, never steering. Clamp teleports so they cannot
        // send the seeker toward an arbitrarily distant predicted position.
        const velocity = position.clone().sub(missile.lastTarget).divideScalar(dt).clampLength(0, 100);
        missile.targetVelocity.lerp(velocity, 1 - Math.exp(-24 * dt));
      }
      missile.lastTarget.copy(position);
    }
    const previous = missile.mesh.position.clone();
    const aim = targetActive ? interceptPoint(previous, missile.lastTarget, missile.targetVelocity)
      : missile.lastTarget.clone();
    const offset = aim.sub(previous);
    const distance = offset.length();
    // Unlimited turn response: follow a changed intercept direction on this frame.
    const direction = offset.normalize();
    const travel = Math.min(MISSILE_SPEED * dt, distance);
    const ray = new THREE.Raycaster(previous, direction, 0, travel);
    // Recenter a private hit sphere on the actual target transform. A stale
    // enemy bounding sphere must not make an arriving missile explode harmlessly.
    const hitSphere = targetActive
      ? new THREE.Sphere(missile.lastTarget, missile.target.boundingSphere.radius + MISSILE_FUSE_MARGIN) : null;
    let targetPoint = hitSphere
      ? (hitSphere.containsPoint(previous) ? previous.clone()
        : ray.ray.intersectSphere(hitSphere, new THREE.Vector3())) : null;
    if (targetPoint && targetPoint.distanceTo(previous) > travel) targetPoint = null;
    // Obstacles stop missiles, but air missiles never damage ground enemies or scenery.
    const obstacle = ray.intersectObjects(game.stage.buildings, false)[0];
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -game.stageConfig.groundLevel);
    const groundPoint = direction.y < 0 ? ray.ray.intersectPlane(plane, new THREE.Vector3()) : null;
    const groundHit = groundPoint && groundPoint.distanceTo(previous) <= travel ? groundPoint : null;
    const impacts = [targetPoint, obstacle?.point, groundHit].filter(Boolean)
      .sort((a, b) => a.distanceToSquared(previous) - b.distanceToSquared(previous));
    const nextPosition = previous.clone().addScaledVector(direction, travel);
    const impact = impacts[0] || ((!targetActive && distance <= travel) || missile.age >= MISSILE_LIFETIME ? nextPosition : null);
    missile.mesh.position.copy(impact || nextPosition);
    if (direction.lengthSq()) missile.mesh.quaternion.setFromUnitVectors(FORWARD, direction);
    missile.trail.points.push({ position: missile.mesh.position.clone(), age: 0 });
    if (!impact) continue;
    const hitTarget = targetActive && impact === targetPoint;
    if (hitTarget) {
      const score = missile.target.takeDamage(CONFIG.missile.damage, { destructionEffects: false });
      if (!missile.target.alive) {
        game.player.addScore(score);
        game.effects.createBossDeathExplosions(missile.target);
        game._recordKillStreakKill(missile.target.mesh.position.clone());
      }
    } else if (targetActive) {
      game._onAirMissileMiss?.(missile.target, missile);
    }
    game.effects.createExplosion(impact, 0.9, { simple: true });
    game.audio.playExplosion();
    missile.trail.emitting = false;
    disposeObject(missile.mesh);
    session.projectiles.splice(i, 1);
  }
  for (let i = session.trails.length - 1; i >= 0; i--) {
    const trail = session.trails[i];
    updateTrail(trail, game.camera, dt);
    if (!trail.emitting && trail.points.length === 0) {
      disposeObject(trail.mesh);
      session.trails.splice(i, 1);
    }
  }
}

const fireRocket = Game.prototype._fireMissile;
Game.prototype._fireRocket = function () {
  const count = this.missiles.length;
  fireRocket.call(this);
  if (this.missiles.length > count) {
    this.missiles.at(-1).weapon = 'rocket';
    this.missiles.at(-1).mesh.name = 'patch3-rocket';
  }
};
Game.prototype._fireMissile = function () { return this._fireRocket(); };

const updateMissiles = Game.prototype._updateMissiles;
Game.prototype._updateMissiles = function (dt) {
  updateMissiles.call(this, dt);
  if (this.state !== 'playing') return;
  const session = sessionFor(this);
  if (this.input.airMissileRequested) {
    this.input.airMissileRequested = false;
    this._startMissileSequence();
  }
  // Existing flights advance before new launches, so a new missile starts at its tube.
  updateProjectiles(this, session, dt);
  updateSequence(this, session, dt);
};

const clearMissiles = Game.prototype._clearMissiles;
Game.prototype._clearMissiles = function () {
  const session = sessions.get(this);
  if (session) {
    session.projectiles.forEach(missile => disposeObject(missile.mesh));
    session.trails.forEach(trail => disposeObject(trail.mesh));
    session.sequence = null;
    session.projectiles = [];
    session.trails = [];
    for (const marker of this.ui.markers.values()) marker.classList.remove('patch3-locked');
  }
  this.input.airMissileRequested = false;
  return clearMissiles.call(this);
};
const showResults = Game.prototype._showResults;
Game.prototype._showResults = function (...args) {
  this._clearMissiles();
  return showResults.apply(this, args);
};

const updateMarkers = UI.prototype.updateMarkers;
UI.prototype.updateMarkers = function (enemies, camera, enabled = () => true) {
  updateMarkers.call(this, enemies, camera, enemy => airborne(enemy) || enabled(enemy));
  const session = uiSessions.get(this);
  const locked = new Set(session?.sequence?.locked || []);
  // A fresh sequence displays its own red-to-yellow progress, not old flights' locks.
  if (!session?.sequence) session?.projectiles.forEach(missile => locked.add(missile.target));
  for (const [enemy, marker] of this.markers) {
    marker.classList.toggle('patch3-locked', airborne(enemy) && locked.has(enemy));
  }
};

Help.prototype.usesSharedAmmo = true;
UI.prototype.usesSharedAmmo = true;
const updateHelp = Help.prototype.update;
Help.prototype.update = function (...args) {
  const result = updateHelp.apply(this, args);
  for (const hint of this.hints) {
    if (hint.element.classList.contains('help-missile-click') && !configuredHints.has(hint.element)) {
      // The original hint stops mouse propagation; explicitly route its right button too.
      hint.element.addEventListener('mousedown', event => {
        if (event.button === 2) helpGames.get(this)?.input._onMouseDown(event);
      });
      configuredHints.add(hint.element);
    }
  }
  return result;
};

const style = document.createElement('style');
style.dataset.patch = 'Patch3';
style.textContent = `.enemy-marker.patch3-locked { border-color: #ffe600;
  box-shadow: 0 0 12px #ffe600, inset 0 0 10px #ffe600; }
  .enemy-marker.patch3-locked .enemy-marker__core { border-color: #ffe600; }`;
document.head.appendChild(style);
for (const hint of document.querySelectorAll('.controls-hint')) {
  const lines = ['aim', 'rocket', 'missile', 'ammo', 'pause'].map(key => {
    const line = document.createElement('span');
    line.dataset.i18n = `patch.controls.${key}`;
    localizeElement(line);
    return line;
  });
  hint.replaceChildren(...lines.flatMap((line, index) => index ? [document.createElement('br'), line] : [line]));
}
