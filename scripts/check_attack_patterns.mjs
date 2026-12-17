import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Enemy } from '../src/Enemy.js';
import { EnemyManager } from '../src/EnemyManager.js';
import { ATTACK_PATTERNS, ENEMY_ATTACK_LOADOUTS, ATTACK_DIFFICULTIES,
  AttackSelector, validateAttackLoadouts } from '../src/EnemyAttackLoadouts.js';
// Keep the actual model, projectile and timer wrappers in their game order.
globalThis.window = { location: { search: '?test' }, addEventListener() {} };
await import('../src/Patch2.js');
await import('../src/Patch11.js');
await import('../src/Patch12.js');
const { HIGH_SPEED_PROJECTILE_TYPE, HIGH_SPEED_SETTINGS, getHighSpeedFireState } = await import('../src/Patch22.js');
await import('../src/Patch34.js');
await import('../src/Patch46.js');
const { ELITE_ENEMY_MODELS, BOSS_BULLET_LOADOUTS } = await import('../src/Patch48.js');

assert(validateAttackLoadouts());
assert.throws(() => validateAttackLoadouts(undefined, {
  ...ATTACK_PATTERNS, invalid: { shots: 3, gap: .2, projectileType: 'missing' },
}), /Unknown attack projectile/);
assert.throws(() => validateAttackLoadouts(undefined, undefined, {
  invalid: { ...ATTACK_DIFFICULTIES.hard, maxShots: 0 },
}), /Invalid shot limit/);

// Every assigned enemy variant obeys the difficulty cap over repeated choices,
// including cooldown fallback and independent boss weapons.
for (const [key, loadout] of Object.entries(ENEMY_ATTACK_LOADOUTS)) {
  const [type, variant] = key.split(':');
  for (const difficulty of Object.keys(ATTACK_DIFFICULTIES)) {
    let seed = 7;
    const selector = new AttackSelector(type, difficulty, () => {
      seed = (1664525 * seed + 1013904223) >>> 0;
      return seed / 2 ** 32;
    }, variant);
    for (let i = 0; i < 120; i++) for (const weapon of Object.keys(loadout)) {
      const state = selector.state(weapon);
      assert(state.pattern.shots <= (difficulty === 'hell' ? 10 : difficulty === 'tutorial' ? 1 : 5));
      if (!type.startsWith('boss')) {
        assert(state.pattern.shots <= (ELITE_ENEMY_MODELS.includes(key) ? 3 : 1), key);
      }
      if (difficulty === 'tutorial') assert(!state.id.startsWith('fast'));
      const shots = state.remaining;
      for (let shot = 0; shot < shots; shot++) selector.advance(selector.fired(weapon) ?? 1);
      selector.advance(12);
    }
  }
}
for (const [type, loadout] of Object.entries(BOSS_BULLET_LOADOUTS)) {
  const ids = Object.values(loadout).flat();
  assert(ids.some(id => id === 'normal5' || id === 'fast5'), `${type} has five-shot attacks`);
  assert(ids.includes('normal10') && ids.includes('fast10'), `${type} has both ten-shot attacks`);
}

const stage = { groundLevel: 0, engagements: [], routeEnemies: [] };
const target = new THREE.Vector3(0, 10, 40);
const dt = .01;
const random = Math.random;
Math.random = () => .5;
let verified = 0;

