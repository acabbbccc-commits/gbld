// Tracks the boss enemy while the normal stage continues.
export class BossController {
  constructor(enemyManager) {
    this.enemyManager = enemyManager;
    this.enemy = null;
  }

  reset() {
    this.enemy = null;
  }

  startEncounter(stage, encounterSelector = encounter => this.isBossEncounter(encounter) && !encounter.difficulties) {
    const manager = this.enemyManager;
    const bossIndex = manager.stageConfig.engagements.findIndex(encounter => encounterSelector(encounter));
    if (bossIndex < 0) return false;
    const bossProgress = manager.stageConfig.engagements[bossIndex].t;
    manager._prepareBossEncounter();
    manager.stageConfig.engagements.forEach((encounter, index) => {
      if (encounter.t < bossProgress) {
        manager.spawnedEncounters.add(index);
        manager.completedEncounters.add(index);
      }
    });
    manager.stageConfig.routeEnemies.forEach((group, index) => {
      if (group.t < bossProgress) manager.spawnedRouteGroups.add(index);
    });
    manager.spawnedEncounters.add(bossIndex);
    manager.currentSection = bossIndex;
    manager.encounterIndex = bossIndex;
    manager.completedEncounters.delete(bossIndex);
    manager.activeRequireClear = true;
    manager.encounterTimer = 0;
    manager._spawnEncounter(manager.stageConfig.engagements[bossIndex], manager.stageConfig.engagements[bossIndex].t, stage, bossIndex);
    this.enemy = manager.engagementEnemies.find(enemy => enemy.encounterIndex === bossIndex) || null;
    return Boolean(this.enemy);
  }

  isBossEncounter(encounter) {
    const bossTypes = ['boss', 'bossA', 'bossB', 'bossC', 'bossD', 'bossE', 'bossF'];
    return bossTypes.includes(encounter?.type) || encounter?.composition?.some(type => bossTypes.includes(type)) === true;
  }

  getEncounterTimeout(encounter, defaultTimeout) {
    return this.isBossEncounter(encounter) ? null : defaultTimeout;
  }

  getEnemy() {
    return this.enemy;
  }

  getLivingEnemy() {
    const boss = this.getEnemy();
    return boss?.alive ? boss : null;
  }

}
