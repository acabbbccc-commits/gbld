import * as THREE from 'three';

export const REPLAY_SETTINGS = Object.freeze({ seconds: 30, sampleInterval: .1, maxFrames: 1000, maxNodes: 12000, maxBytes: 128 * 1024 * 1024 });

// Capture rendered state, not inputs: random AI, destruction and animation are
// preserved without running gameplay or settlement a second time.
export class ReplayRecording {
  constructor() {
    this.frames = [];
    this.templates = new Map();
    this.geometries = new Map();
    this.attributes = new Map();
    this.materials = new Map();
    this.textures = new Map();
    this.time = 0;
    this.nextSample = 0;
    this.available = true;
    this.events = [];
    this.dirty = false;
  }
  event(type, details = {}) { this.events.push({ time: this.time, type, ...details }); this.dirty = true; }
  geometry(source) {
    if (!source) return null;
    const versions = Object.entries(source.attributes).map(([id, a]) => `${id}:${a.version ?? a.data?.version}`).join(',');
    const key = `${source.uuid}:${source.index?.version}:${source.instanceCount}:${source.drawRange.start}:${source.drawRange.count}:${versions}:${JSON.stringify(source.groups)}`;
    if (this.geometries.has(key)) return this.geometries.get(key);
    // Static vertex arrays are shared read-only. Mutable buffers and indices
    // are copied, so later panel destruction cannot rewrite recorded history.
    const geometry = source.isInstancedBufferGeometry ? new THREE.InstancedBufferGeometry() : new THREE.BufferGeometry();
    if (source.isInstancedBufferGeometry) geometry.instanceCount = source.instanceCount;
    for (const [name, attribute] of Object.entries(source.attributes)) {
      const attributeKey = `${source.uuid}:${name}:${attribute.version ?? attribute.data?.version}`;
      let cached = this.attributes.get(attributeKey);
      if (!cached) {
        let copy, copiedBytes = 0;
        if (attribute.isInterleavedBufferAttribute && attribute.data.usage === THREE.StaticDrawUsage && !attribute.data.isInstancedInterleavedBuffer) {
          const data = new THREE.InterleavedBuffer(attribute.data.array, attribute.data.stride);
          copy = new THREE.InterleavedBufferAttribute(data, attribute.itemSize, attribute.offset, attribute.normalized);
        } else if (!attribute.isInterleavedBufferAttribute && attribute.usage === THREE.StaticDrawUsage) {
          copy = attribute.isInstancedBufferAttribute
            ? new THREE.InstancedBufferAttribute(attribute.array, attribute.itemSize, attribute.normalized, attribute.meshPerAttribute)
            : new THREE.BufferAttribute(attribute.array, attribute.itemSize, attribute.normalized);
        } else if (attribute.isInterleavedBufferAttribute) {
          const data = attribute.data.clone({});
          copy = new THREE.InterleavedBufferAttribute(data, attribute.itemSize, attribute.offset, attribute.normalized);
          copiedBytes = data.array.byteLength;
        } else { copy = attribute.clone(); copiedBytes = copy.array.byteLength; }
        cached = { attribute: copy, copiedBytes };
        this.attributes.set(attributeKey, cached);
      }
      geometry.setAttribute(name, cached.attribute);
    }
    for (const [name, attributes] of Object.entries(source.morphAttributes)) geometry.morphAttributes[name] = attributes.map(a => a.clone());
    geometry.morphTargetsRelative = source.morphTargetsRelative;
    if (source.index) geometry.setIndex(source.index.clone());
    geometry.setDrawRange(source.drawRange.start, source.drawRange.count);
    for (const group of source.groups) geometry.addGroup(group.start, group.count, group.materialIndex);
    geometry.userData.replayCopiedBytes = (geometry.index?.array.byteLength || 0)
      + Object.values(geometry.morphAttributes).flat().reduce((sum, a) => sum + a.array.byteLength, 0);
    geometry.boundingSphere = source.boundingSphere?.clone() || null;
    geometry.boundingBox = source.boundingBox?.clone() || null;
    this.geometries.set(key, geometry);
    return geometry;
  }
  material(source) {
    if (Array.isArray(source)) return source.map(m => this.material(m));
    if (!source) return null;
    const key = `${source.uuid}:${source.version}:${source.opacity}:${source.visible}:${source.color?.getHex()}:${source.emissive?.getHex()}:${source.emissiveIntensity}`;
    if (!this.materials.has(key)) {
      const material = source.clone();
      material.onBeforeCompile = source.onBeforeCompile;
      material.customProgramCacheKey = source.customProgramCacheKey;
      for (const field of Object.keys(material)) {
        const texture = material[field];
        if (!texture?.isTexture) continue;
        if (!this.textures.has(texture.uuid)) this.textures.set(texture.uuid, texture.clone());
        material[field] = this.textures.get(texture.uuid);
      }
      this.materials.set(key, material);
    }
    return this.materials.get(key);
  }
  template(node, geometry, material) {
    let template = this.templates.get(node.uuid);
    if (template) return template;
    if (node.isInstancedMesh) template = new THREE.InstancedMesh(geometry, material, node.instanceMatrix.count);
    else if (node.isSkinnedMesh) {
      template = new THREE.SkinnedMesh(geometry, material);
      const bones = node.skeleton.bones.map(() => new THREE.Bone());
      template.bind(new THREE.Skeleton(bones, node.skeleton.boneInverses.map(m => m.clone())), node.bindMatrix.clone());
      template.bindMode = node.bindMode;
    } else if (node.isMesh || node.isLine || node.isPoints || node.isSprite) {
      // Preserve specialized LineSegments2 shaders and instance geometry.
      if (node.isLineSegments2) template = new node.constructor(geometry, material);
      else if (node.isMesh) template = new THREE.Mesh(geometry, material);
      else if (node.isLineSegments) template = new THREE.LineSegments(geometry, material);
      else if (node.isLine) template = new THREE.Line(geometry, material);
      else if (node.isPoints) template = new THREE.Points(geometry, material);
      else template = new THREE.Sprite(material);
    } else template = node.clone(false);
    template.name = node.name;
    template.matrixAutoUpdate = false;
    template.frustumCulled = node.frustumCulled;
    template.renderOrder = node.renderOrder;
    this.templates.set(node.uuid, template);
    return template;
  }
  capture(game, dt, force = false) {
    if (!this.available) return;
    this.time += Math.max(0, dt);
    if (!force && !this.dirty && this.time < this.nextSample) return;
    this.dirty = false;
    this.nextSample = this.time + REPLAY_SETTINGS.sampleInterval;
    game.scene.updateMatrixWorld(true);
    const nodes = [];
    const visit = (node, visible = true) => {
      // The FPS player is hidden in gameplay but visible in external replay.
      const isPlayer = node === game.player.mesh;
      visible = visible && (node.visible || isPlayer);
      if (!visible) return;
      if (node.isMesh || node.isLine || node.isPoints || node.isSprite || node.isLight) {
        const geometry = this.geometry(node.geometry), material = this.material(node.material);
        this.template(node, geometry, material);
        const sample = { id: node.uuid, matrix: node.matrixWorld.toArray(), geometry, material };
        if (node.isInstancedMesh) {
          sample.count = node.count;
          sample.instances = node.instanceMatrix.array.slice(0, node.count * 16);
          if (node.instanceColor) sample.colors = node.instanceColor.array.slice(0, node.count * 3);
        }
        if (node.isSkinnedMesh) {
          sample.bones = node.skeleton.bones.map(bone => bone.matrixWorld.toArray());
          sample.bind = node.bindMatrix.toArray();
        }
        if (node.morphTargetInfluences) sample.morphs = [...node.morphTargetInfluences];
        nodes.push(sample);
      }
      for (const child of node.children) visit(child, visible);
    };
    visit(game.scene);
    if (nodes.length > REPLAY_SETTINGS.maxNodes) { this.dispose(); this.available = false; return; }
    const enemies = game.enemyManager.enemies.filter(e => e.alive && !e.markedForRemoval).map(e => ({ id: e.mesh.uuid, type: e.type, position: e.mesh.getWorldPosition(new THREE.Vector3()).toArray() }));
    const frame = { time: this.time, nodes, enemies,
      player: game.player.mesh.position.toArray(), rotation: game.player.mesh.quaternion.toArray(),
      background: game.scene.background?.clone?.() || game.scene.background,
      fog: game.scene.fog?.clone() || null };
    if (this.frames.at(-1)?.time === frame.time) this.frames.pop();
    this.frames.push(frame);
    while (this.frames.length > REPLAY_SETTINGS.maxFrames || (this.frames.length > 1 && this.frames[1].time < this.time - REPLAY_SETTINGS.seconds)) this.frames.shift();
    this.events = this.events.filter(event => event.time >= this.frames[0].time);
    this.prune();
    // On very destructive runs retain a shorter highlight rather than growing
    // memory without a bound. Buffer accounting excludes shared static arrays.
    while (this.frames.length > 1 && this.bytes > REPLAY_SETTINGS.maxBytes) { this.frames.shift(); this.prune(); }
    if (this.bytes > REPLAY_SETTINGS.maxBytes) { this.dispose(); this.available = false; }
  }
  get bytes() {
    let bytes = this.templates.size * 512 + this.materials.size * 2048;
    for (const cached of this.attributes.values()) bytes += cached.copiedBytes;
    for (const frame of this.frames) for (const node of frame.nodes) {
      bytes += 384 + (node.instances?.byteLength || 0) + (node.colors?.byteLength || 0) + (node.bones?.length || 0) * 16 * 8;
    }
    for (const geometry of this.geometries.values()) {
      bytes += geometry.userData.replayCopiedBytes || 0;
    }
    return bytes;
  }
  prune() {
    const ids = new Set(), geometries = new Set(), materials = new Set();
    for (const frame of this.frames) for (const sample of frame.nodes) {
      ids.add(sample.id);
      if (sample.geometry) geometries.add(sample.geometry);
      for (const material of Array.isArray(sample.material) ? sample.material : [sample.material]) if (material) materials.add(material);
    }
    for (const [id, template] of this.templates) if (!ids.has(id)) { template.skeleton?.dispose(); this.templates.delete(id); }
    for (const [key, geometry] of this.geometries) if (!geometries.has(geometry)) { geometry.dispose(); this.geometries.delete(key); }
    for (const [key, material] of this.materials) if (!materials.has(material)) { material.dispose(); this.materials.delete(key); }
    const attributes = new Set([...this.geometries.values()].flatMap(g => Object.values(g.attributes)));
    for (const [key, cached] of this.attributes) if (!attributes.has(cached.attribute)) this.attributes.delete(key);
  }
  dispose() {
    for (const template of this.templates.values()) template.skeleton?.dispose();
    for (const geometry of this.geometries.values()) geometry.dispose();
    for (const material of this.materials.values()) material.dispose();
    for (const texture of this.textures.values()) texture.dispose();
    this.frames.length = 0;
    this.events.length = 0;
    this.templates.clear(); this.geometries.clear(); this.materials.clear(); this.textures.clear();
    this.attributes.clear();
  }
}

