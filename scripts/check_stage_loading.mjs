import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Stage } from '../src/Stage.js';
import { CONFIG } from '../src/config.js';

// Exercise the GLB success callback, including footprint and collider creation.
const originalLoad = GLTFLoader.prototype.load;
const originalBuilding = CONFIG.building;
GLTFLoader.prototype.load = function (url, onLoad) {
  const geometry = new THREE.BoxGeometry(10, 10, 10);
  geometry.setAttribute('_feature_id_0', new THREE.Float32BufferAttribute(
    new Float32Array(geometry.attributes.position.count), 1
  ));
  const scene = new THREE.Group();
  scene.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial()));
  queueMicrotask(() => onLoad({ scene }));
};

try {
  for (const buildingConfig of [originalBuilding, undefined, {}]) {
    CONFIG.building = buildingConfig;
    for (const difficulty of ['easy', 'hell']) {
      const stage = new Stage(new THREE.Scene(), difficulty, {
        groundLevel: 0,
        pathPoints: [[20, 4, 0], [20, 4, 30]],
        routeStreetObjects: [],
      });
      try {
        assert.equal(await stage.ready, true);
        assert.equal(stage._buildingBounds.length, 1);
        const building = stage._buildingBounds[0];
        const expectedHp = (buildingConfig?.hp ?? CONFIG.enemy.tank.hp) * (difficulty === 'hell' ? 2 : 1);
        assert.equal(building.hp, expectedHp);
        const point = new THREE.Vector3(0, building.roofY, 0);
        const firstHit = stage.damageBuildingsInRadius(point, 10, expectedHp - 1);
        assert.equal(firstHit[0].destroyed, false);
        assert.equal(building.hp, 1);
        const lastHit = stage.damageBuildingsInRadius(point, 10, 1);
        assert.equal(lastHit[0].destroyed, true);
        assert.equal(stage._buildingBounds.length, 0);
      } finally {
        stage.dispose();
      }
    }
  }
  // The dedicated boss rail leaves the outbound road; verify actual street hits.
  for (const bossRoute of [undefined, { pathPoints: [[20, 4, 30], [80, 4, 30]] }]) {
    const scene = new THREE.Scene();
    const stage = new Stage(scene, 'easy', {
      groundLevel: 0, pathPoints: [[20, 4, 0], [20, 4, 30]],
      bossRoute, routeStreetObjects: [],
    });
    try {
      await stage.ready;
      const ground = stage._streetGround.group;
      ground.updateMatrixWorld(true);
      const hits = (name, x, z) => new THREE.Raycaster(
        new THREE.Vector3(x, 10, z), new THREE.Vector3(0, -1, 0)
      ).intersectObject(ground.getObjectByName(name)).length > 0;
      assert(hits('road', 20, 10), 'Outbound road must remain present');
      for (const [name, z] of [['road', 30], ['sidewalk', 34.4], ['road-markings', 33.25]]) {
        assert.equal(hits(name, 70, z), Boolean(bossRoute), `${name} must follow the dedicated boss rail`);
      }
      assert(!hits('road', 50, 15), 'Separate rails must not create a diagonal connecting road');
      assert.equal(ground.children.filter(mesh => mesh.name === 'terrain').length, 1);
    } finally {
      stage.dispose();
    }
    assert.equal(scene.children.length, 0, 'Stage disposal must remove both roads');
  }
  console.log('Passed: stage loading/building HP, outbound and boss streets, legacy routes, and street cleanup.');
} finally {
  CONFIG.building = originalBuilding;
  GLTFLoader.prototype.load = originalLoad;
}
