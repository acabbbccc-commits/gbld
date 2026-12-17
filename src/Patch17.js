import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Stage } from './Stage.js';

// Rollback: remove the Patch17 import in main.js, then reload/rebuild.
// Bake four static models once. Each destroyed prop renders one mesh, with no
// debris physics or per-frame updates. Stage owns its shared GPU resources.
const soot = 0x25292c, steel = 0x68717a, wood = 0x67452b, bark = 0x3d2b20;

function bakeModel(build) {
  const parts = [];
  const transform = new THREE.Object3D();
  function part(geometry, color, position, rotation = [0, 0, 0]) {
    transform.position.set(...position);
    transform.rotation.set(...rotation);
    transform.updateMatrix();
    geometry.applyMatrix4(transform.matrix);
    geometry.deleteAttribute('uv');
    const tint = new THREE.Color(color);
    const colors = new Float32Array(geometry.attributes.position.count * 3);
    for (let i = 0; i < colors.length; i += 3) {
      colors[i] = tint.r; colors[i + 1] = tint.g; colors[i + 2] = tint.b;
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(geometry);
  }
  build({
    box: (size, position, rotation, color = soot) =>
      part(new THREE.BoxGeometry(...size), color, position, rotation),
    cylinder: (top, bottom, height, position, rotation, color = steel) =>
      part(new THREE.CylinderGeometry(top, bottom, height, 6), color, position, rotation),
    leaves: (radius, position) =>
      part(new THREE.IcosahedronGeometry(radius, 0), 0x314331, position),
  });
  const normalized = parts.map(geometry => geometry.index ? geometry.toNonIndexed() : geometry);
  const geometry = mergeGeometries(normalized, false);
  new Set([...parts, ...normalized]).forEach(piece => piece.dispose());
  geometry.computeBoundingBox();
  geometry.translate(0, .025 - geometry.boundingBox.min.y, 0);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

const models = {
  car: bakeModel(({ box, cylinder }) => {
    // Crumpled bonnet, crushed cabin, exposed frame and displaced wheels.
    box([4.15, .62, 2.05], [0, .64, 0], [.025, 0, -.035], 0x464b51);
    box([1.15, .28, 1.95], [-1.65, .96, .02], [0, .04, -.2], steel);
    box([1.05, .28, 1.9], [1.65, .91, .02], [.05, -.05, .17], steel);
    box([1.95, .12, 1.65], [.1, 1.2, -.1], [.12, .08, -.16], 0x515d66);
    for (const side of [-1, 1]) {
      box([1.7, .12, .12], [0, 1.04, side * .87], [.02, 0, -.12], steel);
      box([.12, .45, .12], [-.8, .94, side * .85], [0, 0, -.3], steel);
      box([.12, .36, .12], [.92, .95, side * .85], [0, 0, .26], steel);
      for (const x of [-1.48, 1.48]) {
        cylinder(.34, .34, .22, [x, .38, side * 1.08], [Math.PI / 2, .12 * side, 0], soot);
      }
    }
    box([1.3, .06, .4], [.15, 1.02, .18], [.1, .15, .2], 0x566a70);
    box([.68, .08, .55], [2.35, .12, -.72], [.1, .3, .08], steel);
    box([.48, .035, .24], [-2.32, .06, .8], [0, -.4, 0], 0x566a70);
  }),
  tree: bakeModel(({ box, cylinder, leaves }) => {
    // Splintered stump and a fallen trunk with attached broken branches.
    cylinder(.48, .76, .8, [0, .4, 0], [0, 0, -.06], bark);
    cylinder(.34, .38, .045, [.025, .81, 0], [0, 0, -.06], wood);
    box([.16, .6, .18], [-.35, .83, .1], [.15, 0, -.3], wood);
    box([.12, .45, .16], [.28, .74, -.18], [0, .2, .3], wood);
    cylinder(.32, .54, 4.9, [3.05, .57, .12], [0, 0, -Math.PI / 2], bark);
    cylinder(.26, .3, .055, [.6, .57, .12], [0, 0, Math.PI / 2], wood);
    cylinder(.1, .22, 2.1, [4.65, .46, .87], [.4, 0, -1.1], bark);
    cylinder(.08, .17, 1.7, [4.35, .4, -.7], [-.8, 0, -.9], bark);
    leaves(.85, [5.3, .72, .22]);
    leaves(.62, [4.8, .5, 1.05]);
    leaves(.58, [4.5, .48, -.85]);
    box([.75, .08, .15], [1.05, .09, -.85], [0, .42, 0], wood);
  }),
  streetlight: bakeModel(({ box, cylinder }) => {
    box([.5, .25, .5], [0, .125, 0], [0, 0, 0], steel);
    cylinder(.12, .2, .55, [0, .43, 0], [0, 0, -.12]);
    cylinder(.14, .17, 3.1, [1.88, .19, .12], [0, 0, -Math.PI / 2]);
    cylinder(.12, .14, 2.15, [4.42, .2, .49], [0, .28, -Math.PI / 2]);
    box([1.1, .15, .18], [5.25, .25, .85], [.08, -.6, .08], steel);
    box([.85, .22, .5], [5.56, .18, 1.1], [.22, .35, .25]);
    // The broken diffuser has no emissive material; Patch4 also drops its light.
    box([.6, .035, .33], [5.64, .065, 1.5], [0, -.25, 0], 0x777568);
    box([.32, .045, .2], [5.1, .055, 1.42], [0, .6, 0], steel);
  }),
  trafficLight: bakeModel(({ box, cylinder }) => {
    box([.5, .25, .5], [0, .125, 0], [0, 0, 0], steel);
    cylinder(.13, .2, .5, [0, .4, 0], [0, 0, -.18]);
    cylinder(.13, .17, 2.65, [1.6, .18, .12], [0, 0, -Math.PI / 2]);
    cylinder(.11, .14, 1.3, [3.4, .19, .4], [0, .35, -Math.PI / 2]);
    box([1.7, .16, .18], [3.97, .25, .95], [0, -.8, .08], steel);
    box([1.65, .4, .6], [4.2, .3, 1.45], [.18, -.28, -.08]);
    for (const [index, color] of [0x234638, 0x695734, 0x683638].entries()) {
      cylinder(.17, .17, .035, [3.7 + index * .47, .54, 1.48 - index * .13],
        [.18, 0, 0], color);
    }
    box([.45, .045, .3], [4.96, .06, 1.82], [0, .3, 0], steel);
  }),
};

const stages = new WeakMap();
function prepare(stage, prop) {
  if (!prop || !models[prop.type]) return;
  let state = stages.get(stage);
  if (!state) {
    state = {
      geometries: Object.fromEntries(Object.entries(models).map(([type, geometry]) => [type, geometry.clone()])),
      material: new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 7 }),
      props: new Map(),
    };
    stages.set(stage, state);
  }
  const mesh = new THREE.Mesh(state.geometries[prop.type], state.material);
  mesh.name = `patch17-wreck-${prop.type}`;
  state.props.set(prop, { mesh, intact: null });
}

