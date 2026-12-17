import { Player } from './Player.js';

// Rollback: remove the Patch45 import from main.js and reload/rebuild.
// Restore the small, continuous rotor vibration that gives flight a sense of
// being aboard the helicopter. This only rotates the camera locally; it does
// not move the rail position, aim origin, or collision geometry.
const ROTOR_SWAY = {
  pitch: 0.0014,
  yaw: 0.0011,
  roll: 0.0018,
  pitchRate: 17,
  yawRate: 23,
  rollRate: 11,
};

const update = Player.prototype.update;
Player.prototype.update = function (...args) {
  const result = update.apply(this, args);
  const dt = Number(args[0]);
  if (!(dt > 0) || !this.camera) return result;

  // Player.update already advances flightMotionTime once per frame.
  const time = this.flightMotionTime || 0;
  this.camera.rotateX(Math.sin(time * ROTOR_SWAY.pitchRate) * ROTOR_SWAY.pitch);
  this.camera.rotateY(Math.sin(time * ROTOR_SWAY.yawRate) * ROTOR_SWAY.yaw);
  this.camera.rotateZ(Math.sin(time * ROTOR_SWAY.rollRate) * ROTOR_SWAY.roll);
  return result;
};

