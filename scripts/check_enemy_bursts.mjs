import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Enemy } from '../src/Enemy.js';
import { EnemyManager } from '../src/EnemyManager.js';
import { CONFIG } from '../src/config.js';
import { EnemyAttackPattern } from '../src/EnemyAttackPattern.js';
import { SpiderTank2 } from '../make_tank_glb/spider_tank2.js';
import '../src/Patch12.js';

const scene = new THREE.Scene();
const stage = { groundLevel: 0, engagements: [], routeEnemies: [] };
const target = new THREE.Vector3(0, 8, 40);
const enemies = [];
const patterns = { ...CONFIG.enemyAttackPatterns };
const bossBurstGap = CONFIG.enemyAttackPatterns.bossC.shotInterval;
const random = Math.random;
Math.random = () => .5; // Make the real normal cooldown exactly attackInterval.

function spawn(type, difficulty = 'hard') {
  const enemy = new Enemy(scene, type === 'bossC' ? 'bossB' : type,
    new THREE.Vector3(0, 26, 0), difficulty, stage);
  if (type === 'bossC') {
    enemy.dispose();
    enemy.spiderTank = new SpiderTank2();
    enemy.mesh = enemy.spiderTank.group;
    enemy.mesh.userData.muzzles = [enemy.spiderTank.muzzle];
    enemy.type = type;
    scene.add(enemy.mesh);
  }
  enemy.attackTimer = 0;
  enemies.push(enemy);
  return enemy;
}

function fire(enemy, elapsed = enemy.attackTimer || .001) {
  const shot = enemy.update(elapsed, target);
  assert.ok(shot, `${enemy.type} should emit an attack`);
  assert.ok(shot.target.equals(target), 'Every shot must keep the current target');
  return enemy.attackTimer;
}

