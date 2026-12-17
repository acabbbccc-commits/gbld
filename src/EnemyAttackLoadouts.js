import { CONFIG } from './config.js';
import { hasEnemyProjectileType } from './EnemyProjectileTypes.js';

// Edit these definitions to assign attacks; weapon IDs must match real mounts.
export const ATTACK_PATTERNS = {
  single: { shots: 1, gap: .22, strong: false },
  burst: { shots: 3, gap: .22, strong: true },
  swarm: { shots: 1, gap: .3, strong: true, drones: 8 },
  drones: { shots: 1, gap: .3, strong: false, drones: 3 },
};
const gun = () => ['single', 'burst'];
export const ENEMY_ATTACK_LOADOUTS = {
  heli: { primary: gun() }, tank: { primary: gun() }, ground: { primary: gun() },
  bossA: { primary: gun() }, bossB: { primary: gun() }, bossC: { primary: gun() },
  bossD: Object.fromEntries(Object.keys(CONFIG.enemy.bossD.weapons).map(id => [id, gun()])),
  bossE: { droneBay: ['drones', 'swarm'] },
  bossF: Object.fromEntries(CONFIG.enemy.bossF.weapons.map(weapon => [weapon.id, gun()])),
};
for (const id of ['ah-1w_supercobra_attack_helicopter', 'eurocopter_tiger_attack_helicopter', 'kamov_ka-60_kasatka', 'sh-60b_seahawk_helicopter', 'lowpoly_ka-52']) ENEMY_ATTACK_LOADOUTS[`heli:${id}`] = { primary: gun() };
ENEMY_ATTACK_LOADOUTS['bossA:boeing_ah-64d_apache_combat_helicopter'] = { primary: gun() };
for (const id of ['naxeex_f80guard_model_animated', 'low_cost_mt-111_ironclad_animated']) ENEMY_ATTACK_LOADOUTS[`tank:${id}`] = { primary: gun() };
for (const id of ['mobile', 'steady']) ENEMY_ATTACK_LOADOUTS[`ground:${id}`] = { primary: gun() };
const SUPPORTED_WEAPONS = {
  heli: ['primary'], tank: ['primary'], ground: ['primary'], bossA: ['primary'], bossB: ['primary'], bossC: ['primary'],
  bossD: Object.keys(CONFIG.enemy.bossD.weapons), bossE: ['droneBay'], bossF: CONFIG.enemy.bossF.weapons.map(w => w.id),
};
export const ATTACK_DIFFICULTIES = {
  tutorial: { interval: 6, firstDelay: 3, warning: 1.5, weights: { single: 1, burst: 0, drones: 1, swarm: 0 }, strongCooldown: 12, maxWeapons: 1 },
  easy: { interval: 2, firstDelay: 2, warning: 1, weights: { single: 9, burst: 1, drones: 9, swarm: 1 }, strongCooldown: 10, maxWeapons: 1 },
  hard: { interval: 1, firstDelay: 1, warning: .8, weights: { single: 3, burst: 2, drones: 3, swarm: 2 }, strongCooldown: 6, maxWeapons: 2 },
  hell: { interval: .8, firstDelay: 1, warning: .8, weights: { single: 1, burst: 3, drones: 1, swarm: 3 }, strongCooldown: 4, maxWeapons: 3 },
};
// Optional per-enemy or type:model overrides. Only listed fields change.
export const ENEMY_ATTACK_OVERRIDES = {
  bossE: { easy: { weights: { drones: 9, swarm: 1 } } },
};
export function attackProfile(type, difficulty, variant = null) {
  const base = ATTACK_DIFFICULTIES[difficulty] || ATTACK_DIFFICULTIES.easy;
  const common = ENEMY_ATTACK_OVERRIDES[type]?.[difficulty] || {};
  const specific = ENEMY_ATTACK_OVERRIDES[`${type}:${variant}`]?.[difficulty] || {};
  return { ...base, ...common, ...specific, weights: { ...base.weights, ...common.weights, ...specific.weights } };
}
export function attackIntervalFor(enemy) {
  const base = enemy.type === 'ground' ? (enemy.variant === 'mobile' ? 1.15 / .8 / 2 : 2.4 / .1 / 2)
    : CONFIG.enemy[enemy.type === 'bossC' ? 'bossB' : enemy.type]?.attackInterval;
  const variant = enemy.modelId || enemy.mesh?.userData?.tankModelId || enemy.variant;
  return base * attackProfile(enemy.type, enemy.difficulty, variant).interval;
}

