// World-space centre line of the central Rainbow Bridge in the paired Daiba
// assets. Heights come from the loaded mesh, including the common GLB offset.
const BRIDGE_CENTRE_LINE = [
    [-1050, -215], [-430, -50], [-350, -29], [-300, -18],
    [-250, -5], [-200, 4], [-150, 7], [-100, 1], [-50, -9], [-16, -20],
];
const EXIT = [160, -96];

export function createDaibaBridgePassage(THREE, model) {
    const bridge = model.getObjectByName('daiba_bridge.glb');
    if (!bridge) throw new Error('Rainbow Bridge model was not found.');
    model.updateMatrixWorld(true);
    const ray = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);
    const normalMatrix = new THREE.Matrix3();
    const structureIds = new Set();
    const samples = [];
    const materials = new Map();
    bridge.traverse(mesh => {
        if (!mesh.isMesh) return;
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
            if (!materials.has(material)) materials.set(material, material.side);
            material.side = THREE.DoubleSide; // Include overhead beam undersides.
        }
    });
    try {
        for (let leg = 0; leg < BRIDGE_CENTRE_LINE.length - 1; leg++) {
            const a = BRIDGE_CENTRE_LINE[leg], b = BRIDGE_CENTRE_LINE[leg + 1];
            const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4);
            for (let i = 0; i <= steps; i++) {
                if (leg && i === 0) continue;
                const x = a[0] + (b[0] - a[0]) * i / steps;
                const z = a[1] + (b[1] - a[1]) * i / steps;
                ray.set(new THREE.Vector3(x, 200, z), down);
                const hits = ray.intersectObject(bridge, true);
                // The upper road deck is below 85 m; tower crossbeams are
                // above it. Select the road, then retain the overhead limit.
                const deck = hits.find(hit => {
                    normalMatrix.getNormalMatrix(hit.object.matrixWorld);
                    return hit.point.y > 30 && hit.point.y < 85 &&
                        hit.face.normal.clone().applyMatrix3(normalMatrix).normalize().y > 0.9;
                });
                if (!deck) throw new Error('Could not identify the Rainbow Bridge road surface.');
                for (const hit of hits) {
                    const ids = hit.object.geometry.getAttribute('_feature_id_0') ||
                        hit.object.geometry.getAttribute('_FEATURE_ID_0') ||
                        hit.object.geometry.getAttribute('feature_id_0');
                    if (ids) structureIds.add(Math.round(ids.getX(hit.face.a)));
                }
                const ceiling = hits.filter(hit => hit.point.y > deck.point.y + 1);
                samples.push({ x, z, deckY: deck.point.y,
                    ceilingY: ceiling.length ? Math.min(...ceiling.map(hit => hit.point.y)) : null });
            }
        }
    } finally {
        for (const [material, side] of materials) material.side = side;
    }
    // Leave the approach in open space and descend gradually to a safe street
    // anchor, instead of dropping to ground level at the last bridge vertex.
    const last = samples.at(-1);
    const steps = Math.ceil(Math.hypot(EXIT[0] - last.x, EXIT[1] - last.z) / 4);
    for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const ease = t * t * (3 - 2 * t);
        samples.push({ x: last.x + (EXIT[0] - last.x) * t,
            z: last.z + (EXIT[1] - last.z) * t,
            deckY: last.deckY * (1 - ease), ceilingY: null });
    }
    return {
        samples,
        structureIds: [...structureIds],
        halfWidth: 6,
        // Both ends of the main span must be reached above the roadway.
        gates: [samples[0], samples.find(sample => sample.x >= -450)],
    };
}
