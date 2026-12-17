import * as THREE from 'three';
import { Enemy } from './Enemy.js';
import { EnemyManager } from './EnemyManager.js';
import { BossController } from './BossController.js';
import { Player } from './Player.js';
import { CONFIG } from './config.js';
import { SpiderTank2 } from '../make_tank_glb/spider_tank2.js';

// Rollback: remove only the Patch21 import in main.js, then reload/rebuild.
// Load after the other patches. Route/config data and final boss modes stay intact.
const BOSS_TYPES = ['bossA', 'bossB', 'bossC', 'bossD', 'bossE', 'bossF'];
const ENCOUNTER_COUNT = 3;
// These variants stay at 20% of the shared, difficulty-scaled boss HP. The
// shared base reduction therefore applies to low-HP bosses as well.
const HP_RATIO = 0.2;
const plans = new WeakMap();
const stagePlans = new WeakMap();
const UP = new THREE.Vector3(0, 1, 0);

function forgetPlan(manager) {
  const plan = plans.get(manager);
  if (plan?.stage && stagePlans.get(plan.stage) === plan) stagePlans.delete(plan.stage);
  plans.delete(manager);
}

function getPlan(manager) {
  let plan = plans.get(manager);
  if (plan?.config === manager.stageConfig && plan.difficulty === manager.difficulty) return plan;
  forgetPlan(manager);
  const candidates = manager.stageConfig.engagements.flatMap((encounter, index) => {
    const composition = encounter.composition || [encounter.type || 'ground'];
    const eligible = Number.isFinite(encounter.t) && encounter.t >= 0 && encounter.t < 1
      && encounter.mode !== 'boss' && !encounter.bossShortcut
      && !composition.some(type => type.startsWith('boss'))
      && (!encounter.difficulties || encounter.difficulties.includes(manager.difficulty));
    return eligible ? [index] : [];
  });
  // Partial Fisher-Yates chooses distinct existing stops uniformly. Routes with
  // fewer than three eligible stops use all of them without inventing new stops.
  const entries = new Map();
  for (let i = 0; i < Math.min(ENCOUNTER_COUNT, candidates.length); i++) {
    const selected = i + Math.floor(Math.random() * (candidates.length - i));
    [candidates[i], candidates[selected]] = [candidates[selected], candidates[i]];
    entries.set(candidates[i], {
      type: BOSS_TYPES[Math.floor(Math.random() * BOSS_TYPES.length)], enemy: null,
    });
  }
  plan = { config: manager.stageConfig, difficulty: manager.difficulty, entries, stage: null };
  plans.set(manager, plan);
  return plan;
}

function makeBoss(manager, type, position) {
  // Boss C uses Boss B's combat parameters and the existing spider model.
  const boss = new Enemy(manager.scene, type === 'bossC' ? 'bossB' : type,
    position, manager.difficulty, manager.stageConfig);
  if (type === 'bossC') {
    boss.dispose();
    const spider = new SpiderTank2({ walkStrideLength: 8, gaitStrength: 1.6 });
    boss.type = type;
    boss.spiderTank = spider;
    boss.mesh = spider.group;
    boss.size = CONFIG.enemy.bossC.size;
    boss.mesh.scale.setScalar(boss.size / 6);
    boss.mesh.position.copy(position);
    boss.mesh.userData.displayName = 'Boss C';
    boss.mesh.userData.turret = spider.turret;
    boss.mesh.userData.muzzles = [spider.muzzle];
    boss.originalMaterials = [];
    boss.mesh.traverse(mesh => {
      if (!mesh.isMesh) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      boss.originalMaterials.push({ mesh, color: materials.map(material => material.color?.getHex()),
        emissive: materials.map(material => material.emissive?.getHex()) });
    });
    manager.scene.add(boss.mesh);
    boss.mesh.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(boss.mesh);
    const centerOffset = bounds.getCenter(new THREE.Vector3()).sub(boss.mesh.position);
    boss.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());
    boss.update = function (dt, playerPosition, camera) {
      if (!this.alive) return Enemy.prototype.update.call(this, dt, playerPosition, camera);
      if (!(dt > 0)) return null;
      spider.isMoving = false;
      if (playerPosition) {
        spider.aimAt(playerPosition);
        const difference = spider.turretTargetAngle - spider.turret.rotation.y;
        spider.turretTargetAngle = spider.turret.rotation.y + Math.atan2(Math.sin(difference), Math.cos(difference));
      }
      spider.update(dt, 0);
      const attack = Enemy.prototype.update.call(this, dt, playerPosition, camera);
      this.mesh.updateMatrixWorld(true);
      this.boundingSphere.center.copy(centerOffset).applyAxisAngle(UP, this.mesh.rotation.y).add(this.mesh.position);
      if (attack) {
        spider.fireMainCannon();
        attack.origin = spider.muzzle.getWorldPosition(new THREE.Vector3());
        attack.target = playerPosition.clone();
        this.bossShotIndex++;
      }
      return attack;
    };
  }
  boss.hp = boss.maxHp *= HP_RATIO;
  boss.patch21MiniBoss = true;
  return boss;
}

