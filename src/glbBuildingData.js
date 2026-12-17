export const SHIBUYA_GLB_Y_OFFSET = 77.1;

// The city contains surveyed elevations, while the game uses a flat street
// plane. Align each feature's base with that plane without changing its height.
export function alignGlbBuildingBases(root, groundLevel = 0) {
  const bases = new Map(extractGlbBuildingFootprints(root).map(building =>
    [building.featureId, building.minY]));
  root.traverse(mesh => {
    if (!mesh.isMesh) return;
    const positions = mesh.geometry?.getAttribute('position');
    const ids = mesh.geometry?.getAttribute('_feature_id_0') ||
      mesh.geometry?.getAttribute('_FEATURE_ID_0') || mesh.geometry?.getAttribute('feature_id_0');
    if (!positions || !ids || positions.count !== ids.count) return;
    // Convert a world-space vertical displacement into the mesh's local space.
    const m = mesh.matrixWorld.elements;
    const determinant = m[0] * (m[5] * m[10] - m[9] * m[6]) -
      m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
    const dx = (m[8] * m[6] - m[4] * m[10]) / determinant;
    const dy = (m[0] * m[10] - m[8] * m[2]) / determinant;
    const dz = (m[4] * m[2] - m[0] * m[6]) / determinant;
    mesh.geometry = mesh.geometry.clone();
    const adjusted = mesh.geometry.getAttribute('position');
    for (let i = 0; i < adjusted.count; i++) {
      const base = bases.get(Math.round(ids.getX(i)));
      if (base === undefined) continue;
      const offset = groundLevel - base;
      adjusted.setXYZ(i, positions.getX(i) + dx * offset,
        positions.getY(i) + dy * offset, positions.getZ(i) + dz * offset);
    }
    adjusted.needsUpdate = true;
    mesh.geometry.computeBoundingBox();
    mesh.geometry.computeBoundingSphere();
  });
}

function convexHull(points) {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const unique = [];
  for (const point of sorted) {
    const previous = unique.at(-1);
    if (!previous || Math.hypot(point[0] - previous[0], point[1] - previous[1]) > 0.015) {
      unique.push(point);
    }
  }
  if (unique.length < 3) return [];

  const cross = (origin, a, b) =>
    (a[0] - origin[0]) * (b[1] - origin[1]) - (a[1] - origin[1]) * (b[0] - origin[0]);
  const lower = [];
  for (const point of unique) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), point) <= 0) lower.pop();
    lower.push(point);
  }
  const upper = [];
  for (let i = unique.length - 1; i >= 0; i--) {
    const point = unique[i];
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), point) <= 0) upper.pop();
    upper.push(point);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

/**
 * Build in-memory building footprints from the GLB's EXT_mesh_features vertex IDs.
 * The returned rings are conservative convex hulls in world-space X/Z coordinates.
 */
export function extractGlbBuildingFootprints(root) {
  root.updateMatrixWorld(true);
  const features = new Map();

  root.traverse(mesh => {
    if (!mesh.isMesh) return;
    const positions = mesh.geometry?.getAttribute('position');
    const featureIds = mesh.geometry?.getAttribute('_feature_id_0') ||
      mesh.geometry?.getAttribute('_FEATURE_ID_0') ||
      mesh.geometry?.getAttribute('feature_id_0');
    if (!positions || !featureIds || featureIds.count !== positions.count) return;

    const matrix = mesh.matrixWorld.elements;
    for (let index = 0; index < positions.count; index++) {
      const featureId = Math.round(featureIds.getX(index));
      if (!Number.isFinite(featureId) || featureId < 0) continue;

      const x = positions.getX(index);
      const y = positions.getY(index);
      const z = positions.getZ(index);
      const worldX = matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12];
      const worldY = matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13];
      const worldZ = matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14];
      let feature = features.get(featureId);
      if (!feature) {
        feature = { featureId, points: [], minY: Infinity, maxY: -Infinity };
        features.set(featureId, feature);
      }
      feature.points.push([worldX, worldZ]);
      feature.minY = Math.min(feature.minY, worldY);
      feature.maxY = Math.max(feature.maxY, worldY);
    }
  });

  const buildings = [];
  for (const feature of features.values()) {
    const ring = convexHull(feature.points);
    if (ring.length < 3) continue;
    const xs = ring.map(point => point[0]);
    const zs = ring.map(point => point[1]);
    buildings.push({
      id: `glb-building-${feature.featureId}`,
      featureId: feature.featureId,
      name: `Building ${feature.featureId}`,
      footprint: [ring],
      minX: Math.min(...xs),
      maxX: Math.max(...xs),
      minZ: Math.min(...zs),
      maxZ: Math.max(...zs),
      minY: feature.minY,
      maxY: feature.maxY,
      height: Math.max(1, feature.maxY - feature.minY),
      roofY: feature.maxY,
    });
  }
  buildings.sort((a, b) => a.featureId - b.featureId);
  if (!buildings.length) {
    throw new Error('No building feature IDs were found in the GLB. A GLB containing EXT_mesh_features is required.');
  }
  return buildings;
}
