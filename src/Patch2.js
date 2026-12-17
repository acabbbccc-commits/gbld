import * as THREE from 'three';
import { Game } from './Game.js';
import { Player } from './Player.js';
import { EnemyManager } from './EnemyManager.js';
import { Enemy } from './Enemy.js';
import { Help } from './Help.js';
import { SpiderTank2 } from '../make_tank_glb/spider_tank2.js';
import { CONFIG } from './config.js';

// Rollback: remove the Patch2 import in main.js, then rebuild/reload.
// All overrides are installed here; stage definitions and Patch1 remain untouched.
const CHASE_GAP = 36;
const BOSS_SPEED_RATIO = 0.8;
const ENRAGED_INTERVAL_RATIO = 0.25;
const sessions = new WeakMap();
const players = new WeakMap();
const managers = new WeakMap();
const clamp = value => THREE.MathUtils.clamp(value, 0, 1);

// Optional route extension. Without a registration, Patch2 keeps its original
// return chase. Patch10 registers here without duplicating the boss combat code.
let chaseExtension = null;
export function registerBossChaseExtension(extension) {
  chaseExtension = extension;
}

function finalBossIndexes(manager) {
  return manager.stageConfig.engagements.flatMap((encounter, index) =>
    manager.bossController.isBossEncounter(encounter) && !encounter.difficulties ? [index] : []);
}

function startBoss(game, session) {
  const manager = game.enemyManager;
  manager._prepareBossEncounter();
  for (const enemy of manager.engagementEnemies) enemy.dispose();
  manager.engagementEnemies = [];
  manager.enemies = [];
  const encounters = manager.stageConfig.engagements;
  chaseExtension?.prepare(game, session);
  const position = (session.chaseStage || game.stage).curve.getPointAt(session.bossProgress ?? 1);
  position.y = game.stageConfig.groundLevel || 0;
  // Reuse the existing tank boss combat parameters without changing Enemy/config.
  const boss = new Enemy(game.scene, 'bossB', position, game.difficulty, game.stageConfig);
  boss.dispose();
  const spider = new SpiderTank2({ walkStrideLength: 8, gaitStrength: 1.6 });
  boss.mesh = spider.group;
  boss.size = CONFIG.enemy.bossC.size;
  boss.mesh.scale.setScalar(boss.size / 6);
  boss.mesh.position.copy(position);
  boss.mesh.userData.displayName = 'Boss C';
  boss.mesh.userData.turret = spider.turret;
  boss.mesh.userData.muzzles = [spider.muzzle];
  boss.type = 'bossC';
  boss.spiderTank = spider;
  boss.originalMaterials = [];
  boss.mesh.traverse(mesh => {
    if (!mesh.isMesh) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    boss.originalMaterials.push({ mesh, color: materials.map(material => material.color?.getHex()),
      emissive: materials.map(material => material.emissive?.getHex()) });
  });
  boss.mesh.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(boss.mesh);
  const hitCenterOffset = bounds.getCenter(new THREE.Vector3()).sub(position);
  boss.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());
  game.scene.add(boss.mesh);
  boss.stage = game.stage;
  boss.encounterIndex = encounters.length;
  boss.isRouteEnemy = false;
  manager.destroyedCounts.bossC = 0;
  boss.onDestroyed = enemy => {
    manager.recordDestroyed(enemy.type);
    game.effects?.createBossDeathExplosions(enemy);
  };
  boss.moveAmplitude = 0;
  boss.speed = 0; // Patch2 owns route movement, including the tank boss.
  session.boss = boss;
  session.bossProgress ??= 1;
  session.attackInterval = boss.getConfiguredAttackInterval?.() ?? boss.attackInterval;
  session.phase = 'chase';
  manager.bossController.enemy = boss;
  manager.engagementEnemies.push(boss);
  manager.enemies.push(boss);
  manager.encounterIndex = boss.encounterIndex;
  manager.currentSection = boss.encounterIndex;
  manager.activeRequireClear = false;
  manager.spawnHistory.push({ type: boss.type, position: position.clone(), spawnProgress: 1,
    encounterIndex: boss.encounterIndex, isRouteEnemy: false, timestamp: Date.now() });

  const update = boss.update;
  boss.update = function (dt, playerPosition, camera) {
    if (!this.alive) return update.call(this, dt, playerPosition, camera);
    const chaseStage = session.chaseStage || game.stage;
    const point = chaseStage.curve.getPointAt(session.bossProgress);
    point.y = game.stageConfig.groundLevel || 0;
    const travelDistance = dt > 0
      ? Math.hypot(point.x - this.mesh.position.x, point.z - this.mesh.position.z)
      : 0;
    const tangent = chaseStage.curve.getTangentAt(session.bossProgress).negate();
    this.mesh.rotation.y = Math.atan2(tangent.x, tangent.z);
    this.basePosition.copy(point);
    this.mesh.position.copy(point);
    this.groundLevel = point.y;
    this.mesh.updateMatrixWorld(true);
    spider.isMoving = travelDistance > 1e-6;
    if (playerPosition) {
      spider.aimAt(playerPosition);
      const difference = spider.turretTargetAngle - spider.turret.rotation.y;
      spider.turretTargetAngle = spider.turret.rotation.y + Math.atan2(Math.sin(difference), Math.cos(difference));
    }
    spider.update(dt, travelDistance);
    const attack = update.call(this, dt, playerPosition, camera);
    this.mesh.position.copy(point);
    this.boundingSphere.center.copy(point).add(hitCenterOffset.clone().applyAxisAngle(
      new THREE.Vector3(0, 1, 0), this.mesh.rotation.y));
    this.mesh.updateMatrixWorld(true);
    if (attack) {
      spider.fireMainCannon();
      // Refresh the muzzle after the patched position and facing are applied.
      const muzzles = this.mesh.userData.muzzles || [];
      const muzzle = muzzles[this.bossShotIndex % muzzles.length];
      this.bossShotIndex += 1;
      attack.origin = muzzle ? muzzle.getWorldPosition(new THREE.Vector3()) : point.clone();
      attack.target = playerPosition.clone();
    }
    return attack;
  };
}

