// Patch37: reduce each infantry patrol group from 18 to 2 enemies and add
// one helicopter above each patrol location.
//
// The base route data expands a four-infantry patrol by 4.5, producing 18
// enemies. Keep the base route data unchanged and adjust only patrol encounters
// at the EnemyManager boundary so this patch also applies to the later infantry
// to tank replacement and route-tank spreading patches. The helicopters are
// repositioned over the patrol enemies after their normal spawn checks.
import { EnemyManager } from './EnemyManager.js';

const PATROL_COUNT = 2;
const PATROL_HELICOPTER_COUNT = 1;

function isPatrolGroundEnemy(enemy) {
  return enemy?.isRouteEnemy && !enemy.markedForRemoval &&
    (enemy.type === 'ground' || enemy.type === 'tank');
}

function alignHelicoptersAbovePatrol(manager, targetList, beforeEnemies, patrolEnemies) {
  const helicopters = targetList.filter(enemy =>
    !beforeEnemies.has(enemy) && enemy.isRouteEnemy && enemy.type === 'heli'
  );
  if (!helicopters.length || !patrolEnemies.length) return;

  for (const [index, helicopter] of helicopters.entries()) {
    const anchor = patrolEnemies[index % patrolEnemies.length];
    const previous = helicopter.mesh.position.clone();
    helicopter.mesh.position.x = anchor.mesh.position.x;
    helicopter.mesh.position.z = anchor.mesh.position.z;
    helicopter.basePosition.copy(helicopter.mesh.position);
    helicopter.boundingSphere.center.copy(helicopter.mesh.position);

    const history = [...manager.spawnHistory].reverse().find(entry =>
      entry.type === 'heli' && entry.isRouteEnemy && entry.position?.distanceTo(previous) < 0.001
    );
    if (history) history.position.copy(helicopter.mesh.position);
  }
}

const spawnEncounter = EnemyManager.prototype._spawnEncounter;
EnemyManager.prototype._spawnEncounter = function (encounter, ...args) {
  const patrol = encounter?.infantryPatrol === true;
  const adjusted = patrol
    ? { ...encounter, count: PATROL_COUNT }
    : encounter;
  const targetList = args[3] || this.engagementEnemies;
  const isRouteEnemy = args[4] === true;
  const beforeEnemies = patrol && isRouteEnemy ? new Set(this.enemies) : null;
  const result = spawnEncounter.call(this, adjusted, ...args);

  if (patrol && isRouteEnemy) {
    const patrolEnemies = targetList.filter(enemy =>
      beforeEnemies && !beforeEnemies.has(enemy) && isPatrolGroundEnemy(enemy)
    );
    const helicopterEncounter = {
      t: encounter.t,
      type: 'heli',
      composition: ['heli'],
      count: PATROL_HELICOPTER_COUNT,
      spread: encounter.spread,
      routePatrolHelicopters: true,
    };
    spawnEncounter.call(this, helicopterEncounter, ...args);
    alignHelicoptersAbovePatrol(this, targetList, beforeEnemies, patrolEnemies);
  }

  return result;
};

if (typeof window !== 'undefined') {
  window.PATCH37_ROUTE_PATROL_COUNT = PATROL_COUNT;
  window.PATCH37_ROUTE_PATROL_HELICOPTER_COUNT = PATROL_HELICOPTER_COUNT;
}