export function validateAttackLoadouts(loadouts = ENEMY_ATTACK_LOADOUTS, patterns = ATTACK_PATTERNS, difficulties = ATTACK_DIFFICULTIES) {
  for (const [id, p] of Object.entries(patterns)) {
    if (!Number.isSafeInteger(p.shots) || p.shots < 1 || !(p.gap > 0) || !Number.isFinite(p.gap)) throw new Error(`Invalid attack: ${id}`);
    if (p.projectileType !== undefined && !hasEnemyProjectileType(p.projectileType)) throw new Error(`Unknown attack projectile: ${id}`);
  }
  for (const [type, weapons] of Object.entries(loadouts)) {
    const baseType = type.split(':')[0];
    const supported = SUPPORTED_WEAPONS[baseType];
    if (!supported) throw new Error(`Unknown enemy: ${type}`);
    for (const [weapon, ids] of Object.entries(weapons)) {
      if (!supported.includes(weapon) || !Array.isArray(ids) || !ids.length || ids.some(id => !patterns[id] ||
        (baseType !== 'bossE' && patterns[id].drones) ||
        (baseType === 'bossE' && !patterns[id].drones && !patterns[id].projectileType))) throw new Error(`Unsupported attack assignment: ${type}/${weapon}`);
    }
  }
  for (const [name, d] of Object.entries(difficulties)) {
    if (![d.interval, d.firstDelay, d.warning, d.strongCooldown].every(n => Number.isFinite(n) && n > 0) || !Number.isInteger(d.maxWeapons) || d.maxWeapons < 1) throw new Error(`Invalid difficulty: ${name}`);
    if (d.maxShots !== undefined && (!Number.isSafeInteger(d.maxShots) || d.maxShots < 1)) throw new Error(`Invalid shot limit: ${name}`);
    if (Object.entries(d.weights).some(([id, weight]) => !patterns[id] || !Number.isFinite(weight) || weight < 0)) throw new Error(`Invalid attack weight: ${name}`);
    for (const weapons of Object.values(loadouts)) for (const ids of Object.values(weapons)) {
      if (!ids.some(id => !patterns[id].strong && d.weights[id] > 0 && patterns[id].shots <= (d.maxShots ?? Infinity))) throw new Error(`Missing fallback attack: ${name}`);
    }
  }
  return true;
}
validateAttackLoadouts();
for (const [type, overrides] of Object.entries(ENEMY_ATTACK_OVERRIDES)) {
  const loadout = ENEMY_ATTACK_LOADOUTS[type] || ENEMY_ATTACK_LOADOUTS[type.split(':')[0]];
  if (!loadout) throw new Error(`Unknown attack override: ${type}`);
  for (const difficulty of Object.keys(overrides)) {
    if (!ATTACK_DIFFICULTIES[difficulty]) throw new Error(`Unknown attack difficulty: ${difficulty}`);
    const [baseType, variant] = type.split(':');
    validateAttackLoadouts({ [type]: loadout }, ATTACK_PATTERNS, { [difficulty]: attackProfile(baseType, difficulty, variant) });
  }
}

export class AttackSelector {
  constructor(type, difficulty, random = Math.random, variant = null) {
    this.loadout = ENEMY_ATTACK_LOADOUTS[`${type}:${variant}`] || ENEMY_ATTACK_LOADOUTS[type];
    if (!this.loadout) throw new Error(`Unknown attack loadout: ${type}`);
    this.profile = attackProfile(type, difficulty, variant);
    // Freeze a sortie's settings against later editing of the config objects.
    this.loadout = structuredClone(this.loadout);
    this.profile = structuredClone(this.profile);
    this.random = random;
    this.time = 0;
    this.strongAt = -Infinity;
    this.states = new Map();
  }
  advance(dt) { if (dt > 0) this.time += dt; }
  state(weapon = 'primary') {
    if (!this.loadout[weapon]) throw new Error(`Unsupported weapon: ${weapon}`);
    let state = this.states.get(weapon);
    if (!state) { state = { remaining: 0, pattern: null }; this.states.set(weapon, state); }
    if (!state.pattern) {
      const strongBusy = [...this.states.values()].some(s => s.pattern?.strong);
      const choices = this.loadout[weapon].filter(id => ATTACK_PATTERNS[id].shots <= (this.profile.maxShots ?? Infinity) &&
        (!ATTACK_PATTERNS[id].strong || (!strongBusy && this.time - this.strongAt >= this.profile.strongCooldown)));
      const total = choices.reduce((sum, id) => sum + (this.profile.weights[id] || 0), 0);
      let roll = this.random() * total;
      const id = choices.find(id => (roll -= this.profile.weights[id] || 0) < 0) || choices[0];
      state.id = id;
      state.pattern = { ...ATTACK_PATTERNS[id] };
      state.token = {}; // Shared by this burst's shots; a new attack gets a new warning.
      state.remaining = state.pattern.shots;
    }
    return state;
  }
  fired(weapon = 'primary') {
    const state = this.state(weapon), pattern = state.pattern;
    if (pattern.strong) this.strongAt = this.time;
    state.remaining--;
    if (state.remaining > 0) return pattern.gap;
    state.pattern = null;
    return null;
  }
}