function fixture(type, weaponId, patternId, variant = null, deferVariant = false) {
  const key = variant ? `${type}:${variant}` : type;
  const original = ENEMY_ATTACK_LOADOUTS[key];
  const weights = ATTACK_DIFFICULTIES.hell.weights;
  ENEMY_ATTACK_LOADOUTS[key] = Object.fromEntries(Object.keys(original).map(id =>
    [id, id === weaponId ? ['normal1', patternId] : ['normal1']]));
  ATTACK_DIFFICULTIES.hell.weights = Object.fromEntries(Object.keys(weights).map(id =>
    [id, id === patternId ? 100000 : id === 'normal1' ? 1 : 0]));
  let scene, manager, enemy;
  try {
    scene = new THREE.Scene();
    manager = new EnemyManager(scene, stage);
    enemy = new Enemy(scene, type === 'bossC' ? 'bossB' : type, new THREE.Vector3(0, 20, 0), 'hell', stage);
    if (type === 'bossC') enemy.type = type; // Patch2's real spider model path.
    if (variant && !deferVariant) enemy.modelId = variant;
    if (enemy.weaponController) for (const [id, w] of enemy.weaponController.weapons) w.config.enabled = id === weaponId;
    if (enemy.bossFWeapons) for (const w of enemy.bossFWeapons) w.enabled = w.id === weaponId;
    manager.enemies.push(enemy); manager.engagementEnemies.push(enemy);
    let time = 0;
    const shots = [], attempts = [];
    const create = manager._createProjectile;
    manager._createProjectile = function(attack) {
      attempts.push({ time, attack });
      const p = create.call(this, attack);
      if (p) shots.push({ time, p, attack });
      return p;
    };
    // Queue flushing calls the captured inner emitter directly, so record
    // newly added real projectiles too, including the delayed first fast shot.
    const seen = new WeakSet();
    function step(elapsed = dt, currentTarget = target) {
      time += elapsed;
      manager.update(elapsed, currentTarget);
      for (const p of manager.enemyProjectiles) if (!seen.has(p)) {
        seen.add(p);
        if (!shots.some(s => s.p === p)) shots.push({ time, p });
      }
    }
    return { enemy, manager, shots, attempts, step, get time() { return time; },
      dispose() { manager.reset(); ENEMY_ATTACK_LOADOUTS[key] = original; ATTACK_DIFFICULTIES.hell.weights = weights; } };
  } catch (error) {
    manager?.reset();
    ENEMY_ATTACK_LOADOUTS[key] = original; ATTACK_DIFFICULTIES.hell.weights = weights;
    throw error;
  }
}

