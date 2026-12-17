import { CONFIG } from './config.js';

// Marker centers use the gun's camera-origin range, including altitude.
export function isEnemyMarkerInRange(position, camera) {
  return position.distanceToSquared(camera.position) <= CONFIG.weapon.maxRange ** 2;
}