try {
  // Boss C retains alternating single / triple attacks and normal final gaps.
  for (const difficulty of ['tutorial', 'easy', 'hard', 'hell']) {
    const boss = spawn('bossC', difficulty);
    const normal = boss.attackInterval;
    assert.deepEqual(Array.from({ length: 9 }, () => fire(boss)),
      [normal, bossBurstGap, bossBurstGap, normal, normal, bossBurstGap, bossBurstGap, normal, normal]);
  }
  const boss = spawn('bossC');
  fire(boss); fire(boss); // Start a triple.
  const pending = boss.attackTimer;
  assert.equal(boss.update(0, target), null);
  assert.equal(boss.update(-.1, target), null);
  assert.equal(boss.attackTimer, pending, 'Pause must retain the pending gap');
  assert.equal(boss.update(.05, target), null, 'Do not fire before the gap expires');
  assert.equal(boss.update(.01, null), null, 'No target must not consume a burst shot');
  boss.isPassive = true;
  const passiveTimer = boss.attackTimer;
  assert.equal(boss.update(1, target), null);
  assert.equal(boss.attackTimer, passiveTimer);
  boss.isPassive = false;
  assert.equal(fire(boss), bossBurstGap);
  boss.attackInterval *= .25; // Match endpoint acceleration during a burst.
  assert.equal(fire(boss), boss.attackInterval, 'Final shot retains endpoint cooldown');

  // A type configuration enables actual projectile bursts without a boss model.
  CONFIG.enemyAttackPatterns.heli = { shotCounts: [3], shotInterval: .12 };
  const heli = spawn('heli'), secondHeli = spawn('heli');
  assert.equal(fire(heli), .12);
  assert.equal(fire(heli), .12);
  assert.equal(fire(secondHeli), .12, 'Different enemies must have separate counters');
  assert.equal(fire(heli), heli.attackInterval);
  assert.equal(fire(heli), .12, 'A [3] pattern repeats triple attacks');
  delete CONFIG.enemyAttackPatterns.heli;

  // Per-instance patterns support counts beyond three; other instances stay stock.
  const tank = spawn('tank');
  tank.attackPattern = { shotCounts: [2, 4], shotInterval: .09 };
  assert.deepEqual(Array.from({ length: 6 }, () => fire(tank)),
    [.09, tank.attackInterval, .09, .09, .09, tank.attackInterval]);
  assert.equal(fire(spawn('tank')), CONFIG.enemy.tank.attackInterval);
  tank.attackPattern = { shotCounts: [1, 2], shotInterval: .15 };
  assert.equal(fire(tank), tank.attackInterval, 'Replacing a definition restarts its sequence');
  assert.equal(fire(tank), .15);
  tank.attackPattern = null;
  assert.equal(fire(tank), tank.attackInterval, 'null disables a per-instance pattern');
  const disabledBoss = spawn('bossC');
  disabledBoss.attackPattern = null;
  assert.equal(fire(disabledBoss), disabledBoss.attackInterval);
  assert.equal(fire(disabledBoss), disabledBoss.attackInterval);
  disabledBoss.attackPattern = undefined;
  assert.equal(fire(disabledBoss), disabledBoss.attackInterval, 'undefined restores type defaults');
  assert.equal(fire(disabledBoss), bossBurstGap);
  disabledBoss.markedForRemoval = true;
  disabledBoss.update(.001, target); // Clear pending state before retirement.
  disabledBoss.markedForRemoval = false;
  disabledBoss.attackTimer = 0;
  assert.equal(fire(disabledBoss), disabledBoss.attackInterval);
  const dead = spawn('tank');
  dead.attackPattern = { shotCounts: [3], shotInterval: .12 };
  fire(dead); dead.takeDamage(dead.hp);
  assert.equal(dead.update(1, target), null, 'Death must cancel further shots');

  // The real manager still gates every burst shot by distance and clear lines.
  const manager = new EnemyManager(scene, stage);
  const firingTank = spawn('tank');
  firingTank.attackPattern = { shotCounts: [3], shotInterval: .1 };
  firingTank.isRouteEnemy = true;
  firingTank.stage = { hasClearSpawnLine: () => true };
  manager.enemies.push(firingTank); manager.routeEnemies.push(firingTank);
  const camera = new THREE.PerspectiveCamera(60, 1, .1, 1000);
  camera.position.set(0, 8, 40); camera.lookAt(firingTank.mesh.position);
  camera.updateMatrixWorld(true);
  manager.update(.001, target, camera);
  assert.equal(manager.enemyProjectiles.length, 1);
  assert.equal(firingTank.attackTimer, .1);
  firingTank.stage.hasClearSpawnLine = () => false;
  manager.update(.1, target, camera);
  assert.equal(manager.enemyProjectiles.length, 1, 'Blocked second shot must not spawn');
  firingTank.stage.hasClearSpawnLine = () => true;
  manager.update(.1, target, camera);
  assert.equal(manager.enemyProjectiles.length, 2);
  assert.equal(firingTank.attackTimer, firingTank.attackInterval);
  manager.reset();

  // Independent weapon batches are never counted as a single-timer burst.
  CONFIG.enemyAttackPatterns.bossD = { shotCounts: [3], shotInterval: .01 };
  const walker = spawn('bossD');
  for (const weapon of walker.weaponController.weapons.values()) weapon.timer = 0;
  const batch = walker.update(.001, target);
  assert.equal(batch.shots.length, 7);
  assert.equal(walker.attackTimer, Math.min(...Object.values(CONFIG.enemy.bossD.weapons).map(w => w.fireInterval)), 'Independent weapon cooldowns remain intact');
  delete CONFIG.enemyAttackPatterns.bossD;

  // Current Boss E launches one configured drone batch after opening its hatch.
  const wing = spawn('bossE');
  wing.attackTimer = 0;
  assert.equal(wing.update(.001, target), null);
  let drones = 0;
  for (let i = 0; i < 350 && !drones; i++) {
    const attack = wing.update(.01, target);
    for (const shot of attack?.shots || (attack ? [attack] : [])) {
      if (shot.projectileType === 'micro-drone') { assert(wing.hatchOpenAmount >= .9); drones++; }
    }
  }
  const bay = wing.bossEWeapons.find(w => w.id === 'droneBay');
  assert.equal(drones, bay.burstCountMin + Math.floor(.5 * (bay.burstCountMax - bay.burstCountMin + 1)));
  assert.equal(wing.droneBurstRemaining, 0);

  // Reject invalid future configurations before changing an enemy's cooldown.
  for (const shotCounts of [[], [0], [-1], [1.5], [NaN], [Infinity], [undefined], Array(1)]) {
    assert.throws(() => new EnemyAttackPattern({ shotCounts, shotInterval: .18 }), /shotCounts/);
  }
  for (const shotInterval of [0, -1, NaN, Infinity, undefined]) {
    assert.throws(() => new EnemyAttackPattern({ shotCounts: [3], shotInterval }), /shotInterval/);
  }
  console.log('PASS: configurable enemy bursts, Boss C single/triple across difficulties, pause, target/passive gating, endpoint cooldown, instance isolation, overrides, cancellation, projectile gating, Boss D batches and Boss E swarm.');
} finally {
  Math.random = random;
  CONFIG.enemyAttackPatterns = patterns;
  for (const enemy of enemies) enemy.dispose();
}
