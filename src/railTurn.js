import * as THREE from 'three';
import { CONFIG } from './config.js';

const STRAIGHT_TOLERANCE = THREE.MathUtils.degToRad(5);

// Classify the whole corner rather than the tiny heading change in one frame.
// Use horizontal headings so climbs do not count as sharp turns.
export function getRailTurnSpeedMultiplier(curve, progress) {
  if (progress < 0 || progress >= 1 || curve.points.length < 3) return 1;
  const segmentCount = curve.points.length - 1;
  const parameter = curve.getUtoTmapping(progress) * segmentCount;
  const cornerIndex = Math.round(parameter);
  if (cornerIndex <= 0 || cornerIndex >= segmentCount) return 1;

  const incoming = curve.points[cornerIndex].clone().sub(curve.points[cornerIndex - 1]);
  const outgoing = curve.points[cornerIndex + 1].clone().sub(curve.points[cornerIndex]);
  incoming.y = outgoing.y = 0;
  if (incoming.lengthSq() === 0 || outgoing.lengthSq() === 0) return 1;
  const angleDegrees = THREE.MathUtils.radToDeg(incoming.angleTo(outgoing)) + 1e-8;
  let reductionPercent;
  if (angleDegrees >= CONFIG.player.sharpTurnAngleDegrees) {
    reductionPercent = CONFIG.player.sharpTurnSpeedReductionPercent;
  } else if (angleDegrees >= CONFIG.player.turnAngleDegrees) {
    reductionPercent = CONFIG.player.turnSpeedReductionPercent;
  } else {
    return 1;
  }

  const tangent = curve.getTangentAt(progress);
  tangent.y = 0;
  if (tangent.lengthSq() === 0) return 1;
  // Only slow down while heading through the corner, excluding its straight approaches.
  const turning = tangent.angleTo(incoming) > STRAIGHT_TOLERANCE
    && tangent.angleTo(outgoing) > STRAIGHT_TOLERANCE;
  return turning ? 1 - THREE.MathUtils.clamp(reductionPercent, 0, 100) / 100 : 1;
}
