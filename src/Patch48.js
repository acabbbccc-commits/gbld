// Patch48: normal / high-speed single shots and 3 / 5 / 10-shot bursts.
// Rollback: remove this import from main.js and reload/rebuild.
import './Patch46.js';
import { ATTACK_PATTERNS, ENEMY_ATTACK_LOADOUTS, ATTACK_DIFFICULTIES,
  ENEMY_ATTACK_OVERRIDES, attackProfile, validateAttackLoadouts } from './EnemyAttackLoadouts.js';
import { DEFAULT_ENEMY_PROJECTILE_TYPE } from './EnemyProjectileTypes.js';
import { HIGH_SPEED_PROJECTILE_TYPE } from './Patch22.js';

export const BULLET_SHOT_COUNTS = Object.freeze([1, 3, 5, 10]);
export const ELITE_ENEMY_MODELS = Object.freeze([
  'heli:lowpoly_ka-52',
  'tank:low_cost_mt-111_ironclad_animated',
]);
for (const shots of BULLET_SHOT_COUNTS) {
  ATTACK_PATTERNS[`normal${shots}`] = {
    shots, gap: .22, strong: shots > 1, projectileType: DEFAULT_ENEMY_PROJECTILE_TYPE,
  };
  ATTACK_PATTERNS[`fast${shots}`] = {
    shots, gap: .22, strong: true, projectileType: HIGH_SPEED_PROJECTILE_TYPE, warnOnce: true,
  };
}

// Counts are shots over time from the existing muzzle, rather than a fan of
// simultaneous bullets. Only these two regular models gain triple attacks.
for (const key of Object.keys(ENEMY_ATTACK_LOADOUTS)) {
  if (['heli', 'tank', 'ground'].includes(key.split(':')[0])) {
    ENEMY_ATTACK_LOADOUTS[key] = { primary: ['normal1', 'fast1'] };
  }
}
for (const key of ELITE_ENEMY_MODELS) {
  ENEMY_ATTACK_LOADOUTS[key] = { primary: ['normal1', 'fast1', 'normal3', 'fast3'] };
}

const gun = (...ids) => ['normal1', ...ids, 'normal10', 'fast10'];
export const BOSS_BULLET_LOADOUTS = {
  bossA: { primary: gun('normal3', 'normal5', 'fast1', 'fast3') },
  bossB: { primary: gun('normal3', 'fast1', 'fast3', 'fast5') },
  bossC: { primary: gun('normal3', 'normal5', 'fast1', 'fast5') },
  bossD: {
    armLeft: gun('normal3', 'normal5', 'fast1'),
    armRight: gun('normal3', 'fast1', 'fast3'),
    centralGatling: gun('normal3', 'normal5', 'fast1', 'fast5'),
    topPodLeft: gun('normal3', 'fast1', 'fast5'),
    topPodRight: gun('normal5', 'fast1', 'fast3'),
    frontPodLeft: gun('normal3', 'normal5', 'fast1'),
    frontPodRight: gun('fast1', 'fast3', 'fast5'),
  },
  // The existing hatch can fire bullets as well as deploy its original drones.
  bossE: { droneBay: [...gun('normal3', 'fast1', 'fast3', 'fast5'), 'drones', 'swarm'] },
  bossF: {
    leftCannon: gun('normal3', 'normal5', 'fast1'),
    rightCannon: gun('normal3', 'fast1', 'fast3'),
    leftMissilePod: gun('normal5', 'fast1', 'fast3'),
    rightMissilePod: gun('fast1', 'fast3', 'fast5'),
    laser: gun('normal3', 'normal5', 'fast1', 'fast5'),
  },
};
Object.assign(ENEMY_ATTACK_LOADOUTS, BOSS_BULLET_LOADOUTS);
ENEMY_ATTACK_LOADOUTS['bossA:boeing_ah-64d_apache_combat_helicopter'] = BOSS_BULLET_LOADOUTS.bossA;

// EASY/HARD bosses reach five shots; ten-shot attacks are HELL-exclusive.
// TUTORIAL keeps normal single shots (and Boss E's small drone deployment).
const weights = (normal1, normal3, normal5, fast1, fast3, fast5, normal10, fast10, drones, swarm) =>
  ({ single: 0, burst: 0, normal1, normal3, normal5, fast1, fast3, fast5, normal10, fast10, drones, swarm });
const settings = {
  tutorial: { maxShots: 1, weights: weights(1, 0, 0, 0, 0, 0, 0, 0, 1, 0) },
  easy: { maxShots: 5, weights: weights(12, 3, 1, 3, 1, .5, 0, 0, 6, 1) },
  hard: { maxShots: 5, weights: weights(8, 5, 3, 4, 3, 2, 0, 0, 4, 2) },
  hell: { maxShots: 10, weights: weights(5, 4, 3, 4, 3, 3, 2, 2, 3, 2) },
};
for (const [difficulty, values] of Object.entries(settings)) {
  Object.assign(ATTACK_DIFFICULTIES[difficulty], values);
}
// Remove the old drone-only weight override without discarding other fields.
if (ENEMY_ATTACK_OVERRIDES.bossE?.easy?.weights) {
  Object.assign(ENEMY_ATTACK_OVERRIDES.bossE.easy.weights, { drones: 6, swarm: 1 });
}

validateAttackLoadouts();
for (const [key, overrides] of Object.entries(ENEMY_ATTACK_OVERRIDES)) {
  const [type, variant] = key.split(':');
  for (const difficulty of Object.keys(overrides)) {
    validateAttackLoadouts({ [key]: ENEMY_ATTACK_LOADOUTS[key] || ENEMY_ATTACK_LOADOUTS[type] },
      ATTACK_PATTERNS, { [difficulty]: attackProfile(type, difficulty, variant) });
  }
}
