function surfaceHeight(motion, point) {
  if (!point || !Array.isArray(motion.surfacePath)) return 0;
  let height = 0, nearest = motion.surfaceWidth || 6;
  for (let i = 1; i < motion.surfacePath.length; i++) {
    const a = motion.surfacePath[i - 1], b = motion.surfacePath[i];
    const dx = b[0] - a[0], dz = b[2] - a[2];
    const t = Math.max(0, Math.min(1, ((point.x - a[0]) * dx + (point.z - a[2]) * dz) / (dx * dx + dz * dz || 1)));
    const distance = Math.hypot(point.x - a[0] - t * dx, point.z - a[2] - t * dz);
    if (distance > nearest) continue;
    nearest = distance;
    height = a[1] + (b[1] - a[1]) * t;
  }
  return height;
}

// Keep the hover cycle continuous at entry and blend back onto the moving rail.
// Bridge routes supply a local road surface; existing routes use ground zero.
export function updateAltitudeMotion(state, motion, railHeight, currentHeight, hovering, dt, railPoint = null) {
  if (!motion || !Number.isFinite(motion.minHeight) || !Number.isFinite(motion.maxHeight) ||
      motion.maxHeight <= motion.minHeight || !(motion.hoverPeriod > 0)) return railHeight;
  const base = surfaceHeight(motion, railPoint);
  const min = base + motion.minHeight, max = base + motion.maxHeight;
  if (hovering) {
    if (state.phase == null) {
      const fraction = Math.max(0, Math.min(1, (currentHeight - min) / (max - min)));
      state.phase = Math.acos(1 - 2 * fraction);
    }
    state.phase += dt * Math.PI * 2 / motion.hoverPeriod;
    const height = min + (max - min) * (1 - Math.cos(state.phase)) / 2;
    state.offset = height - railHeight;
    return height;
  }
  state.phase = null;
  state.offset = (state.offset || 0) * Math.exp(-dt * 2);
  return Math.max(min, Math.min(max, railHeight + state.offset));
}