for (const method of ['_createStreetProp', '_createTree']) {
  const create = Stage.prototype[method];
  Stage.prototype[method] = function (...args) {
    const before = this.destructibles.length;
    const result = create.apply(this, args);
    for (let i = before; i < this.destructibles.length; i++) prepare(this, this.destructibles[i]);
    return result;
  };
}

const damage = Stage.prototype.damageAtPoint;
Stage.prototype.damageAtPoint = function (target, ...args) {
  const parent = target.group.parent;
  const result = damage.call(this, target, ...args);
  const record = stages.get(this)?.props.get(target);
  if (result?.destroyed && record) {
    record.intact = target.group.children.slice();
    target.group.clear();
    target.group.add(record.mesh);
    (parent || this.scene).add(target.group);
  }
  return result;
};

const dispose = Stage.prototype.dispose;
Stage.prototype.dispose = function (...args) {
  const state = stages.get(this);
  if (state) {
    // Give the original Stage cleanup its intact meshes, including those no
    // longer drawn. Dispose shared wreck resources exactly once, used or unused.
    for (const [prop, record] of state.props) {
      record.mesh.removeFromParent();
      if (record.intact) prop.group.add(...record.intact);
    }
  }
  const result = dispose.apply(this, args);
  if (state) {
    Object.values(state.geometries).forEach(geometry => geometry.dispose());
    state.material.dispose();
    state.props.clear();
    stages.delete(this);
  }
  return result;
};
