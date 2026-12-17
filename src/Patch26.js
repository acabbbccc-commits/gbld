import * as THREE from 'three';
import { EnemyManager } from './EnemyManager.js';

// Place destructible scenery when the actual encounter enemies appear, after
// all spawn overrides have selected their final positions and ground groups.
export function spawnEngagementStreetObjects(stage, enemies, encounterIndex) {
  if (stage.mode === 'no-object-easy') return;
  if (stage.config.stageFeatures?.streetDestruction === false) return;
  stage.engagementStreetObjectEncounters ??= new Set();
  if (stage.engagementStreetObjectEncounters.has(encounterIndex)) return;
  const ground = stage.config.groundLevel || 0;
  const anchors = new Map();
  for (const enemy of enemies) {
    if (!enemy.alive || enemy.mesh.position.y > ground + 4) continue;
    const key = enemy.patch1Field || 'group';
    if (!anchors.has(key)) anchors.set(key, enemy.mesh.position);
  }
  if (!anchors.size) return;
  stage.engagementStreetObjectEncounters.add(encounterIndex);
  const types = ['car', 'tree', 'streetlight', 'trafficLight'];
  const propsPerGroup = 6;
  for (const anchor of anchors.values()) {
    let placed = 0;
    for (let slot = 0; slot < 24 && placed < propsPerGroup; slot++) {
      const angle = slot * Math.PI / 4;
      const radius = 4 + Math.floor(slot / 8) * 2;
      const position = new THREE.Vector3(anchor.x + Math.cos(angle) * radius,
        ground, anchor.z + Math.sin(angle) * radius);
      if (stage.isInsideBuilding(position.x, position.z, 1.8)) continue;
      if (enemies.some(enemy => enemy.alive && enemy.mesh.position.y <= ground + 4 &&
        Math.hypot(position.x - enemy.mesh.position.x, position.z - enemy.mesh.position.z) < 3)) continue;
      if (stage.destructibles.some(prop => prop.hp > 0 &&
        Math.hypot(position.x - prop.group.position.x, position.z - prop.group.position.z) < 3)) continue;
      const type = types[placed % types.length];
      if (type === 'tree') stage._createTree(position.x, position.z);
      else stage._createStreetProp(position.x, position.z, type);
      const prop = stage.destructibles.at(-1);
      prop.engagementIndex = encounterIndex;
      prop.group.rotation.y = angle;
      placed++;
    }
  }
}

const spawnEncounter = EnemyManager.prototype._spawnEncounter;
EnemyManager.prototype._spawnEncounter = function (encounter, progress, stage, index,
  list = this.engagementEnemies, route = false, playerPosition = null) {
  const start = list.length;
  const result = spawnEncounter.call(this, encounter, progress, stage, index, list, route, playerPosition);
  if (!route) spawnEngagementStreetObjects(stage, list.slice(start), index);
  return result;
};
