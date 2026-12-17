import { Enemy } from './Enemy.js';
import { AttackSelector, attackIntervalFor } from './EnemyAttackLoadouts.js';
import { setHighSpeedFireMode } from './Patch22.js';

// Registered after existing patches so every active enemy uses one loadout.
const states = new WeakMap();
Enemy.prototype.getConfiguredAttackInterval = function() { return attackIntervalFor(this); };
const update = Enemy.prototype.update;
Enemy.prototype.update = function(dt, target, camera) {
  if (!(dt > 0)) return null;
  if (!this.alive || this.markedForRemoval) { states.delete(this); return update.call(this, dt, target, camera); }
  let director = states.get(this);
  const variant = this.modelId || this.mesh.userData.tankModelId || this.variant;
  if (!director || director.variant !== variant) {
    director = new AttackSelector(this.type, this.difficulty, Math.random, variant);
    director.variant = variant; // Direct chase spawns can receive their GLB after the first update.
    states.set(this, director);
    this.attackInterval = attackIntervalFor(this);
    this.attackTimer = Math.max(this.attackTimer, director.profile.firstDelay);
    setHighSpeedFireMode(this, 'off');
  }
  if (!this.isPassive) director.advance(dt);
  const weaponIds = Object.keys(director.loadout);
  // Select before doors open; existing mount animation and shot validation remain authoritative.
  for (const id of weaponIds) director.state(id);
  for (const weapon of this.bossEWeapons || []) {
    const pattern = director.state(weapon.id).pattern;
    weapon.burstCountMin = weapon.burstCountMax = pattern.drones ?? 1;
  }
  const own = Object.getOwnPropertyDescriptor(this, 'attackPattern');
  this.attackPattern = null; // Patch12 must not also shorten the same timers.
  let attack;
  try { attack = update.call(this, dt, target, camera); }
  finally { if (own) Object.defineProperty(this, 'attackPattern', own); else delete this.attackPattern; }
  this.attackWarning = !this.isPassive && this.attackTimer < director.profile.warning;
  if (!attack) return attack;
  const input = attack.shots || [attack];
  const accepted = [], handled = new Set(), selected = new Map();
  for (const shot of input) {
    const id = shot.weaponId || 'primary';
    if (!director.loadout[id]) continue;
    if (!handled.has(id) && handled.size >= director.profile.maxWeapons) continue;
    // A batch (notably drones) must retain the first shot's selection even
    // when fired() has already completed that attack.
    if (!selected.has(id)) selected.set(id, { ...director.state(id) });
    const state = selected.get(id);
    shot.patternId = state.id;
    if (state.pattern.projectileType) shot.projectileType = state.pattern.projectileType;
    if (state.pattern.warnOnce) shot.highSpeedBurst = state.token;
    shot.sourceEnemyType = this.type;
    // Infantry's old high-speed override is disabled for this explicit loadout.
    shot.loadoutControlled = true;
    accepted.push(shot);
    if (handled.has(id)) continue; // A drone swarm consumes one pattern, not one per drone.
    handled.add(id);
    const gap = director.fired(id);
    const weapon = this.weaponController?.weapons.get(id);
    if (weapon && gap !== null) weapon.timer = gap;
    else if (!weapon && gap !== null) {
      this.attackTimer = gap;
      if (this.bossFWeapons) this.bossShotIndex--; // Finish this mount's burst before selecting the next mount.
    }
  }
  return accepted.length ? (attack.shots ? { ...accepted[0], shots: accepted } : accepted[0]) : null;
};
