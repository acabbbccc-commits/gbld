// WebGPU computes independent integer-grid geometry queries in bounded tiles.
// Exact collision/curve checks remain in routeGenerator.js. A value of 2 marks
// corridor thresholds that require the CPU's double-precision calculation.
export async function prepareGpuSpatial({ buildings, worldBounds, isDaibaMap }, onProgress = () => {}, { allowSoftware = false } = {}) {
    if (!globalThis.navigator?.gpu) throw new Error('WebGPU Unsupported');
    const adapter = await timed(navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }));
    if (!adapter || (!allowSoftware && adapter.info?.isFallbackAdapter)) throw new Error('Hardware GPU cannot use');
    const device = await timed(adapter.requestDevice());
    const buffers = [];
    let lost = null;
    device.lost.then(info => { lost = info.message || 'GPU device lost'; });
    try {
        const minX = Math.floor(worldBounds.minX), minZ = Math.floor(worldBounds.minZ);
        const width = Math.ceil(worldBounds.maxX) - minX + 1;
        const height = Math.ceil(worldBounds.maxZ) - minZ + 1;
        const count = width * height;
        if (!Number.isSafeInteger(count) || count <= 0 || count > 16000000) throw new Error('GPU Compute area exceeds the limit');
        const cellMinX = Math.floor((minX - 120) / 48), cellMinZ = Math.floor((minZ - 120) / 48);
        const cellWidth = Math.floor((minX + width + 120) / 48) - cellMinX + 1;
        const cellHeight = Math.floor((minZ + height + 120) / 48) - cellMinZ + 1;
        const cells = Array.from({ length: cellWidth * cellHeight }, () => []);
        const vertices = [], boxes = [], rings = [];
        buildings.forEach((b, id) => {
            rings.push(vertices.length / 2, b.ring.length);
            for (const vertex of b.ring) vertices.push(vertex[0], vertex[1]);
            boxes.push(b.minX, b.minZ, b.maxX, b.maxZ);
            for (let x = Math.floor(b.minX / 48); x <= Math.floor(b.maxX / 48); x++) {
                for (let z = Math.floor(b.minZ / 48); z <= Math.floor(b.maxZ / 48); z++) {
                    const cx = x - cellMinX, cz = z - cellMinZ;
                    if (cx >= 0 && cx < cellWidth && cz >= 0 && cz < cellHeight) cells[cz * cellWidth + cx].push(id);
                }
            }
        });
        const offsets = [0], ids = [];
        for (const cell of cells) { ids.push(...cell); offsets.push(ids.length); }
        const upload = (array, usage = GPUBufferUsage.STORAGE) => {
            const buffer = device.createBuffer({ size: Math.max(4, array.byteLength), usage: usage | GPUBufferUsage.COPY_DST });
            buffers.push(buffer);
            if (array.byteLength) device.queue.writeBuffer(buffer, 0, array);
            return buffer;
        };
        const inputs = [upload(new Float32Array(vertices)), upload(new Float32Array(boxes)),
            upload(new Uint32Array(rings)), upload(new Uint32Array(offsets)), upload(new Uint32Array(ids))];
        const tileSize = 65536;
        const params = upload(new Int32Array(12), GPUBufferUsage.UNIFORM);
        const output = device.createBuffer({ size: tileSize * 8, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
        const readback = device.createBuffer({ size: tileSize * 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        buffers.push(output, readback);
        device.pushErrorScope('validation');
        const module = device.createShaderModule({ code: shader });
        const pipeline = await timed(device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } }));
        const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
            entries: [...inputs, params, output].map((buffer, binding) => ({ binding, resource: { buffer } })) });
        const distances = new Float32Array(count), corridors = new Uint8Array(count);
        for (let start = 0; start < count; start += tileSize) {
            if (lost) throw new Error(lost);
            const length = Math.min(tileSize, count - start);
            device.queue.writeBuffer(params, 0, new Int32Array([minX, minZ, width, count, cellMinX, cellMinZ,
                cellWidth, cellHeight, start, length, Number(isDaibaMap), 0]));
            const encoder = device.createCommandEncoder();
            const pass = encoder.beginComputePass();
            pass.setPipeline(pipeline); pass.setBindGroup(0, group);
            pass.dispatchWorkgroups(Math.ceil(length / 128)); pass.end();
            encoder.copyBufferToBuffer(output, 0, readback, 0, length * 8);
            device.queue.submit([encoder.finish()]);
            await timed(readback.mapAsync(GPUMapMode.READ, 0, length * 8));
            const values = new Float32Array(readback.getMappedRange(0, length * 8));
            for (let i = 0; i < length; i++) { distances[start + i] = values[i * 2]; corridors[start + i] = values[i * 2 + 1]; }
            readback.unmap();
            onProgress('GPU computing road and building clearance: ' + Math.round((start + length) / count * 100) + '%');
        }
        const error = await device.popErrorScope();
        if (error || lost) throw new Error(error?.message || lost);
        return { minX, minZ, width, height, distances, corridors, radius: isDaibaMap ? 120 : 42,
            backend: 'webgpu', adapter: adapter.info?.description || adapter.info?.device || 'WebGPU', software: Boolean(adapter.info?.isFallbackAdapter) };
    } finally {
        for (const buffer of buffers) buffer.destroy();
        device.destroy();
    }
}