try {
  // Exercise each bullet recipe through each boss and every independently
  // animated weapon. Check emitted projectiles, rather than only definitions.
  const integrationLoadouts = { ...BOSS_BULLET_LOADOUTS,
    heli: ENEMY_ATTACK_LOADOUTS.heli, tank: ENEMY_ATTACK_LOADOUTS.tank, ground: ENEMY_ATTACK_LOADOUTS.ground,
    ...Object.fromEntries(ELITE_ENEMY_MODELS.map(key => [key, ENEMY_ATTACK_LOADOUTS[key]])),
  };
  for (const [key, loadout] of Object.entries(integrationLoadouts)) {
    const [type, variant] = key.split(':');
    for (const [weapon, ids] of Object.entries(loadout)) {
      for (const id of ids.filter(id => /^(normal|fast)/.test(id))) {
        const f = fixture(type, weapon, id, variant);
        try {
          const count = ATTACK_PATTERNS[id].shots;
          for (let i = 0; i < 1800 && f.shots.length < count; i++) f.step();
          assert.equal(f.shots.length, count, `${type}/${weapon}/${id}: actual shot count`);
          for (const { p } of f.shots) {
            assert.equal(p.projectileType, id.startsWith('fast') ? HIGH_SPEED_PROJECTILE_TYPE : 'enemy-default');
            const baseSpeed = type === 'bossE' ? f.enemy.bossEWeapons[0].speed
              : type === 'bossF' ? f.enemy.bossFWeapons.find(w => w.id === weapon).speed : f.enemy.projectileSpeed;
            assert(Math.abs(p.velocity.length() - baseSpeed * .6 * (id.startsWith('fast') ? 5 : 1)) < 1e-7,
              `${type}/${weapon}/${id}: actual speed`);
            if (id.startsWith('fast')) assert.equal(p.damage, HIGH_SPEED_SETTINGS.damage);
            assert(!p.microDrone, 'Boss E bullet patterns must create bullets');
          }
          if (id.startsWith('fast')) {
            assert(f.shots[0].time - f.attempts[0].time >= HIGH_SPEED_SETTINGS.warningSeconds - dt * 2,
              `${type}/${weapon}/${id}: first-shot warning`);
          }
          for (let i = 1; i < count; i++) {
            const gap = f.shots[i].time - f.shots[i - 1].time;
            assert(gap >= .22 - dt * 2 && gap < .5, `${type}/${weapon}/${id}: uninterrupted burst gap ${gap}`);
          }
          const timer = f.enemy.weaponController?.weapons.get(weapon).timer ?? f.enemy.attackTimer;
          const cooldown = f.enemy.weaponController
            ? f.enemy.weaponController.weapons.get(weapon).config.fireInterval * f.enemy.weaponController.intervalScale
            : f.enemy.attackInterval;
          assert(timer >= cooldown * .8 - dt * 2, `${key}/${weapon}/${id}: final-shot cooldown`);
          if (type === 'bossF') assert.equal(f.enemy.bossShotIndex, 1, 'Complete this mount before advancing');
          verified++;
        } finally { f.dispose(); }
      }
    }
  }

  const lateModel = fixture('heli', 'primary', 'normal3', 'lowpoly_ka-52', true);
  try {
    lateModel.step();
    lateModel.enemy.modelId = 'lowpoly_ka-52';
    for (let i = 0; i < 700 && lateModel.shots.length < 3; i++) lateModel.step();
    assert.equal(lateModel.shots.length, 3);
    assert(lateModel.attempts.every(({ attack }) => attack.patternId === 'normal3'), 'Late GLB assignment must activate the elite loadout');
  } finally { lateModel.dispose(); }

  // A paused or obscured pending attack retains the full warning. A resumed
  // burst uses the new target, and dying clears its queued shot permanently.
  const f = fixture('bossA', 'primary', 'fast10');
  try {
    while (!getHighSpeedFireState(f.enemy).pending && f.time < 10) f.step();
    assert.equal(getHighSpeedFireState(f.enemy).pending, 1);
    const before = getHighSpeedFireState(f.enemy).warningElapsed;
    f.step(0);
    assert.equal(getHighSpeedFireState(f.enemy).warningElapsed, before);
    f.enemy.isPassive = true; f.step(1); assert.equal(f.shots.length, 0);
    f.enemy.isPassive = false;
    f.manager._canEnemyAttack = () => false;
    f.step(3); assert.equal(f.shots.length, 0);
    f.manager._canEnemyAttack = () => true;
    const movedTarget = target.clone().add(new THREE.Vector3(7, 0, 0));
    for (let i = 0; i < 400 && !f.shots.length; i++) f.step(dt, movedTarget);
    assert.equal(f.shots.length, 1);
    const emitted = f.shots[0].p;
    assert(emitted.velocity.clone().normalize().dot(movedTarget.clone().sub(emitted.mesh.position).normalize()) > .9999,
      'Delayed first shot must aim at the current target');
    f.enemy.alive = false;
    for (let i = 0; i < 300; i++) f.step();
    assert.equal(f.shots.length, 1, 'No further burst shots after death');
    assert.equal(getHighSpeedFireState(f.enemy).pending, 0);
  } finally { f.dispose(); }

  // Boss E's retained drone volley consumes one selection for the entire batch.
  const fDrones = fixture('bossE', 'droneBay', 'swarm');
  try {
    for (let i = 0; i < 500 && !fDrones.shots.length; i++) fDrones.step();
    assert.equal(fDrones.attempts.length, ATTACK_PATTERNS.swarm.drones);
    assert(fDrones.attempts.every(({ attack }) => attack.patternId === 'swarm' && attack.projectileType === 'micro-drone'));
  } finally { fDrones.dispose(); }
} finally { Math.random = random; }
console.log(`PASS: ${verified} real enemy/weapon/bullet bursts; difficulty caps, elite restrictions, speed/damage, warning/gaps/cooldowns, pause/cover/death and retained drone volleys.`);