const spawnEncounter = EnemyManager.prototype._spawnEncounter;
EnemyManager.prototype._spawnEncounter = function (encounter, progress, stage, encounterIndex,
  targetList = this.engagementEnemies, isRouteEnemy = false, playerPosition = null) {
  const result = spawnEncounter.call(this, encounter, progress, stage, encounterIndex,
    targetList, isRouteEnemy, playerPosition);
  if (isRouteEnemy) return result;
  const plan = getPlan(this);
  const entry = plan.entries.get(encounterIndex);
  if (!entry || entry.enemy) return result;

  const field = stage.patch1Fields?.get(encounterIndex);
  const position = field ? field.center.clone() : stage.curve.getPointAt(encounter.t)
    .addScaledVector(stage.curve.getTangentAt(encounter.t), 30);
  const ground = this.stageConfig.groundLevel || 0;
  position.y = ground + (entry.type === 'bossF' ? CONFIG.enemy.bossF.flightHeight
    : ['bossA', 'bossE'].includes(entry.type) ? 26 : 0);
  const boss = makeBoss(this, entry.type, position);
  boss.stage = stage;
  boss.encounterIndex = encounterIndex;
  boss.isRouteEnemy = false;
  boss.patch1Field = field;
  // Retain the established open spawn field, attacks and death hooks. Reduce
  // horizontal wandering for large aircraft sharing the field with infantry.
  if (field) boss.moveAmplitude = Math.min(boss.moveAmplitude, Math.max(0, field.radius - 5));
  boss.onDestroyed = destroyed => this.recordDestroyed(destroyed.type);
  targetList.push(boss);
  this.enemies.push(boss);
  entry.enemy = boss;
  plan.stage = stage;
  stagePlans.set(stage, plan);
  this.spawnHistory.push({ type: boss.type, position: boss.mesh.position.clone(),
    spawnProgress: encounter.t, encounterIndex, isRouteEnemy: false,
    patch21MiniBoss: true, timestamp: Date.now() });
  return result;
};

// A normal wave's 18-second timeout must not let the player leave a living boss.
// Keep these waves classified as normal so Patch2 does not reserve them for 100%.
const getTimeout = BossController.prototype.getEncounterTimeout;
BossController.prototype.getEncounterTimeout = function (encounter, defaultTimeout) {
  const manager = this.enemyManager;
  const entry = plans.get(manager)?.entries.get(manager.encounterIndex);
  if (entry?.enemy?.alive && encounter === manager.stageConfig.engagements[manager.encounterIndex]) return null;
  return getTimeout.call(this, encounter, defaultTimeout);
};

// Give Patch1's existing hover framing a private view of the airborne boss.
// The shared route composition remains unchanged for spawning and final bosses.
const updatePlayer = Player.prototype.update;
Player.prototype.update = function (dt, input, effects, stage, speed, options = {}) {
  const plan = options.fixedHover && stagePlans.get(stage);
  const selected = plan && [...plan.entries].find(([index, entry]) => entry.enemy?.alive
    && Math.abs(stage.config.engagements[index].t - this.railProgress) * stage.config.totalLength < 0.05);
  if (!selected) return updatePlayer.call(this, dt, input, effects, stage, speed, options);
  const [index, entry] = selected;
  if (!entry.view || entry.viewSource !== stage.config) {
    entry.view = Object.create(stage);
    entry.viewSource = stage.config;
    entry.view.config = { ...stage.config, engagements: stage.config.engagements.map((encounter, i) =>
      i === index ? { ...encounter, composition: [...(encounter.composition || [encounter.type]), entry.type] } : encounter) };
  }
  const config = this.stageConfig;
  try {
    return updatePlayer.call(this, dt, input, effects, entry.view, speed, options);
  } finally {
    this.stageConfig = config;
  }
};

const reset = EnemyManager.prototype.reset;
EnemyManager.prototype.reset = function (...args) {
  forgetPlan(this);
  return reset.apply(this, args);
};

const setStageConfig = EnemyManager.prototype.setStageConfig;
EnemyManager.prototype.setStageConfig = function (...args) {
  forgetPlan(this);
  return setStageConfig.apply(this, args);
};
