import * as THREE from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { beginPhase, startupMetrics, textureProfile } from './StartupMetrics.js';

// Retain building IDs for street/route geometry; separate stable vertex panel IDs
// let raycast faces keep their identity after rebuilding the triangle index.
export class JsonPanelCity {
  static async create(data, groundLevel = 0, hp = 140, loadId = null) {
    const appearance = data.appearance;
    if (!appearance) {
      const done = beginPhase('geometryBuild', { loadId });
      const city = new JsonPanelCity(data, groundLevel, hp);
      done(); return city;
    }
    const imagesDone = beginPhase('imagesTotal', { loadId });
    const textures = await Promise.all(appearance.textures.map(async definition => {
      if (textureProfile === 'none') return null;
      const decodeDone = beginPhase('imageDecode', { loadId, source: definition.source });
      const image = new Image();
      image.src = appearance.images[definition.source];
      await image.decode();
      decodeDone();
      let textureImage = image;
      const limit = Number(textureProfile);
      if (Number.isFinite(limit) && Math.max(image.width, image.height) > limit) {
        const resizeDone = beginPhase('imageResize', { loadId, source: definition.source });
        const canvas = document.createElement('canvas');
        const scale = limit / Math.max(image.width, image.height);
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        textureImage = canvas;
        resizeDone();
      }
      startupMetrics.images.push({ loadId, source: definition.source, originalWidth: image.width, originalHeight: image.height,
        width: textureImage.width, height: textureImage.height });
      const texture = new THREE.Texture(textureImage);
      texture.needsUpdate = true;
      texture.flipY = false;
      texture.colorSpace = THREE.SRGBColorSpace;
      const sampler = appearance.samplers[definition.sampler] || {};
      const wraps = { 33071: THREE.ClampToEdgeWrapping, 33648: THREE.MirroredRepeatWrapping, 10497: THREE.RepeatWrapping };
      const filters = { 9728: THREE.NearestFilter, 9729: THREE.LinearFilter, 9984: THREE.NearestMipmapNearestFilter, 9985: THREE.LinearMipmapNearestFilter, 9986: THREE.NearestMipmapLinearFilter, 9987: THREE.LinearMipmapLinearFilter };
      texture.wrapS = wraps[sampler.wrapS ?? 10497];
      texture.wrapT = wraps[sampler.wrapT ?? 10497];
      if (sampler.magFilter) texture.magFilter = filters[sampler.magFilter];
      if (sampler.minFilter) texture.minFilter = filters[sampler.minFilter];
      return texture;
    }));
    imagesDone();
    const materialsDone = beginPhase('materialsBuild', { loadId });
    const materials = appearance.materials.map(definition => {
      const pbr = definition.pbrMetallicRoughness || {};
      const factor = pbr.baseColorFactor || [1, 1, 1, 1];
      return new THREE.MeshStandardMaterial({
        color: new THREE.Color().setRGB(...factor.slice(0, 3)), opacity: factor[3],
        map: pbr.baseColorTexture ? textures[pbr.baseColorTexture.index] : null,
        metalness: pbr.metallicFactor ?? 1, roughness: pbr.roughnessFactor ?? 1,
        side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
      });
    });
    materialsDone();
    const geometryDone = beginPhase('geometryBuild', { loadId });
    const city = new JsonPanelCity(data, groundLevel, hp, materials);
    geometryDone();
    return city;
  }

