import { turnBossChase } from './bossChaseTurn.js';
import * as THREE from 'three';
import { registerBossChaseExtension } from './Patch2.js';

// Rollback: remove only the Patch10 import in main.js and rebuild/reload.
// Patch2 still owns spawning, combat, gait, shortcuts, victory and cleanup.
const CHASE_GAP = 36;
const BOSS_SPEED_RATIO = 0.8;
const clamp = value => THREE.MathUtils.clamp(value, 0, 1);

function reverseCurve(curve) {
  return {
    points: [...curve.points].reverse(),
    getPointAt: t => curve.getPointAt(1 - clamp(t)),
    getTangentAt: t => curve.getTangentAt(1 - clamp(t)).negate(),
    getUtoTmapping: t => 1 - curve.getUtoTmapping(1 - clamp(t)),
  };
}

registerBossChaseExtension({
  prepare(game, session) {
    const points = game.stageConfig.bossRoute?.pathPoints;
    const curve = points
      ? new THREE.CatmullRomCurve3(points.map(point => new THREE.Vector3(...point)), false, 'catmullrom', 0.5)
      : reverseCurve(game.stage.curve);
    // Keep the world Stage and its original rail intact for restart/title/map
    // resources. Only movement receives this separate view of the boss rail.
    const totalLength = points ? curve.getLength() : game.stageConfig.totalLength;
    const forwardStage = Object.create(game.stage);
    forwardStage.curve = curve;
    forwardStage.config = { ...game.stageConfig, totalLength, finishProgress: 1 };
    session.forwardStage = forwardStage;
    session.chaseStage = { curve: reverseCurve(curve) };
    session.playerChaseProgress = 0;
    session.chaseLength = totalLength;
    session.chaseGap = Math.min(CHASE_GAP / totalLength, 0.15);
    // New rails start the boss ahead of the player. Legacy rails retain their
    // original spawn point and wait until the boss opens the chasing gap.
    session.bossProgress = points ? 1 - session.chaseGap : 1;
  },

  updatePlayer(player, session, updateRail, dt, input, effects, stage) {
    turnBossChase(session, dt);
    session.bossProgress = Math.max(0, session.bossProgress -
      stage.config.railSpeed * BOSS_SPEED_RATIO * dt / session.chaseLength);
    const config = player.stageConfig;
    player.railProgress = session.playerChaseProgress;
    try {
      updateRail.call(player, dt, input, effects, session.forwardStage, stage.config.railSpeed, {
        fixedHover: false,
        maxProgress: session.bossProgress === 0 ? 1 : Math.max(0, 1 - session.bossProgress - session.chaseGap),
      });
      session.playerChaseProgress = player.railProgress;
    } finally {
      // Public progress, HUD, logging and both result screens stay at 100%.
      // Boss and player travel use their own counters, including at the end.
      player.railProgress = 1;
      player.stageConfig = config;
    }
  },
});
