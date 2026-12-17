export const SPECIAL_EASY_MODES = Object.freeze([
  'no-object-easy',
  'no-infantry-easy',
  'no-heli-easy',
]);

const SPECIAL_EASY_MODE_SET = new Set(SPECIAL_EASY_MODES);

export function isSpecialEasyMode(mode) {
  return SPECIAL_EASY_MODE_SET.has(mode);
}

export function normalizeGameMode(mode) {
  if (mode === 'tutorial' || mode === 'easy' || mode === 'hard' || mode === 'hell') return mode;
  return isSpecialEasyMode(mode) ? mode : 'easy';
}

export function baseDifficultyForMode(mode) {
  return isSpecialEasyMode(mode) ? 'easy' : normalizeGameMode(mode);
}

export function modeDisablesEnemyType(mode, type) {
  return (mode === 'no-infantry-easy' && type === 'ground') ||
    (mode === 'no-heli-easy' && type === 'heli');
}

export function filterEncounterForMode(encounter, mode) {
  const composition = encounter.composition || [encounter.type || 'ground'];
  const originalCount = encounter.count || composition.length;
  const allowed = [];
  for (let index = 0; index < originalCount; index++) {
    const type = composition[index % composition.length];
    if (!modeDisablesEnemyType(mode, type)) allowed.push(type);
  }
  if (!allowed.length) return null;
  return { ...encounter, composition: allowed, count: allowed.length };
}

export function formatGameMode(mode, fallback = 'EASY') {
  if (mode === 'no-object-easy') return 'NO OBJECT EASY';
  if (mode === 'no-infantry-easy') return 'NO INFANTRY EASY';
  if (mode === 'no-heli-easy') return 'NO HELI EASY';
  return mode ? mode.toUpperCase() : fallback;
}