  constructor(data, groundLevel = 0, hp = 140, materials = null) {
    if (data.format !== 'surface-panel-demo-v1' || !data.buildings?.length ||
        !data.originInput?.every(Number.isFinite)) throw new Error('Invalid panel city data');
    this.group = new THREE.Group();
    this.panels = [];
    const vertexCount = data.buildings.reduce((n, b) => n + b.panels.reduce((s, p) => s + p.triangles.length, 0), 0);
    const edgeCount = data.buildings.reduce((n, b) => n + b.panels.reduce((s, p) => s + p.edges.length * 2, 0), 0);
    const positions = new Float32Array(vertexCount * 3), colors = new Float32Array(vertexCount * 3);
    const featureIds = new Float32Array(vertexCount), panelIds = new Float32Array(vertexCount);
    const edges = new Float32Array(edgeCount * 3);
    const uvs = new Float32Array(vertexCount * 2);
    this.materialCount = materials?.length || 1;
    this.frameRanges = [];
    const palette = { WallSurface: new THREE.Color(0x92a8ba), RoofSurface: new THREE.Color(0x536a80), GroundSurface: new THREE.Color(0x72867b) };
    let vertex = 0, edgeVertex = 0;
    for (const building of data.buildings) {
      if (!Number.isInteger(building.featureId) || !building.panels.length) throw new Error('Invalid building ID');
      let base = Infinity;
      for (const panel of building.panels) for (const p of panel.triangles) base = Math.min(base, p[1]);
      const frameStart = edgeVertex;
      const transform = p => {
        if (p.length !== 3 || !p.every(Number.isFinite)) throw new Error('Invalid panel vertex');
        // Undo the demo X/Z shift. Match the GLB branch's per-building base alignment.
        return [p[0] + data.originInput[0], p[1] - base + groundLevel, p[2] + data.originInput[2]];
      };
      for (const source of building.panels) {
        if (!source.triangles.length || source.triangles.length % 3 || !source.edges.length || !palette[source.surfaceType]) throw new Error('Invalid panel geometry');
        if (materials && (source.uvs?.length !== source.triangles.length || source.triangleMaterials?.length !== source.triangles.length / 3)) throw new Error('Missing panel appearance');
        const panel = { id: source.id, featureId: building.featureId, hp, start: vertex, count: source.triangles.length, triangleMaterials: materials ? source.triangleMaterials : null, box: new THREE.Box3() };
        const panelIndex = this.panels.length, color = palette[source.surfaceType];
        this.panels.push(panel);
        for (const point of source.triangles) {
          const p = transform(point);
          positions.set(p, vertex * 3);
          colors.set([color.r, color.g, color.b], vertex * 3);
          if (materials) uvs.set(source.uvs[vertex - panel.start], vertex * 2);
          featureIds[vertex] = building.featureId;
          panelIds[vertex] = panelIndex;
          panel.box.expandByPoint(new THREE.Vector3(...p));
          vertex++;
        }
        for (const segment of source.edges) {
          if (segment.length !== 2) throw new Error('Invalid panel edge');
          for (const point of segment) { edges.set(transform(point), edgeVertex * 3); edgeVertex++; }
        }
      }
      this.frameRanges.push({ featureId: building.featureId, start: frameStart, count: edgeVertex - frameStart });
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geometry.setAttribute('_feature_id_0', new THREE.BufferAttribute(featureIds, 1));
    geometry.setAttribute('_panel_id', new THREE.BufferAttribute(panelIds, 1));
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    this.mesh = new THREE.Mesh(geometry, materials || new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
    this.mesh.userData.isGlbBuilding = true;
    this.group.add(this.mesh);
    // Wide lines render a consistent pixel width on WebGL implementations that
    // only support one-pixel native LineSegments.
    const frameGeometry = new LineSegmentsGeometry().setPositions(edges);
    frameGeometry.attributes.instanceStart.data.setUsage(THREE.DynamicDrawUsage);
    frameGeometry.instanceCount = edgeCount / 2;
    this.frames = new LineSegments2(frameGeometry, new LineMaterial({ color: 0x808080, linewidth: 3 }));
    const viewport = new THREE.Vector4();
    this.frames.onBeforeRender = renderer => {
      renderer.getViewport(viewport);
      this.frames.material.resolution.set(viewport.z, viewport.w);
    };
    this.group.add(this.frames);
    this.rebuildIndex();
  }

  rebuildIndex() {
    const count = this.panels.reduce((n, panel) => n + (panel.hp > 0 ? panel.count : 0), 0);
    const indices = new Uint32Array(count);
    let next = 0;
    this.mesh.geometry.clearGroups();
    for (let material = 0; material < this.materialCount; material++) {
      const start = next;
      for (const panel of this.panels) if (panel.hp > 0) {
        for (let i = 0; i < panel.count; i += 3) {
          if ((panel.triangleMaterials?.[i / 3] ?? 0) !== material) continue;
          for (let j = 0; j < 3; j++) indices[next++] = panel.start + i + j;
        }
      }
      if (next > start) this.mesh.geometry.addGroup(start, next - start, material);
    }
    // Reuse one GPU index buffer during repeated shooting.
    if (!this.indexBuffer) this.indexBuffer = new THREE.BufferAttribute(new Uint32Array(this.mesh.geometry.attributes.position.count), 1).setUsage(THREE.DynamicDrawUsage);
    this.indexBuffer.array.set(indices);
    this.indexBuffer.needsUpdate = true;
    this.mesh.geometry.setIndex(this.indexBuffer);
    this.mesh.geometry.setDrawRange(0, count);
    this.remainingPanels = this.panels.filter(panel => panel.hp > 0).length;
  }

  damagePanels(panels, point, damage) {
    const results = [];
    let removed = false;
    for (const panel of panels) {
      if (panel.hp <= 0) continue;
      panel.hp = Math.max(0, panel.hp - damage);
      removed ||= panel.hp === 0;
      results.push({ hit: true, destroyed: panel.hp === 0, buildingId: `glb-building-${panel.featureId}`, panelId: panel.id, point: point.clone() });
    }
    if (removed) this.rebuildIndex();
    return results;
  }

  damageHit(hit, damage) {
    const panel = this.panels[Math.round(this.mesh.geometry.attributes._panel_id.getX(hit.face.a))];
    return this.damagePanels([panel], hit.point, damage)[0] || null;
  }

  damageRadius(point, radius, damage) {
    return this.damagePanels(this.panels.filter(panel => panel.hp > 0 && panel.box.distanceToPoint(point) <= radius), point, damage);
  }

  removeBuildings(ids) {
    for (const panel of this.panels) if (ids.has(panel.featureId)) panel.hp = 0;
    this.rebuildIndex();
    this.removedFrameBuildings ||= new Set();
    for (const id of ids) this.removedFrameBuildings.add(id);
    const frameBuffer = this.frames.geometry.attributes.instanceStart.data;
    let next = 0;
    for (const range of this.frameRanges) if (!this.removedFrameBuildings.has(range.featureId)) {
      const start = range.start * 3, count = range.count * 3;
      frameBuffer.array.copyWithin(next, start, start + count);
      range.start = next / 3;
      next += count;
    }
    frameBuffer.needsUpdate = true;
    this.frames.geometry.instanceCount = next / 6;
  }
}
