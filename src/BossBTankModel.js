import * as THREE from 'three';

// A purpose-built super-heavy tank assembled from Three.js geometry so it
// stays consistent with the game's other procedural enemy models.
export function createBossBTankModel() {
  const tank = new THREE.Group();
  tank.name = 'bossB-heavy-tank';

  const armor = new THREE.MeshPhongMaterial({ color: 0x596548, shininess: 32 });
  const armorLight = new THREE.MeshPhongMaterial({ color: 0x79805a, shininess: 28 });
  const armorDark = new THREE.MeshPhongMaterial({ color: 0x343d31, shininess: 22 });
  const trackMaterial = new THREE.MeshPhongMaterial({ color: 0x202421, shininess: 12 });
  const metal = new THREE.MeshPhongMaterial({ color: 0x9b9c87, shininess: 64 });
  const glass = new THREE.MeshPhongMaterial({ color: 0xff5b28, emissive: 0x8f1f08, shininess: 85 });

  const addBox = (parent, name, dimensions, material, position, rotation = null) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...dimensions), material);
    mesh.name = name;
    mesh.position.set(...position);
    if (rotation) mesh.rotation.set(...rotation);
    parent.add(mesh);
    return mesh;
  };
  const addCylinder = (parent, name, radiusTop, radiusBottom, length, material, position, segments = 12) => {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radiusTop, radiusBottom, length, segments), material);
    mesh.name = name;
    mesh.position.set(...position);
    mesh.rotation.x = Math.PI / 2;
    parent.add(mesh);
    return mesh;
  };

  // Broad armored hull with a raised, sloped glacis and reinforced nose.
  addBox(tank, 'lower-hull', [6.7, 1.3, 8.6], armorDark, [0, 1.2, -0.2]);
  addBox(tank, 'main-hull', [6.25, 1.45, 7.25], armor, [0, 2.0, -0.8]);
  addBox(tank, 'front-glacis', [6.1, 0.6, 1.65], armorLight, [0, 2.3, 2.85], [-0.32, 0, 0]);
  addBox(tank, 'front-dozer-blade', [7.7, 0.68, 0.48], armorDark, [0, 0.82, 5.0], [0.04, 0, 0]);
  addBox(tank, 'rear-engine-deck', [4.6, 0.35, 2.1], armorLight, [0, 2.86, -3.25]);

  // Oversized enclosed track units, individually modeled wheels, and visible
  // tread blocks make the tank silhouette read clearly from the air.
  const roadWheels = [];
  for (const side of [-1, 1]) {
    const x = side * 3.85;
    addBox(tank, `track-belt-${side}`, [1.12, 1.75, 10.2], trackMaterial, [x, 0.98, -0.35]);
    addBox(tank, `track-armor-${side}`, [0.72, 0.95, 7.55], armorDark, [side * 3.55, 1.55, -0.55]);

    for (let index = 0; index < 8; index++) {
      const z = 3.7 - index * 1.12;
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.67, 0.67, 0.78, 14), trackMaterial);
      wheel.name = `road-wheel-${side}-${index}`;
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(x, 0.92, z);
      tank.add(wheel);
      roadWheels.push(wheel);

      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.82, 10), metal);
      hub.name = `wheel-hub-${side}-${index}`;
      hub.rotation.z = Math.PI / 2;
      hub.position.set(x, 0.92, z);
      tank.add(hub);
    }

    for (let index = 0; index < 14; index++) {
      const z = -5.1 + index * 0.73;
      for (const y of [0.1, 1.85]) {
        addBox(tank, `tread-${side}-${index}-${y}`, [0.72, 0.09, 0.22], armorLight, [x, y, z]);
      }
    }

    addBox(tank, `front-lamp-housing-${side}`, [0.38, 0.34, 0.28], armorDark, [side * 2.48, 2.08, 3.66]);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), glass);
    lamp.name = `front-lamp-${side}`;
    lamp.position.set(side * 2.48, 2.1, 3.84);
    tank.add(lamp);
  }
  tank.userData.roadWheels = roadWheels;

  // The turret is a separate pivot so it can track the player while the hull
  // remains planted on its tracks.
  const turret = new THREE.Group();
  turret.name = 'bossB-turret';
  turret.position.set(0, 2.86, 0.35);
  tank.add(turret);
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(2.35, 2.5, 0.45, 12), armorDark);
  ring.name = 'turret-ring';
  ring.position.y = 0.12;
  turret.add(ring);
  addBox(turret, 'turret-armor', [4.35, 1.25, 4.15], armor, [0, 0.82, 0.25]);
  addBox(turret, 'turret-front-plate', [4.0, 0.55, 1.3], armorLight, [0, 0.7, 1.8], [-0.22, 0, 0]);
  addBox(turret, 'commander-hatch', [1.28, 0.2, 1.15], armorDark, [0, 1.56, -0.82]);

  const muzzles = [];
  for (const side of [-1, 1]) {
    const barrel = addCylinder(turret, `main-cannon-${side}`, 0.21, 0.32, 4.7, metal, [side * 0.72, 0.73, 4.05], 14);
    barrel.rotation.x = Math.PI / 2;
    addCylinder(turret, `cannon-muzzle-brake-${side}`, 0.39, 0.39, 0.55, armorDark, [side * 0.72, 0.73, 6.35], 12);
    const muzzle = new THREE.Object3D();
    muzzle.name = `cannon-muzzle-${side}`;
    muzzle.position.set(side * 0.72, 0.73, 6.64);
    turret.add(muzzle);
    muzzles.push(muzzle);
  }

  // Compact roof-mounted defensive gun, optics, and exhaust give the upper
  // surfaces detail at the game's normal camera distance.
  addBox(turret, 'roof-machine-gun-mount', [0.55, 0.32, 0.58], armorDark, [0, 1.62, -1.65]);
  addBox(turret, 'roof-machine-gun', [0.17, 0.17, 1.65], metal, [0, 1.85, -1.0]);
  for (const side of [-1, 1]) {
    const optic = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.24, 0.3), glass);
    optic.name = `turret-optic-${side}`;
    optic.position.set(side * 1.5, 1.3, 1.2);
    turret.add(optic);

    addBox(tank, `rear-exhaust-${side}`, [0.5, 0.52, 0.7], armorDark, [side * 1.75, 3.05, -4.1]);
  }

  tank.userData.turret = turret;
  tank.userData.muzzles = muzzles;
  return tank;
}
