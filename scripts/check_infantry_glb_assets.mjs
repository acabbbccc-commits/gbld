import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const files = [
  'hecu_hgrunt_mask_ld_half-life_animated.glb',
  'hecu_half-life_animated.glb',
];
const required = ['Walk', 'Shoot', 'Death'];

function readGlbJson(bytes) {
  assert.equal(bytes.readUInt32LE(0), 0x46546c67, 'GLB magic');
  assert.equal(bytes.readUInt32LE(4), 2, 'GLB version');
  const jsonLength = bytes.readUInt32LE(12);
  assert.equal(bytes.readUInt32LE(16), 0x4e4f534a, 'first GLB chunk must be JSON');
  return JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8').trim());
}

const report = [];
for (const filename of files) {
  const source = await readFile(path.join(root, '3d_edit', 'new_scale', filename));
  const dist = await readFile(path.join(root, 'dist', 'new_scale', filename));
  const json = readGlbJson(source);
  const names = (json.animations || []).map(animation => animation.name);
  assert.deepEqual(names, required, `${filename} animation list`);
  const scene = json.scenes?.[json.scene ?? 0];
  assert.ok(scene?.nodes?.length, `${filename} scene roots`);
  for (const rootNodeIndex of scene.nodes) {
    const scale = json.nodes[rootNodeIndex].scale || [1, 1, 1];
    assert.deepEqual(scale, [0.001, 0.001, 0.001], `${filename} root scale`);
  }
  assert.deepEqual(dist, source, `${filename} build copy`);
  report.push({ filename, bytes: source.length, animations: names });
}
console.log(JSON.stringify({ check: 'infantry GLB assets', report }, null, 2));
