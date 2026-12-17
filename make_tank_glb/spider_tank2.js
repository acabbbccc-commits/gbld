import * as THREE from 'three';

/**
 * Procedural Low-Poly Spider Tank 2 (Dark Navy / Black / Red Eyes Variant)
 *
 * Color Specification:
 * - Black parts kept as black (joints, chassis keel, mechanisms, barrels, foot pads).
 * - Eyes / camera sensors changed to glowing RED.
 * - All other armor plates and highlighted parts changed to dark near-black navy (Dark Navy).
 */

export class SpiderTank2 {
  constructor(options = {}) {
    // Custom Color Palette:
    // Dark Navy (Near-black navy)
    this.navyColor = options.color || 0x131a26;          // Primary Dark Navy armor
    this.lightNavyColor = options.lightColor || 0x1c2638; // Accent/cheeks/shields Dark Navy
    this.darkNavyColor = options.darkNavy || 0x0c121d;   // Deep shadow navy

    // Black parts kept as original black/dark tones
    this.darkColor = options.darkColor || 0x16181b;      // Mechanical chassis, socket drums, foot pads
    this.metalColor = options.metalColor || 0x0f1113;     // Barrels, linkages, joints
    this.pistonTubeColor = options.pistonTubeColor || 0x1a1c20; // Dark cylinder tube
    this.pistonRodColor = options.pistonRodColor || 0x7c8594;   // Darkened steel piston rod

    // Eyes / Camera Sensors: RED (Red)
    this.sensorColor = options.sensorColor || 0xff1e28;
    this.sensorEmissive = options.sensorEmissive || 0xbb0510;

    this.group = new THREE.Group();
    this.group.name = 'spider-tank-2';

    this.walkCycle = 0;
    this.isMoving = false; // Start in static reference posture
    this.moveSpeed = 1.0;
    this.walkStrideLength = options.walkStrideLength ?? 8;
    this.gaitStrength = options.gaitStrength ?? 1;
    this.turretTargetAngle = 0;
    this.barrelTargetPitch = 0;
    this.recoil = 0;

    this.materials = {
      armor: new THREE.MeshStandardMaterial({ color: this.navyColor, roughness: 0.65, metalness: 0.3 }),
      dark: new THREE.MeshStandardMaterial({ color: this.darkColor, roughness: 0.85, metalness: 0.25 }),
      metal: new THREE.MeshStandardMaterial({ color: this.metalColor, roughness: 0.5, metalness: 0.75 }),
      lightArmor: new THREE.MeshStandardMaterial({ color: this.lightNavyColor, roughness: 0.6, metalness: 0.3 }),
      pistonTube: new THREE.MeshStandardMaterial({ color: this.pistonTubeColor, roughness: 0.6, metalness: 0.4 }),
      pistonRod: new THREE.MeshStandardMaterial({ color: this.pistonRodColor, roughness: 0.2, metalness: 0.9 }),
      sensor: new THREE.MeshStandardMaterial({ 
        color: this.sensorColor, 
        emissive: this.sensorEmissive, 
        emissiveIntensity: 0.8,
        roughness: 0.2 
      }),
      marking: new THREE.MeshBasicMaterial({ color: 0x3a4861 })
    };

    this.legs = [];
    this.turret = null;
    this.barrelMount = null;
    this.barrelMesh = null;
    this.muzzle = null;
    this.sponsonTurrets = [];

    this._buildModel();
  }

  _buildModel() {
    this.hullGroup = new THREE.Group();
    this.hullGroup.position.y = 1.9;
    this.group.add(this.hullGroup);

    this._buildHull();
    this._buildTurret();
    this._buildLegs();
  }

