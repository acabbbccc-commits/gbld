import * as THREE from 'three';

export function reverseChaseCurve(curve) {
  const clamp = t => THREE.MathUtils.clamp(t, 0, 1);
  return {
    points: [...curve.points].reverse(),
    getPointAt: t => curve.getPointAt(1 - clamp(t)),
    getTangentAt: t => curve.getTangentAt(1 - clamp(t)).negate(),
    getUtoTmapping: t => 1 - curve.getUtoTmapping(1 - clamp(t)),
  };
}

// Wait for the player to reach the endpoint before starting the next leg.
export function turnBossChase(session, dt) {
  if (!(dt > 0) || session.bossProgress > 0 || session.playerChaseProgress < 1) return false;
  const living = (session.bosses || [session.boss]).filter(boss => boss?.alive);
  if (!living.length) return false;
  session.forwardStage.curve = reverseChaseCurve(session.forwardStage.curve);
  session.chaseStage.curve = reverseChaseCurve(session.forwardStage.curve);
  session.playerChaseProgress = 0;
  session.bossProgress = 1;
  session.phase = 'chase';
  session.endpointOffset?.set(0, 0, 0);
  session.bossFPoints?.clear();
  for (const boss of living) {
    boss.attackInterval *= 0.8;
    boss.attackTimer = Math.min(boss.attackTimer ?? boss.attackInterval, boss.attackInterval);
    const flight = boss.bossFModel?.flight;
    if (flight) {
      flight.progress = 0;
      flight.phase = 'cruise';
      flight.speedMultiplier = 1;
    }
  }
  return true;
}
