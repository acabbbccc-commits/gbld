// Patch36: spread route tanks across the road corridor.
//
// Patch35 turns the high-count infantry patrols into tanks. Those patrols
// still used the old narrow infantry lane set, which made the new tank wave
// look stacked in one place. Reposition only newly spawned route tanks after
// the normal visibility/building checks have completed.
import * as THREE from 'three';
import { EnemyManager } from './EnemyManager.js';

const TANK_TYPE = 'tank';
const MIN_SEPARATION = 7.5;
const FORWARD_OFFSETS = [16, 25, 34, 41, 46];
const SIDE_OFFSETS = [-18, -9, 0, 9, 18];

function hasRouteTank(encounter) {
  const composition = encounter.composition || [encounter.type || 'ground'];
  return encounter.infantryPatrol === true || composition.includes('ground') || composition.includes(TANK_TYPE);
}

function makeSpreadPositions(manager, stage, progress, count, playerPosition, beforeEnemies) {
  const totalLength = Number(stage.config?.totalLength || manager.stageConfig?.totalLength) || 1;
  const ground = stage.config?.groundLevel ?? manager.stageConfig?.groundLevel ?? 0;
  const origin = playerPosition?.clone() || stage.curve.getPointAt(Math.min(1, progress));
  const occupied = (manager.routeEnemies || [])
    .filter(enemy => beforeEnemies.has(enemy) && enemy.alive && !enemy.markedForRemoval && enemy.type === TANK_TYPE)
    .map(enemy => enemy.mesh.position);
  const positions = [];
  const maxDistance = Math.min(48, Number(manager.stageConfig?.maxSpawnDistance) || 48);

  for (const forward of FORWARD_OFFSETS) {
    const sample = Math.min(.99, Math.max(0, progress + forward / totalLength));
    const point = stage.curve.getPointAt(sample);
    const tangent = stage.curve.getTangentAt(sample).setY(0);
    if (tangent.lengthSq() < 1e-8) continue;
    tangent.normalize();
    const side = new THREE.Vector3(-tangent.z, 0, tangent.x);

    for (const lateral of SIDE_OFFSETS) {
      const candidate = point.clone().addScaledVector(side, lateral);
      candidate.y = ground + .2;
      if (candidate.distanceTo(origin) > maxDistance) continue;
      if (stage.isInsideBuilding?.(candidate.x, candidate.z, 2.2)) continue;
      if (occupied.some(other => other.distanceTo(candidate) < MIN_SEPARATION)) continue;
      if (positions.some(other => other.distanceTo(candidate) < MIN_SEPARATION)) continue;
      positions.push(candidate);
      if (positions.length >= count) return positions;
    }
  }
  return positions;
}

function spreadRouteTanks(manager, stage, progress, targetList, beforeEnemies, playerPosition) {
  const added = targetList.filter(enemy =>
    !beforeEnemies.has(enemy) && enemy.type === TANK_TYPE && enemy.isRouteEnemy &&
    !enemy.patch19Ship && !enemy.patch19Platform
  );
  if (!added.length) return;

  const positions = makeSpreadPositions(manager, stage, progress, added.length, playerPosition, beforeEnemies);
  for (const [index, enemy] of added.entries()) {
    const position = positions[index];
    if (!position) continue;
    const previous = enemy.mesh.position.clone();
    enemy.mesh.position.copy(position);
    enemy.basePosition.copy(position);
    enemy.groundLevel = position.y;
    enemy.boundingSphere.center.copy(position);

    const history = [...manager.spawnHistory].reverse().find(entry =>
      entry.type === TANK_TYPE && entry.isRouteEnemy && entry.position?.distanceTo(previous) < 0.001
    );
    if (history) history.position.copy(position);
  }
}

const spawnEncounter = EnemyManager.prototype._spawnEncounter;
EnemyManager.prototype._spawnEncounter = function (
  encounter, progress, stage, encounterIndex, targetList = this.engagementEnemies,
  isRouteEnemy = false, playerPosition = null
) {
  const beforeEnemies = new Set(this.enemies);
  const result = spawnEncounter.call(this, encounter, progress, stage, encounterIndex,
    targetList, isRouteEnemy, playerPosition);
  if (isRouteEnemy && hasRouteTank(encounter)) {
    spreadRouteTanks(this, stage, progress, targetList, beforeEnemies, playerPosition);
  }
  return result;
};

if (typeof window !== 'undefined') window.PATCH36_ROUTE_TANK_SPREAD = true;