async function timed(promise) {
    let timer;
    try {
        return await Promise.race([promise, new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('GPU Response 30 seconds without a response')), 30000);
        })]);
    } finally { clearTimeout(timer); }
}

const shader = `
struct Params { origin: vec4i, cells: vec4i, tile: vec4i }
@group(0) @binding(0) var<storage, read> vertices: array<vec2f>;
@group(0) @binding(1) var<storage, read> boxes: array<vec4f>;
@group(0) @binding(2) var<storage, read> rings: array<vec2u>;
@group(0) @binding(3) var<storage, read> offsets: array<u32>;
@group(0) @binding(4) var<storage, read> ids: array<u32>;
@group(0) @binding(5) var<uniform> p: Params;
@group(0) @binding(6) var<storage, read_write> output: array<vec2f>;
// Returns polygon distance and direction towards its nearest edge.
fn geometry(id: u32, point: vec2f) -> vec4f {
    let ring = rings[id];
    var nearest = 1e30; var direction = vec2f(0.0); var inside = false;
    var a = vertices[ring.x + ring.y - 1u];
    for (var i = 0u; i < ring.y; i++) {
        let b = vertices[ring.x + i]; let delta = b - a;
        let t = clamp(dot(point - a, delta) / max(dot(delta, delta), 1e-20), 0.0, 1.0);
        let v = a + t * delta - point; let d = length(v);
        if (d < nearest) { nearest = d; direction = v / select(1.0, d, d > 0.0); }
        if ((a.y > point.y) != (b.y > point.y)) {
            if (point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) { inside = !inside; }
        }
        a = b;
    }
    return vec4f(nearest, direction, select(0.0, 1.0, inside));
}
@compute @workgroup_size(128)
fn main(@builtin(global_invocation_id) invocation: vec3u) {
    let local = invocation.x;
    if (local >= u32(p.tile.y)) { return; }
    let index = u32(p.tile.x) + local;
    let point = vec2f(f32(p.origin.x + i32(index % u32(p.origin.z))), f32(p.origin.y + i32(index / u32(p.origin.z))));
    let daiba = p.tile.z == 1; let radius = select(42.0, 120.0, daiba);
    let search = select(55.0, 120.0, daiba);
    let low = vec2i(floor((point - vec2f(search)) / 48.0));
    let high = vec2i(floor((point + vec2f(search)) / 48.0));
    let distanceLow = vec2i(floor((point - vec2f(radius)) / 48.0));
    let distanceHigh = vec2i(floor((point + vec2f(radius)) / 48.0));
    var nearest = 1e30; var sides: array<vec3f, 128>; var sideCount = 0u;
    var corridor = false; var ambiguous = false;
    for (var z = low.y; z <= high.y; z++) {
        for (var x = low.x; x <= high.x; x++) {
            let cx = x - p.cells.x; let cz = z - p.cells.y;
            if (cx < 0 || cz < 0 || cx >= p.cells.z || cz >= p.cells.w) { continue; }
            let cell = u32(cz * p.cells.z + cx);
            for (var k = offsets[cell]; k < offsets[cell + 1u]; k++) {
                let id = ids[k]; let box = boxes[id];
                let boxDistance = length(max(max(box.xy - point, point - box.zw), vec2f(0.0)));
                let inDistanceCells = x >= distanceLow.x && x <= distanceHigh.x && z >= distanceLow.y && z <= distanceHigh.y;
                if (boxDistance >= nearest && (daiba || boxDistance > 55.001)) { continue; }
                let g = geometry(id, point);
                if (inDistanceCells) { nearest = min(nearest, select(g.x, 0.0, g.w == 1.0)); }
                if (!daiba && boxDistance <= 55.001) {
                    // City corridor uses distance to the edge even inside a polygon.
                    // Inside points are rejected by exact collision checks before this query.
                    if (abs(g.x - 55.0) < 0.002 || abs(g.x - 26.0) < 0.002 || abs(boxDistance - 55.0) < 0.002) { ambiguous = true; }
                    if (g.x <= 55.0) {
                        for (var s = 0u; s < sideCount; s++) {
                            let alignment = dot(sides[s].yz, g.yz);
                            if (min(sides[s].x, g.x) <= 26.0 && abs(alignment + 0.35) < 0.002) { ambiguous = true; }
                            if (min(sides[s].x, g.x) <= 26.0 && alignment < -0.35) { corridor = true; }
                        }
                        if (sideCount < 128u) { sides[sideCount] = g.xyz; sideCount++; } else { ambiguous = true; }
                    }
                }
            }
        }
    }
    if (daiba) { corridor = nearest <= 120.0; ambiguous = abs(nearest - 120.0) < 0.002; }
    output[local] = vec2f(nearest, select(select(0.0, 1.0, corridor), 2.0, ambiguous));
}
`;
