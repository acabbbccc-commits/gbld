import * as THREE from 'three';

// Decorative streets follow the flight route; these are not surveyed road data.
export const GROUND_DEFAULTS = Object.freeze({
  roadWidth: 7,
  sidewalkWidth: 1.8,
  sidewalkHeight: 0.16,
  curbWidth: 0.18,
  sampleSpacing: 1,
  dashLength: 3,
  dashGap: 5,
  crossingSpacing: 65,
  crossingLength: 4,
  stripeWidth: 0.45,
  stripeGap: 0.4,
  padding: 35,
  groundColor: 0x303735,
  roadColor: 0x252a30,
  sidewalkColor: 0x777c80,
  curbColor: 0xb3b5ad,
  markingColor: 0xeee9d6,
  centerColor: 0xd7ac48,
});

/** Owns all street scenery. Widths/heights/spacing are in world units (meters). */
export class Ground {
  constructor({ curve, additionalCurves = [], buildings = [], groundLevel = 0, isInsideBuilding = () => false, options = {} }) {
    this.options = { ...GROUND_DEFAULTS, ...options };
    const o = this.options;
    for (const key of ['roadWidth', 'sidewalkWidth', 'sidewalkHeight', 'curbWidth', 'sampleSpacing',
      'dashLength', 'dashGap', 'crossingSpacing', 'crossingLength', 'stripeWidth', 'stripeGap', 'padding']) {
      if (!Number.isFinite(o[key]) || o[key] <= 0) throw new Error(`Invalid Ground option: ${key}`);
    }
    this.group = new THREE.Group();
    this.group.name = 'Ground';
    const layers = new Map();
    const layer = (name, color) => {
      const value = { name, color, positions: [] };
      layers.set(name, value);
      return value;
    };
    const asphalt = layer('road', o.roadColor);
    const sidewalk = layer('sidewalk', o.sidewalkColor);
    const curb = layer('curb', o.curbColor);
    const white = layer('road-markings', o.markingColor);
    const center = layer('center-line', o.centerColor);
    // Each rail has its own samples and markings, sharing one terrain/layer set.
    const paths = [curve, ...additionalCurves].map(pathCurve => {
      const length = pathCurve.getLength();
      const count = Math.max(1, Math.ceil(length / o.sampleSpacing));
      const frames = [];
      for (let i = 0; i <= count; i++) {
        const t = i / count;
        const point = pathCurve.getPointAt(t);
        const tangent = pathCurve.getTangentAt(t);
        const normal = new THREE.Vector3(-tangent.z, 0, tangent.x);
        if (normal.lengthSq() < 1e-8) normal.set(1, 0, 0);
        normal.normalize();
        frames.push({ point, normal, distance: t * length });
      }
      return frames;
    });
    const xs = paths.flatMap(frames => frames.map(f => f.point.x));
    const zs = paths.flatMap(frames => frames.map(f => f.point.z));
    for (const b of buildings) { xs.push(b.minX, b.maxX); zs.push(b.minZ, b.maxZ); }
    // Reduce instead of spreading so large maps do not exceed argument limits.
    const minX = xs.reduce((a, b) => Math.min(a, b), Infinity) - o.padding;
    const maxX = xs.reduce((a, b) => Math.max(a, b), -Infinity) + o.padding;
    const minZ = zs.reduce((a, b) => Math.min(a, b), Infinity) - o.padding;
    const maxZ = zs.reduce((a, b) => Math.max(a, b), -Infinity) + o.padding;
    const base = new THREE.Mesh(new THREE.PlaneGeometry(maxX - minX, maxZ - minZ),
      new THREE.MeshPhongMaterial({ color: o.groundColor }));
    base.name = 'terrain';
    base.rotation.x = -Math.PI / 2;
    base.position.set((minX + maxX) / 2, groundLevel - 0.04, (minZ + maxZ) / 2);
    base.receiveShadow = true;
    this.group.add(base);

    const vertex = (frame, offset, height) => [
      frame.point.x + frame.normal.x * offset, groundLevel + height,
      frame.point.z + frame.normal.z * offset,
    ];
    const strip = (target, a, b, left, right, height) => {
      const points = [vertex(a, left, height), vertex(a, right, height),
        vertex(b, right, height), vertex(b, left, height)];
      // Skip small strips near buildings, including their edges and center.
      const probes = [...points];
      for (let i = 0; i < 4; i++) {
        const p = points[i], q = points[(i + 1) % 4];
        probes.push([(p[0] + q[0]) / 2, height, (p[2] + q[2]) / 2]);
      }
      probes.push([(points[0][0] + points[2][0]) / 2, height, (points[0][2] + points[2][2]) / 2]);
      if (probes.some(p => isInsideBuilding(p[0], p[2], 0.25))) return;
      for (const i of [0, 1, 2, 0, 2, 3]) target.positions.push(...points[i]);
    };
    const half = o.roadWidth / 2;
    for (const frames of paths) {
      for (let i = 1; i < frames.length; i++) {
        const a = frames[i - 1], b = frames[i];
        const d = (a.distance + b.distance) / 2;
        // Build in narrow bands so a building only removes the affected street edge.
        const bands = Math.ceil(o.roadWidth / o.sampleSpacing);
        for (let band = 0; band < bands; band++) {
          strip(asphalt, a, b, -half + band * o.roadWidth / bands,
            -half + (band + 1) * o.roadWidth / bands, 0);
        }
        for (const side of [-1, 1]) {
          const edge = side * half;
          strip(sidewalk, a, b, edge, edge + side * o.sidewalkWidth, o.sidewalkHeight);
          strip(curb, a, b, edge, edge + side * o.curbWidth, o.sidewalkHeight + 0.005);
          strip(white, a, b, side * (half - 0.3), side * (half - 0.2), 0.012);
        }
        const crossing = d % o.crossingSpacing < o.crossingLength && d > o.crossingSpacing / 2;
        if (crossing) {
          for (let x = -half + 0.5; x + o.stripeWidth <= half - 0.5; x += o.stripeWidth + o.stripeGap) {
            strip(white, a, b, x, x + o.stripeWidth, 0.018);
          }
        } else if (d % (o.dashLength + o.dashGap) < o.dashLength) {
          strip(center, a, b, -0.06, 0.06, 0.015);
        }
      }
    }
    for (const { name, color, positions } of layers.values()) {
      if (!positions.length) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.computeVertexNormals();
      const mesh = new THREE.Mesh(geometry, new THREE.MeshPhongMaterial({ color, side: THREE.DoubleSide }));
      mesh.name = name;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
  }

  dispose() {
    this.group.removeFromParent();
    this.group.traverse(object => {
      if (!object.isMesh) return;
      object.geometry.dispose();
      object.material.dispose();
    });
    this.group.clear();
  }
}
