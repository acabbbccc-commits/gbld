import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
globalThis.window = { location: { search: '?test' } };
const partsModule = await import('../src/Patch23.js');
const { StagePartsStore, derivePartsEffects } = partsModule;

assert.equal(partsModule.PARTS_CATALOG.length, 6, 'Without Patch50 the base catalog remains');
const before = JSON.stringify(CONFIG);
const { ATTACK_PARTS, SPECIAL_PARTS } = await import('../src/Patch50.js');
assert.equal(partsModule.PARTS_CATALOG.length, 17);
for (const id of ['heavy-rounds', 'long-sight', 'ammo-rack']) {
  assert.ok(!partsModule.PARTS_CATALOG.some(part => part.id === id));
  assert.ok(!partsModule.PARTS_SETTINGS.shopIds.includes(id));
}
const data = new Map();
const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
const store = new StagePartsStore(storage, 'patch50-check');
store.settle('shibuya', 'funding', 300000);
for (const part of ATTACK_PARTS) {
  assert.ok(partsModule.PARTS_SETTINGS.shopIds.includes(part.id));
  assert.ok(store.buy('shibuya', part.id).ok);
  assert.ok(store.equip('shibuya', part.id).ok);
  assert.deepEqual(store.stage('shibuya').equipped, [part.id], 'Attack parts replace each other');
  const restored = new StagePartsStore(storage, 'patch50-check');
  assert.deepEqual(restored.stage('shibuya').equipped, [part.id]);
  const { tuning } = derivePartsEffects(restored.stage('shibuya').equipped);
  assert.equal(tuning.fireRate, CONFIG.weapon.fireRate / part.fireRateMultiplier);
  assert.equal(tuning.maxRange, CONFIG.weapon.maxRange);
  assert.equal(tuning.gunDamage, CONFIG.weapon.damage);
  assert.equal(tuning.blastEffectSize, CONFIG.missile.blastEffectSize * (part.blastMultiplier ?? 1));
}
const expected = [
  [2, 1, 1, CONFIG.killStreak.livesPerReward],
  [0, 1, 1.5, CONFIG.killStreak.livesPerReward],
  [0, 0, 0.75, 2],
  [-2, -1, 1, CONFIG.killStreak.livesPerReward],
  [1, 0, 0.8, CONFIG.killStreak.livesPerReward],
  [-1, 0, 1.3, CONFIG.killStreak.livesPerReward],
  [0, 1, 0.6, 3],
];
for (const [index, part] of SPECIAL_PARTS.entries()) {
  assert.ok(partsModule.PARTS_SETTINGS.shopIds.includes(part.id));
  assert.ok(store.buy('shibuya', part.id).ok);
  assert.ok(store.equip('shibuya', part.id).ok);
  const equipped = [ATTACK_PARTS.at(-1).id, part.id];
  const restored = new StagePartsStore(storage, 'patch50-check');
  assert.deepEqual(restored.stage('shibuya').equipped, equipped, 'One attack and one special slot survive reload');
  const { tuning, ammoBonus, livesCost } = derivePartsEffects(equipped);
  const [reduction, cost, window, reward] = expected[index];
  assert.equal(ammoBonus, 0, 'No starting ammo benefits or penalties');
  assert.equal(livesCost, cost);
  assert.equal(tuning.livesPerReward, reward);
  for (const difficulty of Object.keys(CONFIG.missile.objectRewardEvery)) {
    assert.equal(tuning.objectRewardEvery[difficulty], Math.max(1, CONFIG.missile.objectRewardEvery[difficulty] - reduction));
  }
  for (const difficulty of Object.keys(CONFIG.killStreak.windowSeconds)) {
    assert.equal(tuning.windowSeconds[difficulty], CONFIG.killStreak.windowSeconds[difficulty] * window);
  }
  assert.equal(tuning.fireRate, CONFIG.weapon.fireRate / ATTACK_PARTS.at(-1).fireRateMultiplier);
  assert.equal(tuning.gunDamage, CONFIG.weapon.damage);
}
const minimum = derivePartsEffects([SPECIAL_PARTS[0].id], {
  fireRate: .1, maxRange: 80, blastEffectSize: 6.4,
  objectRewardEvery: { easy: 1 }, windowSeconds: { easy: 1 }, livesPerReward: 1,
});
assert.equal(minimum.tuning.objectRewardEvery.easy, 1);
assert.equal(JSON.stringify(CONFIG), before);
console.log('PASS Patch50: original catalog without patch, 11 purchases, attack/special slots, save reload, numeric effects, resupply minimum, unchanged ammo/damage/base config.');
