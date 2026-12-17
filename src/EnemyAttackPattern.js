// One sequencer per enemy (or per weapon for independent weapon controllers).
// It only selects the gap inside a burst; callers own aim, projectile creation,
// simulation time and the normal cooldown after the final shot.
export class EnemyAttackPattern {
  constructor({ shotCounts, shotInterval }) {
    if (!Array.isArray(shotCounts) || !shotCounts.length ||
        Array.from(shotCounts).some(count => !Number.isSafeInteger(count) || count < 1)) {
      throw new Error('Enemy attack pattern shotCounts must be a non-empty array of positive integers');
    }
    if (!Number.isFinite(shotInterval) || shotInterval <= 0) {
      throw new Error('Enemy attack pattern shotInterval must be positive');
    }
    this.shotCounts = [...shotCounts];
    this.shotInterval = shotInterval;
    this.nextAttack = 0;
    this.remaining = 0;
  }

  // Call once for each generated attack. null means keep the caller's normal
  // cooldown, including its difficulty, randomness and endpoint acceleration.
  afterShot() {
    if (this.remaining > 0) {
      this.remaining -= 1;
    } else {
      this.remaining = this.shotCounts[this.nextAttack] - 1;
      this.nextAttack = (this.nextAttack + 1) % this.shotCounts.length;
    }
    return this.remaining > 0 ? this.shotInterval : null;
  }
}
