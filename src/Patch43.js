// Patch43: expire air missiles that lose their target and keep flying away.
//
// Patch3 already owns target steering and collision resolution. This patch
// observes the same projectile records and removes only still-active air
// missiles after a bounded lifetime or cumulative flight distance. A normal
// target/building/ground hit is resolved by Patch3 first and is left intact.
import * as THREE from 'three';
import { Game } from './Game.js';
import { getPatch3Session } from './Patch3.js';

const AIR_MISSILE_LIFETIME = 6;
const AIR_MISSILE_MAX_DISTANCE = 600;
const AIR_MISSILE_EXPLOSION_SIZE = 0.9;

function disposeObject(object) {
  object.removeFromParent();
  const geometries = new Set();
  const materials = new Set();
  object.traverse(part => {
    if (part.geometry) geometries.add(part.geometry);
    if (part.material) {
      for (const material of Array.isArray(part.material) ? part.material : [part.material]) {
        materials.add(material);
      }
    }
  });
  geometries.forEach(geometry => geometry.dispose());
  materials.forEach(material => material.dispose());
}

function isAirProjectile(projectile) {
  return projectile?.mesh?.name === 'patch3-air-missile';
}

function getState(projectile) {
  if (!projectile.patch43Lifetime) {
    projectile.patch43Lifetime = {
      origin: projectile.mesh.position.clone(),
      previous: projectile.mesh.position.clone(),
      age: 0,
      distance: 0,
    };
  }
  return projectile.patch43Lifetime;
}

function markNewAirMissile(game) {
  const session = getPatch3Session(game);
  const projectile = session.projectiles.at(-1);
  if (isAirProjectile(projectile)) getState(projectile);
}

function expireProjectile(game, session, projectile, position) {
  const index = session.projectiles.indexOf(projectile);
  if (index < 0) return;
  game._onAirMissileMiss?.(projectile.target, projectile);
  projectile.trail.emitting = false;
  projectile.mesh.position.copy(position);
  disposeObject(projectile.mesh);
  session.projectiles.splice(index, 1);
  game.effects.createExplosion(position, AIR_MISSILE_EXPLOSION_SIZE, { simple: true });
  game.audio.playExplosion();
}

function expireOverdueProjectiles(game, before, dt) {
  const session = getPatch3Session(game);
  for (const projectile of [...session.projectiles]) {
    if (!isAirProjectile(projectile)) continue;
    const state = getState(projectile);
    const snapshot = before.get(projectile);
    const previous = snapshot?.position || state.previous;
    const current = projectile.mesh.position.clone();
    const segment = current.clone().sub(previous);
    const segmentLength = segment.length();
    const ageBefore = state.age;
    const distanceBefore = state.distance;
    const elapsed = snapshot?.dt ?? dt;
    state.age += Math.max(0, Number(elapsed) || 0);
    state.distance += segmentLength;
    state.previous.copy(current);

    const lifetimeFraction = state.age >= AIR_MISSILE_LIFETIME && elapsed > 0
      ? THREE.MathUtils.clamp((AIR_MISSILE_LIFETIME - ageBefore) / elapsed, 0, 1) : null;
    const distanceFraction = state.distance >= AIR_MISSILE_MAX_DISTANCE && segmentLength > 0
      ? THREE.MathUtils.clamp((AIR_MISSILE_MAX_DISTANCE - distanceBefore) / segmentLength, 0, 1) : null;
    const fractions = [lifetimeFraction, distanceFraction].filter(value => value !== null);
    if (!fractions.length) continue;
    const fraction = Math.min(...fractions);
    const impact = previous.clone().addScaledVector(segment, fraction);
    expireProjectile(game, session, projectile, impact);
  }
}

const fireAirMissile = Game.prototype._fireAirMissile;
Game.prototype._fireAirMissile = function (...args) {
  const result = fireAirMissile.apply(this, args);
  markNewAirMissile(this);
  return result;
};

const updateMissiles = Game.prototype._updateMissiles;
Game.prototype._updateMissiles = function (dt) {
  const before = new Map();
  const session = getPatch3Session(this);
  for (const projectile of session.projectiles) {
    if (!isAirProjectile(projectile)) continue;
    const state = getState(projectile);
    before.set(projectile, {
      position: projectile.mesh.position.clone(),
      dt,
    });
    // Keep the prior position in sync even during a zero-length update.
    state.previous.copy(projectile.mesh.position);
  }
  updateMissiles.call(this, dt);
  if (this.state !== 'playing') return;
  expireOverdueProjectiles(this, before, dt);
};

if (typeof window !== 'undefined') {
  window.PATCH43_AIR_MISSILE_LIFETIME = Object.freeze({
    lifetime: AIR_MISSILE_LIFETIME,
    maxDistance: AIR_MISSILE_MAX_DISTANCE,
  });
}
