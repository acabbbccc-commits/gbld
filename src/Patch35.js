// Patch35: replace every regular infantry spawn with a regular tank.
//
// The replacement happens at the EnemyManager boundary so the existing tank
// constructor, combat rules, markers, score and wreck handling remain the
// single source of truth. Remove this module's import from main.js to restore
// the previous infantry roster.
import { Enemy } from './Enemy.js';
import { EnemyManager } from './EnemyManager.js';

const INFANTRY_TYPE = 'ground';
const TANK_TYPE = 'tank';

function expandComposition(encounter) {
  const composition = encounter.composition || [encounter.type || INFANTRY_TYPE];
  const count = Math.max(0, Math.trunc(encounter.count || composition.length));
  return Array.from({ length: count }, (_, index) => composition[index % composition.length]);
}

function replaceInfantryInEncounter(encounter, suppressInfantry) {
  const types = expandComposition(encounter);
  const replacedTypes = types
    .filter(type => !(suppressInfantry && type === INFANTRY_TYPE))
    .map(type => type === INFANTRY_TYPE ? TANK_TYPE : type);
  const originalType = encounter.type || (encounter.composition ? 'mixed' : INFANTRY_TYPE);
  return {
    ...encounter,
    type: originalType === INFANTRY_TYPE ? TANK_TYPE : originalType,
    composition: replacedTypes,
    count: replacedTypes.length,
  };
}

function replaceDirectInfantry(manager, targetList, beforeEnemies) {
  const added = manager.enemies.filter(enemy =>
    !beforeEnemies.has(enemy) && enemy.type === INFANTRY_TYPE && targetList.includes(enemy)
  );

  for (const infantry of added) {
    const position = infantry.mesh.position.clone();
    const history = [...manager.spawnHistory].reverse().find(entry =>
      entry.type === INFANTRY_TYPE && entry.encounterIndex === infantry.encounterIndex &&
      entry.position?.distanceTo(position) < 0.001
    );
    if (history) {
      history.type = TANK_TYPE;
      history.patch35ReplacedInfantry = true;
    }
    const tank = new Enemy(manager.scene, TANK_TYPE, position,
      manager.difficulty, infantry.stageConfig || manager.stageConfig);
    tank.stage = infantry.stage;
    tank.encounterIndex = infantry.encounterIndex;
    tank.isRouteEnemy = infantry.isRouteEnemy;
    tank.isPassive = infantry.isPassive;
    tank.onDestroyed = infantry.onDestroyed;
    tank.patch35ReplacedInfantry = true;
    tank.patch35OriginalType = INFANTRY_TYPE;

    // Patch19 pins ship crew to a local deck coordinate. Keep that relation
    // while giving the replacement the normal tank behavior and hit box.
    if (infantry.patch19Platform) {
      tank.patch19Platform = {
        position: infantry.patch19Platform.position.clone(),
        host: infantry.patch19Platform.host,
      };
      tank.speed = 0;
      tank.moveAmplitude = 0;
      tank.groundLevel = infantry.groundLevel;
      tank.basePosition.copy(infantry.basePosition);
      const host = infantry.patch19Platform.host;
      const crewIndex = host?.patch19Ship?.crew?.indexOf(infantry) ?? -1;
      if (crewIndex >= 0) host.patch19Ship.crew[crewIndex] = tank;
    }

    const managerIndex = manager.enemies.indexOf(infantry);
    if (managerIndex >= 0) manager.enemies[managerIndex] = tank;
    const targetIndex = targetList.indexOf(infantry);
    if (targetIndex >= 0) targetList[targetIndex] = tank;
    infantry.dispose();
  }
}

const spawnEncounter = EnemyManager.prototype._spawnEncounter;
EnemyManager.prototype._spawnEncounter = function (encounter, ...args) {
  const beforeEnemies = new Set(this.enemies);
  const suppressInfantry = this.spawnMode === 'no-infantry-easy';
  const replaced = replaceInfantryInEncounter(encounter, suppressInfantry);
  const targetList = args[3] || this.engagementEnemies;
  const result = spawnEncounter.call(this, replaced, ...args);
  replaceDirectInfantry(this, targetList, beforeEnemies);
  return result;
};

if (typeof window !== 'undefined') window.PATCH35_INFANTRY_REPLACEMENT = true;
