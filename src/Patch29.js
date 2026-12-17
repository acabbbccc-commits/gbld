import * as THREE from 'three';
import { Game } from './Game.js';
import { Player } from './Player.js';
import { Enemy } from './Enemy.js';
import { EnemyManager } from './EnemyManager.js';

// Rollback: remove the Patch29 import from main.js and rebuild/reload.
export const BOSS_ROUTE_HELIS = {
  waveDistance: 24, waveSize: 4, aheadDistance: 24,
  maxEnemies: 32, retireBehindDistance: 90,
};
const states = new WeakMap();
let frame = null;

const updateGame = Game.prototype._update;
Game.prototype._update = function (...args) {
  const previous = frame;
  frame = { game: this, rail: null };
  try { return updateGame.apply(this, args); }
  finally { frame = previous; }
};

// Chase patches temporarily replace the public 100% progress with the real
// boss rail only inside Player.update. Its first rail sample is the player,
// while later samples belong to the camera/look-ahead and must be ignored.
const getRailPoint = Player.prototype._getRailPoint;
Player.prototype._getRailPoint = function (stage, progress) {
  if (frame?.game.player === this && !frame.rail) {
    frame.rail = { stage, curve: stage.curve, progress,
      length: stage.config.totalLength };
  }
  return getRailPoint.call(this, stage, progress);
};

function removeHelis(manager, predicate = () => true) {
  const removed = new Set(manager.enemies.filter(enemy => enemy.patch29Heli && predicate(enemy)));
  for (const enemy of removed) enemy.dispose();
  for (const name of ['enemies', 'routeEnemies', 'engagementEnemies']) {
    manager[name] = manager[name].filter(enemy => !removed.has(enemy));
  }
}

function clearLeg(manager) {
  removeHelis(manager);
  for (let i = manager.enemyProjectiles.length - 1; i >= 0; i--) {
    const projectile = manager.enemyProjectiles[i];
    if (!projectile.patch29Heli) continue;
    manager.scene.remove(projectile.mesh);
    projectile.mesh.material.dispose();
    manager.enemyProjectiles.splice(i, 1);
  }
}

function spawnWave(manager, game, rail) {
  if (manager.spawnMode === 'no-heli-easy') return;
  const options = BOSS_ROUTE_HELIS;
  let count = manager.enemies.filter(enemy => enemy.patch29Heli).length;
  for (let slot = 0; slot < options.waveSize && count < options.maxEnemies; slot++) {
    const progress = rail.progress + (options.aheadDistance + Math.floor(slot / 2) * 10) / rail.length;
    if (progress >= 1) continue;
    const point = rail.curve.getPointAt(progress);
    const tangent = rail.curve.getTangentAt(progress);
    const side = new THREE.Vector3(tangent.z, 0, -tangent.x).normalize();
    const height = Math.max((manager.stageConfig.groundLevel || 0) + manager._getHeliSpawnHeight(), point.y + 6);
    let position = null;
    // Keep the formation on the rail corridor and try narrower slots at bends.
    for (const width of [7, 4, 0]) {
      const candidate = point.clone().addScaledVector(side, (slot % 2 ? -1 : 1) * width).setY(height);
      if (game.stage.isInsideBuilding?.(candidate.x, candidate.z, 2)) continue;
      if (game.stage.hasClearSpawnLine && !game.stage.hasClearSpawnLine(game.player.mesh.position, candidate)) continue;
      position = candidate;
      break;
    }
    if (!position) continue;
    const enemy = new Enemy(manager.scene, 'heli', position, manager.difficulty, manager.stageConfig);
    enemy.stage = game.stage;
    enemy.isRouteEnemy = true;
    enemy.encounterIndex = -1;
    enemy.patch29Heli = true;
    enemy.patch29Progress = progress;
    // Retain the ordinary rotors, aiming, attacks, damage and wreck behavior.
    // The world-space spawn anchor never follows either combatant.
    enemy.moveAmplitude = 0;
    enemy.speed = 0;
    enemy.mesh.rotation.y = Math.atan2(-tangent.x, -tangent.z);
    enemy.onDestroyed = destroyed => manager.recordDestroyed(destroyed.type);
    manager.enemies.push(enemy);
    manager.routeEnemies.push(enemy);
    manager.spawnHistory.push({ type: 'heli', position: position.clone(), spawnProgress: progress,
      encounterIndex: -1, isRouteEnemy: true, patch29Heli: true, timestamp: Date.now() });
    count++;
  }
}

function updateSpawns(manager, game, rail, dt) {
  if (!(dt > 0)) return;
  const bossAlive = manager.enemies.some(enemy => enemy.alive && /^boss[A-F]$/.test(enemy.type)
    && !enemy.isRouteEnemy && enemy.encounterIndex >= manager.stageConfig.engagements.length);
  if (!bossAlive) {
    if (states.has(manager)) { clearLeg(manager); states.delete(manager); }
    return;
  }
  // The frame that starts the final battle still samples the outgoing city rail.
  if (!rail || rail.curve === game.stage.curve || !(rail.length > 0)) return;
  let state = states.get(manager);
  if (!state || state.curve !== rail.curve) {
    clearLeg(manager);
    state = { curve: rail.curve, progress: 0, nextDistance: 0, arrived: false };
    states.set(manager, state);
  }
  // Arrival clears the entire old leg immediately, before the next reversal.
  if (rail.progress >= 1) {
    if (!state.arrived) clearLeg(manager);
    state.arrived = true;
    return;
  }
  const moving = rail.progress > state.progress + 1e-9;
  state.progress = rail.progress;
  if (!moving || state.arrived) return;
  removeHelis(manager, enemy => (rail.progress - enemy.patch29Progress) * rail.length > BOSS_ROUTE_HELIS.retireBehindDistance);
  const distance = rail.progress * rail.length;
  if (distance < state.nextDistance) return;
  spawnWave(manager, game, rail);
  state.nextDistance = distance + BOSS_ROUTE_HELIS.waveDistance;
}

const updateManager = EnemyManager.prototype.update;
EnemyManager.prototype.update = function (dt, ...args) {
  const context = frame?.game.enemyManager === this ? frame : null;
  if (context) updateSpawns(this, context.game, context.rail, dt);
  const result = updateManager.call(this, dt, ...args);
  if (context && states.has(this)) {
    // Patch22 can emit delayed shots through its captured projectile factory.
    // Tag after the full AI update so those shots are included as well. During
    // the final chase the optional route enemies are exclusively these helis.
    for (const projectile of this.enemyProjectiles) {
      if (projectile.ownerEncounter !== -1) continue;
      projectile.patch29Heli = true;
      // Keep city-section cleanup from deleting their shots in the same frame.
      projectile.ownerEncounter = this.currentSection;
    }
  }
  return result;
};

const resetManager = EnemyManager.prototype.reset;
EnemyManager.prototype.reset = function (...args) {
  states.delete(this);
  return resetManager.apply(this, args);
};