export class ReplayPlayback {
  constructor(recording, aspect = 1) {
    this.recording = recording;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, aspect, .1, 5000);
    this.time = recording.frames[0]?.time || 0;
    this.paused = false;
    this.view = 'side';
    this.variant = 0;
    this.enemyIndex = 0;
    this.position = new THREE.Vector3();
    this.target = new THREE.Vector3();
    this.obstacles = [];
    this.ray = new THREE.Raycaster();
    for (const template of recording.templates.values()) { template.visible = false; this.scene.add(template); }
  }
  update(dt) {
    const frames = this.recording.frames;
    if (!frames.length) return;
    if (!this.paused) this.time = Math.min(frames.at(-1).time, this.time + dt);
    if (this.time >= frames.at(-1).time) this.paused = true;
    let index = frames.findIndex(frame => frame.time >= this.time);
    if (index < 0) index = frames.length - 1;
    const b = frames[index], a = frames[Math.max(0, index - 1)];
    const alpha = b.time > a.time ? THREE.MathUtils.clamp((this.time - a.time) / (b.time - a.time), 0, 1) : 1;
    // Discrete state (spawn/destruction) is applied only at its sample time.
    const frame = this.time >= b.time ? b : a;
    const next = new Map(b.nodes.map(sample => [sample.id, sample]));
    for (const node of this.recording.templates.values()) node.visible = false;
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    const p2 = new THREE.Vector3(), q2 = new THREE.Quaternion(), s2 = new THREE.Vector3();
    const m = new THREE.Matrix4();
    const interpolate = (target, from, to, offset = 0) => {
      target.fromArray(from, offset);
      if (to && frame === a && alpha > 0) {
        target.decompose(p, q, s); m.fromArray(to, offset).decompose(p2, q2, s2);
        target.compose(p.lerp(p2, alpha), q.slerp(q2, alpha), s.lerp(s2, alpha));
      }
    };
    for (const sample of frame.nodes) {
      const node = this.recording.templates.get(sample.id);
      node.visible = true;
      node.geometry = sample.geometry;
      node.material = sample.material;
      const other = next.get(sample.id);
      interpolate(node.matrix, sample.matrix, other?.matrix);
      if (sample.instances) {
        node.count = sample.count;
        node.instanceMatrix.array.set(sample.instances); node.instanceMatrix.needsUpdate = true;
        if (other?.instances && other.count === sample.count) {
          const instance = new THREE.Matrix4();
          for (let i = 0; i < sample.count; i++) { interpolate(instance, sample.instances, other.instances, i * 16); node.setMatrixAt(i, instance); }
        }
        if (sample.colors) {
          node.instanceColor ||= new THREE.InstancedBufferAttribute(new Float32Array(node.instanceMatrix.count * 3), 3);
          node.instanceColor.array.set(sample.colors); node.instanceColor.needsUpdate = true;
        }
        node.boundingSphere = null;
      }
      if (sample.bones) {
        node.bindMatrix.fromArray(sample.bind);
        sample.bones.forEach((matrix, i) => interpolate(node.skeleton.bones[i].matrixWorld, matrix, other?.bones?.[i]));
      }
      if (sample.morphs) node.morphTargetInfluences = [...sample.morphs];
    }
    this.scene.background = frame.background;
    this.scene.fog = frame.fog;
    this.target.fromArray(a.player).lerp(new THREE.Vector3().fromArray(b.player), alpha);
    const rotation = new THREE.Quaternion().fromArray(a.rotation).slerp(new THREE.Quaternion().fromArray(b.rotation), alpha);
    const distance = [15, 24, 35][this.variant % 3];
    let offset = this.view === 'front' ? new THREE.Vector3(0, 5, distance)
      : this.view === 'overhead' ? new THREE.Vector3(distance * .5, distance, -distance * .6)
      : new THREE.Vector3(distance, 6, 0);
    if (this.view === 'enemy' && frame.enemies.length) {
      const enemy = frame.enemies[this.enemyIndex % frame.enemies.length];
      offset = new THREE.Vector3().fromArray(enemy.position).sub(this.target);
      offset.add(new THREE.Vector3(this.variant * 2, 3 + this.variant * 2, 0));
    } else if (this.view === 'enemy') this.view = 'side';
    else offset.applyQuaternion(rotation);
    if (offset.length() < 10) offset.set(18, 12, 0);
    this.position.copy(this.target).add(offset);
    // Try an elevated camera before pulling it toward the subject. Keep enough
    // clearance to avoid placing the lens inside the player's helicopter.
    this.scene.updateMatrixWorld(true);
    const obstruction = candidate => {
      this.ray.set(this.target, candidate.clone().normalize());
      this.ray.far = candidate.length();
      return this.ray.intersectObjects(this.obstacles.filter(o => o.visible), false).find(hit => hit.distance > 1);
    };
    let hit = obstruction(offset);
    if (hit) {
      for (const lift of [12, 28, 50]) {
        const candidate = offset.clone(); candidate.y += lift;
        const candidateHit = obstruction(candidate);
        if (!candidateHit) { offset = candidate; hit = null; break; }
        if (candidateHit.distance > hit.distance) { offset = candidate; hit = candidateHit; }
      }
      this.position.copy(this.target).addScaledVector(offset.clone().normalize(), hit ? Math.max(8, hit.distance - 1) : offset.length());
    }
    this.position.y = Math.max(this.position.y, this.target.y > 2 ? 2 : this.target.y + 1);
    this.camera.position.copy(this.position); this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld(true);
  }
  dispose() { this.scene.clear(); }
}