  _buildHull() {
    const { armor, dark, metal, lightArmor, sensor } = this.materials;

    // 1. Lower chassis frame (Black/Dark)
    const undercarriage = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.8, 3.8), dark);
    undercarriage.position.set(0, -0.1, 0);
    undercarriage.castShadow = true;
    this.hullGroup.add(undercarriage);

    // 2. Main upper hull (Dark Navy)
    const upperHull = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.9, 3.0), armor);
    upperHull.position.set(0, 0.45, -0.15);
    upperHull.castShadow = true;
    this.hullGroup.add(upperHull);

    // 3. Narrow forward cockpit cabin (Dark Navy)
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.9, 2.2), lightArmor);
    cabin.position.set(0, 0.25, 1.8);
    cabin.rotation.x = -0.32;
    cabin.castShadow = true;
    this.hullGroup.add(cabin);

    // Top cockpit hatch (Dark Navy)
    const hatch = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.15, 1.0), armor);
    hatch.position.set(0, 0.65, 1.6);
    hatch.rotation.x = -0.32;
    this.hullGroup.add(hatch);

    // Red sensor camera eye (Glowing Red)
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.18, 0.1), sensor);
    visor.position.set(0, 0.45, 2.8);
    this.hullGroup.add(visor);

    // 4. Twin Under-chin Machine Guns (Black)
    for (let s of [-0.35, 0.35]) {
      const chinMount = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.25, 0.5), dark);
      chinMount.position.set(s, -0.35, 1.85);
      this.hullGroup.add(chinMount);

      const chinBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.4, 8), metal);
      chinBarrel.rotation.x = Math.PI / 2;
      chinBarrel.position.set(s, -0.35, 2.6);
      this.hullGroup.add(chinBarrel);
    }

    // 5. Flank sponsons with sub-turrets
    for (let side of [-1, 1]) {
      const flank = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.7, 3.2), dark);
      flank.position.set(side * 1.45, 0.25, 0.0);
      flank.castShadow = true;
      this.hullGroup.add(flank);

      const subTurret = new THREE.Group();
      subTurret.position.set(side * 1.75, 0.65, 0.7);
      this.hullGroup.add(subTurret);

      const subRing = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.28, 12), dark);
      subTurret.add(subRing);

      const subGun = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1.3, 8), metal);
      subGun.rotation.x = Math.PI / 2;
      subGun.position.set(0, 0.08, 0.65);
      subTurret.add(subGun);

      this.sponsonTurrets.push(subTurret);
    }

    // 6. Rear Engine Deck (Dark Navy)
    const rearDeck = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.7, 1.4), armor);
    rearDeck.position.set(0, 0.5, -1.8);
    this.hullGroup.add(rearDeck);
  }

  _buildTurret() {
    const { armor, dark, metal, lightArmor, sensor, marking } = this.materials;

    this.turret = new THREE.Group();
    this.turret.position.set(0, 0.95, -0.15);
    this.hullGroup.add(this.turret);

    // Turret traversal ring (Black)
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.4, 0.3, 22), dark);
    ring.position.y = 0.15;
    this.turret.add(ring);

    // Turret main armor body (Dark Navy)
    const tBody = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.9, 2.3), armor);
    tBody.position.set(0, 0.72, -0.1);
    tBody.castShadow = true;
    this.turret.add(tBody);

    // Frontal cheek armor plate (Dark Navy)
    const cheek = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.75, 0.6), lightArmor);
    cheek.position.set(0, 0.72, 1.05);
    this.turret.add(cheek);

    // Decal on right cheek
    const decal = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.3, 0.02), marking);
    decal.position.set(0.6, 0.75, 1.36);
    this.turret.add(decal);

    // Commander Cupola & Pintle MG (Black)
    const cupola = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.28, 12), dark);
    cupola.position.set(-0.35, 1.25, -0.5);
    this.turret.add(cupola);

    const miniMG = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.6), metal);
    miniMG.position.set(-0.35, 1.48, -0.35);
    this.turret.add(miniMG);

    const miniB = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.8, 8), metal);
    miniB.rotation.x = Math.PI / 2;
    miniB.position.set(-0.35, 1.48, 0.1);
    this.turret.add(miniB);

    // Antennas (Black)
    for (let antX of [0.65, 0.85]) {
      const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.022, 1.6, 6), metal);
      ant.position.set(antX, 1.6, -1.0);
      ant.rotation.x = -0.18;
      this.turret.add(ant);
    }

    // Dual 6-tube Missile Pods (Dark Navy / Black)
    const addMissilePod = (sideX) => {
      const podBox = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.55, 0.85), dark);
      podBox.position.set(sideX, 0.8, 0.25);
      this.turret.add(podBox);

      for (let r of [0.14, -0.14]) {
        for (let c of [-0.13, 0.0, 0.13]) {
          const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.14, 8), metal);
          tube.rotation.x = Math.PI / 2;
          tube.position.set(sideX + c, 0.8 + r, 0.68);
          this.turret.add(tube);
        }
      }
    };
    addMissilePod(1.28);
    addMissilePod(-1.28);

    // Target acquisition sight (Red lens)
    const sight = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.3, 0.4), dark);
    sight.position.set(-0.6, 1.2, 0.35);
    this.turret.add(sight);
    const sightLens = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.05), sensor);
    sightLens.position.set(-0.6, 1.2, 0.55);
    this.turret.add(sightLens);

    // Main Gun Mantlet & Heavy Cannon
    this.barrelMount = new THREE.Group();
    this.barrelMount.position.set(0, 0.72, 1.25);
    this.turret.add(this.barrelMount);

    const mantletRotor = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 1.0, 16), dark);
    mantletRotor.rotation.z = Math.PI / 2;
    this.barrelMount.add(mantletRotor);

    const barrelLen = 4.8;
    this.barrelMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.24, barrelLen, 16),
      metal
    );
    this.barrelMesh.rotation.x = Math.PI / 2;
    this.barrelMesh.position.z = barrelLen / 2 + 0.5;
    this.barrelMesh.castShadow = true;
    this.barrelMount.add(this.barrelMesh);

    const muzzleBrake = new THREE.Mesh(
      new THREE.CylinderGeometry(0.26, 0.26, 0.75, 14),
      dark
    );
    muzzleBrake.rotation.x = Math.PI / 2;
    muzzleBrake.position.z = barrelLen + 0.55;
    this.barrelMount.add(muzzleBrake);

    this.muzzle = new THREE.Object3D();
    this.muzzle.position.z = barrelLen + 0.95;
    this.barrelMount.add(this.muzzle);
  }

  _buildLegs() {
    const { armor, dark, metal, lightArmor, pistonTube, pistonRod, marking } = this.materials;

    const legConfigs = [
      { side: 1,  x: 1.2,  z: 1.0,  index: 0, yawOffset: -0.65 },  // Front-Left
      { side: 1,  x: 1.4,  z: 0.0,  index: 1, yawOffset: 0.0 },    // Mid-Left
      { side: 1,  x: 1.2,  z: -1.0, index: 2, yawOffset: 0.65 },   // Rear-Left
      { side: -1, x: -1.2, z: 1.0,  index: 3, yawOffset: 0.65 },   // Front-Right
      { side: -1, x: -1.4, z: 0.0,  index: 4, yawOffset: 0.0 },    // Mid-Right
      { side: -1, x: -1.2, z: -1.0, index: 5, yawOffset: -0.65 }   // Rear-Right
    ];

    legConfigs.forEach((cfg) => {
      // 1. Root mount on hull
      const legRoot = new THREE.Group();
      legRoot.position.set(cfg.x, -0.2, cfg.z);
      this.hullGroup.add(legRoot);

      // 2. Coxa (Base Yaw Rotation)
      const coxa = new THREE.Group();
      const baseOutwardYaw = (cfg.side === 1 ? Math.PI / 2 : -Math.PI / 2) + cfg.yawOffset;
      coxa.rotation.y = baseOutwardYaw;
      legRoot.add(coxa);

      // Shoulder drum (Black)
      const shoulderDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.55, 16), dark);
      shoulderDrum.rotation.x = Math.PI / 2;
      coxa.add(shoulderDrum);

      // 3. Hip / Femur Pivot (Black)
      const femurPivot = new THREE.Group();
      femurPivot.position.set(0, 0, 0.28);
      coxa.add(femurPivot);

      const hipBearing = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.32, 14), metal);
      hipBearing.rotation.z = Math.PI / 2;
      femurPivot.add(hipBearing);

      // 4. Femur (Upper leg beam - Dark Navy)
      const femurGroup = new THREE.Group();
      femurPivot.add(femurGroup);

      const femurLength = 2.4;
      const femurArm = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.4, femurLength), armor);
      femurArm.position.set(0, 0, femurLength / 2);
      femurArm.castShadow = true;
      femurGroup.add(femurArm);

      // Hydraulic pistons mounted underneath femur beam (Black / steel rod)
      const pistonCylinder = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 1.3, 10), pistonTube);
      pistonCylinder.position.set(0, -0.3, femurLength * 0.38);
      pistonCylinder.rotation.x = Math.PI / 2;
      femurGroup.add(pistonCylinder);

      const pistonRodMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 1.1, 10), pistonRod);
      pistonRodMesh.position.set(0, -0.3, femurLength * 0.85);
      pistonRodMesh.rotation.x = Math.PI / 2;
      femurGroup.add(pistonRodMesh);

      // 5. Knee Joint (Apex)
      const tibiaPivot = new THREE.Group();
      tibiaPivot.position.set(0, 0, femurLength);
      femurGroup.add(tibiaPivot);

      const kneeWheel = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.45, 16), dark);
      kneeWheel.rotation.x = Math.PI / 2;
      tibiaPivot.add(kneeWheel);

      // Knee Shield Armor Plate (Dark Navy)
      const kneeShield = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.85, 0.3), lightArmor);
      kneeShield.position.set(0, 0.35, -0.05);
      kneeShield.castShadow = true;
      tibiaPivot.add(kneeShield);

      const kneeDecal = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.32, 0.02), marking);
      kneeDecal.position.set(0, 0.35, 0.11);
      tibiaPivot.add(kneeDecal);

      // 6. Tibia (Shin plunging down to floor - Dark Navy)
      const tibiaGroup = new THREE.Group();
      tibiaPivot.add(tibiaGroup);

      const tibiaLength = 2.8;

      const shinArmor = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.38, tibiaLength * 0.65), lightArmor);
      shinArmor.position.set(0, 0.1, tibiaLength * 0.35);
      shinArmor.castShadow = true;
      tibiaGroup.add(shinArmor);

      // Shock cylinder (Black / dark steel rod)
      const shockCylinder = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, tibiaLength * 0.45, 10), pistonTube);
      shockCylinder.position.set(0, -0.15, tibiaLength * 0.78);
      shockCylinder.rotation.x = Math.PI / 2;
      tibiaGroup.add(shockCylinder);

      const shockRod = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.8, 10), pistonRod);
      shockRod.position.set(0, -0.15, tibiaLength * 0.98);
      shockRod.rotation.x = Math.PI / 2;
      tibiaGroup.add(shockRod);

      // 7. Ankle & Foot Pad (Black)
      const footPivot = new THREE.Group();
      footPivot.position.set(0, -0.15, tibiaLength);
      tibiaGroup.add(footPivot);

      const ankleCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.42, 12), dark);
      ankleCollar.rotation.x = Math.PI / 2;
      footPivot.add(ankleCollar);

      const footPad = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.18, 1.35), dark);
      footPad.position.set(0, -0.15, 0.05);
      footPad.castShadow = true;
      footPad.receiveShadow = true;
      footPivot.add(footPad);

      for (let tz of [-0.5, 0.6]) {
        const toeGrip = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.15, 0.22), metal);
        toeGrip.position.set(0, -0.13, tz);
        footPivot.add(toeGrip);
      }

      // Pose: Femur rises up, tibia bends down, foot stays flat
      femurGroup.rotation.x = -0.68;
      tibiaGroup.rotation.x = 1.65;
      footPivot.rotation.x = -(femurGroup.rotation.x + tibiaGroup.rotation.x);

      this.legs.push({
        config: cfg,
        root: legRoot,
        coxa: coxa,
        femurGroup: femurGroup,
        tibiaGroup: tibiaGroup,
        footPivot: footPivot,
        baseYaw: baseOutwardYaw,
        baseFemurPitch: -0.68,
        baseTibiaPitch: 1.65
      });
    });
  }

  aimAt(targetPosition) {
    const turretWorldPos = new THREE.Vector3();
    this.turret.getWorldPosition(turretWorldPos);

    const dir = new THREE.Vector3().subVectors(targetPosition, turretWorldPos);
    const worldYaw = Math.atan2(dir.x, dir.z);
    this.turretTargetAngle = worldYaw - this.group.rotation.y;

    const horizontalDist = Math.sqrt(dir.x * dir.x + dir.z * dir.z);
    this.barrelTargetPitch = -Math.atan2(dir.y, horizontalDist);
  }

  fireMainCannon() {
    this.recoil = 0.55;
    const muzzlePos = new THREE.Vector3();
    this.muzzle.getWorldPosition(muzzlePos);
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(
      this.barrelMount.getWorldQuaternion(new THREE.Quaternion())
    );
    return { position: muzzlePos, direction: forward };
  }

  update(deltaTime, travelDistance = null) {
    if (this.isMoving) {
      // Route-driven movement supplies distance so the feet keep pace with the hull.
      // The standalone model viewer retains its time-driven animation.
      this.walkCycle += travelDistance === null
        ? deltaTime * 2.8 * this.moveSpeed
        : travelDistance * Math.PI * 2 / this.walkStrideLength;

      // 6-Leg Tripod Walk Gait (Group A: 0, 2, 4 vs Group B: 1, 3, 5)
      this.legs.forEach((leg) => {
        const isGroupA = (leg.config.index % 2 === 0);
        const phase = this.walkCycle + (isGroupA ? 0 : Math.PI);

        const sinP = Math.sin(phase);
        const cosP = Math.cos(phase);

        const stride = cosP * 0.22 * this.gaitStrength * (leg.config.side === 1 ? -1 : 1);
        leg.coxa.rotation.y = leg.baseYaw + stride;

        const lift = Math.max(0, sinP) * this.gaitStrength;
        leg.femurGroup.rotation.x = leg.baseFemurPitch - lift * 0.32;
        leg.tibiaGroup.rotation.x = leg.baseTibiaPitch + lift * 0.28;

        leg.footPivot.rotation.x = -(leg.femurGroup.rotation.x + leg.tibiaGroup.rotation.x);
      });

      // Chassis sway
      this.hullGroup.position.y = 1.9 + Math.abs(Math.sin(this.walkCycle * 2)) * 0.10;
      this.hullGroup.rotation.z = Math.sin(this.walkCycle) * 0.025;
      this.hullGroup.rotation.x = Math.cos(this.walkCycle * 2) * 0.015;

      this.sponsonTurrets.forEach((sub, i) => {
        sub.rotation.y = Math.sin(this.walkCycle + i * 1.5) * 0.2;
      });
    }

    // Recoil recovery
    if (this.recoil > 0) {
      this.recoil = Math.max(0, this.recoil - deltaTime * 2.2);
      this.barrelMesh.position.z = (4.8 / 2 + 0.5) - this.recoil * 0.65;
    }

    // Turret smooth tracking
    const currentTurret = this.turret.rotation.y;
    this.turret.rotation.y += (this.turretTargetAngle - currentTurret) * Math.min(1.0, deltaTime * 5.0);

    // Barrel pitch smooth tracking
    const currentPitch = this.barrelMount.rotation.x;
    this.barrelMount.rotation.x += (this.barrelTargetPitch - currentPitch) * Math.min(1.0, deltaTime * 5.0);
  }
}