function reverseStage(stage) {
  const curve = stage.curve;
  const reversed = Object.create(stage);
  reversed.config = { ...stage.config, finishProgress: 1 };
  reversed.curve = {
    points: [...curve.points].reverse(),
    getPointAt: t => curve.getPointAt(1 - clamp(t)),
    getTangentAt: t => curve.getTangentAt(1 - clamp(t)).negate(),
    getUtoTmapping: t => 1 - curve.getUtoTmapping(1 - clamp(t)),
  };
  return reversed;
}

const startGame = Game.prototype._startGame;
Game.prototype._startGame = function (difficulty, options = {}) {
  const session = { phase: 'outbound', boss: null };
  sessions.set(this, session);
  players.set(this.player, session);
  managers.set(this.enemyManager, { game: this, session });
  // The final-boss shortcut now starts at the endpoint. Preserve the midboss shortcut.
  const finalShortcut = options.startAtBoss && options.startAtBoss !== 'mid';
  startGame.call(this, finalShortcut ? 'easy' : difficulty,
    finalShortcut ? { ...options, startAtBoss: false } : options);
  if (finalShortcut) {
    this.player.railProgress = 1;
    this.player.railPosition.copy(this.stage.curve.getPointAt(1));
    this.player.mesh.position.copy(this.player.railPosition);
    startBoss(this, session);
    this.player.snapCameraOnNextUpdate = true;
    this.player.update(0, this.input, this.effects, this.stage, this.stageConfig.railSpeed);
    this.ui.updateStageProgress(1, this.stageConfig);
  }
};

// Boss C shares the tank boss marker setting, keeping existing difficulty options.
const markerEnabled = Help.prototype.isEnemyMarkerEnabled;
Help.prototype.isEnemyMarkerEnabled = function (type, ...args) {
  return markerEnabled.call(this, type === 'bossC' ? 'bossB' : type, ...args);
};

const checkSpawns = EnemyManager.prototype.checkSpawns;
EnemyManager.prototype.checkSpawns = function (progress, stage, position) {
  const context = managers.get(this);
  if (!context) return checkSpawns.call(this, progress, stage, position);
  if (context.session.phase !== 'outbound') return;
  // Reserve final bosses for 100%; retain existing intermediate encounters.
  for (const index of finalBossIndexes(this)) {
    this.spawnedEncounters.add(index);
    this.completedEncounters.add(index);
  }
  checkSpawns.call(this, progress, stage, position);
  if (progress >= 1) startBoss(context.game, context.session);
};

const nextEncounter = EnemyManager.prototype.getNextEncounterProgress;
EnemyManager.prototype.getNextEncounterProgress = function (progress) {
  if (managers.has(this)) {
    for (const index of finalBossIndexes(this)) this.completedEncounters.add(index);
    return Math.min(1, nextEncounter.call(this, progress));
  }
  return nextEncounter.call(this, progress);
};

const updatePlayer = Player.prototype.update;
Player.prototype.update = function (dt, input, effects, stage, speed, options = {}) {
  const session = players.get(this);
  if (!session || session.phase === 'outbound') {
    return updatePlayer.call(this, dt, input, effects, stage, speed,
      session ? { ...options, maxProgress: Math.min(1, options.maxProgress ?? 1) } : options);
  }
  if (chaseExtension) {
    return chaseExtension.updatePlayer(this, session, updatePlayer, dt, input, effects, stage);
  }
  session.bossProgress = Math.max(0,
    session.bossProgress - stage.config.railSpeed * BOSS_SPEED_RATIO * dt / stage.config.totalLength);
  if (session.bossProgress === 0 && session.phase !== 'enraged') {
    session.phase = 'enraged';
    session.boss.attackInterval = session.attackInterval * ENRAGED_INTERVAL_RATIO;
    session.boss.attackTimer = Math.min(session.boss.attackTimer, session.boss.attackInterval);
  }
  session.reverseStage ??= reverseStage(stage);
  const config = this.stageConfig;
  this.railProgress = 1 - clamp(this.railProgress);
  try {
    updatePlayer.call(this, dt, input, effects, session.reverseStage, stage.config.railSpeed, {
      fixedHover: false,
      maxProgress: Math.max(0, 1 - session.bossProgress - Math.min(CHASE_GAP / stage.config.totalLength, 0.15)),
    });
  } finally {
    this.railProgress = 1 - clamp(this.railProgress);
    this.stageConfig = config;
  }
};

const isFinished = Player.prototype.isFinished;
Player.prototype.isFinished = function () {
  const session = players.get(this);
  return session ? Boolean(session.boss && !session.boss.alive) : isFinished.call(this);
};

const restartGame = Game.prototype._restartGame;
Game.prototype._restartGame = function (...args) {
  sessions.delete(this);
  players.delete(this.player);
  managers.delete(this.enemyManager);
  return restartGame.apply(this, args);
};
