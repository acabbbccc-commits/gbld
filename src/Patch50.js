import { registerParts } from './partsRegistry.js';

// Rollback: remove this patch's import from main.js, then rebuild/reload.
// Fire-rate tradeoffs reduce rocket blast radius; machine-gun range is unchanged.
export const ATTACK_PARTS = Object.freeze([
  { id: 'p50-assault-feed', name: 'Assault Feed',
    description: 'Machine-gun fire rate +35%; rocket blast radius -20%.',
    fireRateMultiplier: 1.35, blastMultiplier: 0.8 },
  { id: 'p50-long-barrel', name: 'Long Barrel',
    description: 'Machine-gun fire rate -20%.',
    fireRateMultiplier: 0.8 },
  { id: 'p50-balanced-drive', name: 'Balanced Drive',
    description: 'Machine-gun fire rate +10%.',
    fireRateMultiplier: 1.1 },
  { id: 'p50-burst-feed', name: 'Burst Feed',
    description: 'Machine-gun fire rate +60%; rocket blast radius -40%.',
    fireRateMultiplier: 1.6, blastMultiplier: 0.6 },
].map(part => Object.freeze({ ...part, category: 'attack' })));

// Signed costs/reductions use Patch23's existing arithmetic: negative livesCost
// grants a starting life; negative resupplyReduction increases the requirement.
export const SPECIAL_PARTS = Object.freeze([
  { id: 'p50-supply-priority', name: 'Supply Priority',
    description: 'Resupply needs 2 fewer street objects (minimum 1). Starting lives -1.',
    resupplyReduction: 2, livesCost: 1 },
  { id: 'p50-combo-extender', name: 'Combo Extender',
    description: 'Kill-streak time window +50%. Starting lives -1.',
    streakMultiplier: 1.5, livesCost: 1 },
  { id: 'p50-rescue-beacon', name: 'Rescue Beacon',
    description: 'Kill-streak life reward: 1 to 2. Time window -25%.',
    lifeReward: 2, streakMultiplier: 0.75 },
  { id: 'p50-survival-kit', name: 'Survival Kit',
    description: 'Starting lives +1. Resupply needs 2 more street objects.',
    livesCost: -1, resupplyReduction: -2 },
  { id: 'p50-sustain-support', name: 'Sustain Support',
    description: 'Resupply needs 1 fewer street object (minimum 1). Kill-streak time window -20%.',
    resupplyReduction: 1, streakMultiplier: 0.8 },
  { id: 'p50-combo-support', name: 'Combo Support',
    description: 'Kill-streak time window +30%. Resupply needs 1 more street object.',
    streakMultiplier: 1.3, resupplyReduction: -1 },
  { id: 'p50-ace-certification', name: 'Ace Certification',
    description: 'Kill-streak life reward: 1 to 3. Time window -40%. Starting lives -1.',
    lifeReward: 3, streakMultiplier: 0.6, livesCost: 1 },
].map(part => Object.freeze({ ...part, category: 'special' })));

registerParts([...ATTACK_PARTS, ...SPECIAL_PARTS]);
