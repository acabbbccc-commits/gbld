// All boss HP values are balanced from this shared base. The difficulty
// multiplier in Enemy.js still doubles the value on HELL.
const SHARED_BOSS_BASE_HP = 4500;

export const CONFIG = {
  player: {
    movementSpeedMultiplier: 2, // Multiplies each route's railSpeed.
    turnAngleDegrees: 40, // Turn threshold. Applies up to the sharp-turn threshold.
    turnSpeedReductionPercent: 30, // Turn speed reduction percentage. 0-100%.
    sharpTurnAngleDegrees: 80, // Sharp-turn threshold. Must be greater than the normal turn threshold.
    sharpTurnSpeedReductionPercent: 50, // Sharp-turn speed reduction percentage. 0-100%.
    maxLives: 10,            // Increased lives to 10
    startingLives: { tutorial: 30, easy: 30, hard: 10, hell: 3 },
    invincibleTime: 1.5,
    aimSensitivity: 1.0,
    aimSmoothing: 0.08,
    aimRangeX: 15,
    aimRangeY: 30,           // Increased to aim further down
    cameraFollowSpeed: 0.03,
    cameraFollowAmount: 2.0,
  },

  killStreak: {
    // Time allowed between consecutive kills, in seconds.
    windowSeconds: { tutorial: 10.0, easy: 10.0, hard: 8.0, hell: 6.0 },
    // Per-difficulty streak thresholds; growth is added to the step as thresholds rise.
    lifeRewards: {
      tutorial: { firstAt: 3, step: 3, stepGrowth: 0 },
      easy: { firstAt: 3, step: 3, stepGrowth: 0 },
      hard: { firstAt: 10, step: 10, stepGrowth: 0 },
      hell: { firstAt: 10, step: 10, stepGrowth: 0 },
    },
    livesPerReward: 1,
  },

  weapon: {
    maxRange: 80,           // Maximum shot distance from the camera.
    fireRate: 0.1,
    projectileSpeed: 300,
    damage: 25,
    headshotMultiplier: 3.0,
    recoilAmount: 0.15,
    recoilRecovery: 0.9,
    tracerLength: 2.0,
    tracerLifetime: 0.08,
    spread: 0.01,
  },

  missile: {
    maxRange: 80,           // Maximum travel distance from the muzzle.
    initialAmmo: { tutorial: 8, easy: 8, hard: 4, hell: 1 },
    objectRewardEvery: { tutorial: 3, easy: 3, hard: 3, hell: 3 },
    damage: 60,
    blastEffectSize: 6.4,
    speed: 280,
    exhaustDuration: 0.2,
  },

  building: {
    hp: 140, // Base building HP. Doubled on hell difficulty.
  },

  // Optional patterns for enemies using Enemy.attackTimer's single-shot path.
  // [1, 3] alternates single / triple; [3] repeats triples. Other types opt in
  // by adding an entry. An enemy.attackPattern overrides its type; null disables.
  enemyAttackPatterns: {
    bossC: { shotCounts: [1, 3], shotInterval: 0.09 },
  },

  enemy: {
    maxSpawnDistance: 50,   // Maximum distance from the player's arrival point.
    heli: {
      hp: 50,
      speed: 8,
      attackInterval: 5.0 / 1.5,
      projectileSpeed: 11,
      damage: 1,
      scoreValue: 100,
      spawnDistance: 40,
      spawnHeight: { min: 18, max: 30 }, // Random height above ground for each helicopter.
      size: 2.5,
    },
    tank: {
      hp: 70, speed: 0.7, attackInterval: 2.8, projectileSpeed: 9,
      damage: 1, scoreValue: 120, size: 3.2,
    },
    ground: {
      hp: 70,
      speed: 0,
      attackInterval: 1.7,
      projectileSpeed: 10,
      damage: 1,
      scoreValue: 50,
      size: 1.5,
      spawnDistance: 30,
    },
    bossA: {
      displayName: 'Boss A',
      hp: SHARED_BOSS_BASE_HP,
      speed: 5,
      attackInterval: 0.45,
      projectileSpeed: 13,
      damage: 1,
      scoreValue: 500,
      size: 12,
      spawnDistance: 80,
    },
    bossE: {
      displayName: 'Boss E', hp: SHARED_BOSS_BASE_HP, speed: 5,
      attackInterval: 0.3, projectileSpeed: 13, damage: 1,
      scoreValue: 2000, size: 12, spawnDistance: 80,
      weapons: [
        { id: 'droneBay', projectileType: 'micro-drone', speed: 30, damage: 1, burstCountMin: 3, burstCountMax: 8, burstInterval: 0.03, enabled: true },
      ],
    },
    bossF: {
      displayName: 'Boss F', hp: SHARED_BOSS_BASE_HP, speed: 5,
      attackInterval: .425, projectileSpeed: 13, damage: 1,
      scoreValue: 2200, size: 12, spawnDistance: 80, flightHeight: 14,
      dragonflyFlight: {
        enabled: true, diveDepth: 4, railBufferDistance: 6, playerKeepOutDistance: 20,
        cruiseDuration: 1.2, brakeDuration: .3, hoverDuration: 1.05,
        descentDuration: .75, dashDuration: .65, dashSpeedMultiplier: 3.2,
      },
      // Assign projectileType independently after registering a bullet type.
      // IDs remain stable for runtime assignment and weapon-specific effects.
      weapons: [
        { id: 'leftCannon', projectileType: 'existing', speed: 13, damage: 1 },
        { id: 'rightCannon', projectileType: 'existing', speed: 13, damage: 1 },
        { id: 'leftMissilePod', projectileType: 'existing', speed: 13, damage: 1 },
        { id: 'rightMissilePod', projectileType: 'existing', speed: 13, damage: 1 },
        { id: 'laser', projectileType: 'existing', speed: 19, damage: 2 },
      ],
    },
    bossB: {
      displayName: 'Boss B',
      hp: SHARED_BOSS_BASE_HP,
      speed: 10.5,
      attackInterval: 1.2,
      projectileSpeed: 19,
      damage: 2,
      scoreValue: 1800,
      size: 12,
      spawnDistance: 105,
    },
    // Spider model size is independent of Boss B's shared combat parameters.
    bossC: { size: 9.6 },
    bossD: {
      displayName: 'Boss D', hp: SHARED_BOSS_BASE_HP, speed: 0,
      attackInterval: 1.2, projectileSpeed: 19, damage: 1,
      scoreValue: 2000, size: 12, spawnDistance: 105,
      // Each mount owns its recipe ID and cooldown; the default recipe is the
      // same enemy bullet already used by the game (including Patch11).
      weapons: {
        armLeft: { mount: 'ArmGun_Left', projectileType: 'existing', fireInterval: 1.5, initialDelay: .6 },
        armRight: { mount: 'ArmGun_Right', projectileType: 'existing', fireInterval: 1.5, initialDelay: 1.05 },
        centralGatling: { mount: 'CentralGun', projectileType: 'existing', fireInterval: 1.8, initialDelay: 1.5 },
        topPodLeft: { mount: 'TopPod_Left', projectileType: 'existing', fireInterval: 3, initialDelay: 2.2 },
        topPodRight: { mount: 'TopPod_Right', projectileType: 'existing', fireInterval: 3, initialDelay: 2.8 },
        frontPodLeft: { mount: 'FrontPod_Left', projectileType: 'existing', fireInterval: 3.6, initialDelay: 3.5 },
        frontPodRight: { mount: 'FrontPod_Right', projectileType: 'existing', fireInterval: 3.6, initialDelay: 4.1 },
      },
    },
  },

  effects: {
    cameraShakeIntensity: 0.3,
    cameraShakeDecay: 0.9,
    hitShakeIntensity: 0.5,
    hitStopDuration: 0.03,
    muzzleFlashDuration: 0.05,
    muzzleFlashSize: 1.5,
    explosionDuration: 0.78,
    explosionMaxSize: 4,
    damageFlashDuration: 0.15,
    hitMarkerDuration: 0.4,
    warningFlashRate: 5,
  },

  rendering: {
    fogNear: 50,
    fogFar: 250,
    fogColor: 0x1a1a2e,
    ambientLightColor: 0x404060,
    ambientLightIntensity: 0.6,
    directionalLightColor: 0xffffff,
    directionalLightIntensity: 0.8,
    skyColor: 0x0a0a1e,
  }
};
