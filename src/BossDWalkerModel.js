import * as THREE from 'three';
import { createWalker } from '../make_walking_weapon_glb/walker.js';

const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));

export class BossDWalkerModel {
  constructor() {
    this.model = createWalker();
    // Game city lighting uses diffuse ambient light rather than a metal
    // environment map. Keep the reference colors legible in that lighting.
    const materials = new Map();
    for (const source of this.model.materials) {
      const material = new THREE.MeshPhongMaterial({color:source.color.clone(),
        emissive:source.emissive.clone(),emissiveIntensity:source.emissiveIntensity,
        specular:0x343b43,shininess:source.name==='Joint_Steel'?45:18,flatShading:true});
      material.name=source.name;materials.set(source,material);
    }
    this.model.group.traverse(part=>{if(part.isMesh)part.material=materials.get(part.material);});
    this.model.materials.forEach(material=>material.dispose());
    this.model.materials=[...materials.values()];
    this.group = new THREE.Group();
    this.group.name = 'bossD-walker';
    // The preview faces -Z. The game enemy root faces +Z.
    this.model.group.rotation.y = Math.PI;
    this.group.add(this.model.group);
    this.group.userData.displayName = 'Boss D';
    this.walkTime = 0;
    this.isMoving = false;
    this.lastPosition = null;
    this.travelHeading = 0;
    for (const weapon of this.model.weapons) {
      weapon.manual = { yaw: 0, pitch: 0 };
      weapon.spinAngle = 0;
      weapon.spinRemaining = 0;
    }
  }

  update(dt, target) {
    if (!(dt > 0)) return;
    const movement = this.lastPosition ? this.group.position.clone().sub(this.lastPosition).setY(0) : new THREE.Vector3();
    const travel = movement.length();
    this.lastPosition ??= this.group.position.clone();
    this.lastPosition.copy(this.group.position);
    this.isMoving = travel > 1e-6;
    if (this.isMoving) {
      this.walkTime += travel / (8 * .42);
      this.travelHeading = Math.atan2(movement.x, movement.z);
    }
    // The weapons face the pursuer; the leg turntable follows travel direction.
    if (target) {
      const offset = target.clone().sub(this.group.position);
      if (offset.x * offset.x + offset.z * offset.z > 1e-8) {
        this.group.rotation.y += wrap(Math.atan2(offset.x, offset.z) - this.group.rotation.y) * (1 - Math.exp(-5 * dt));
      }
    }
    this.model.update(this.walkTime, { walk: this.isMoving,
      swivel: THREE.MathUtils.radToDeg(wrap(this.travelHeading - this.group.rotation.y)) });
    this.group.updateMatrixWorld(true);
    for (const weapon of this.model.weapons) {
      if (target) {
        const local = weapon.yaw.parent.worldToLocal(target.clone()).sub(weapon.yaw.position);
        const limits = weapon.type === 'pod' && weapon.name.startsWith('Top') ? Math.PI : THREE.MathUtils.degToRad(85);
        const yaw = THREE.MathUtils.clamp(Math.atan2(-local.x, -local.z), -limits, limits);
        const pitch = THREE.MathUtils.clamp(Math.atan2(local.y, Math.hypot(local.x, local.z)), -.65, 1.05);
        weapon.manual.yaw += THREE.MathUtils.radToDeg(wrap(yaw - THREE.MathUtils.degToRad(weapon.manual.yaw))) * (1 - Math.exp(-8 * dt));
        weapon.manual.pitch = THREE.MathUtils.damp(weapon.manual.pitch, THREE.MathUtils.radToDeg(pitch), 8, dt);
        weapon.yaw.rotation.y = THREE.MathUtils.degToRad(weapon.manual.yaw);
        weapon.pitch.rotation.x = THREE.MathUtils.degToRad(weapon.manual.pitch);
      }
      if (weapon.spin) {
        if (weapon.spinRemaining > 0) weapon.spinAngle += dt * 38;
        weapon.spinRemaining = Math.max(0, weapon.spinRemaining - dt);
        weapon.spin.rotation.z = weapon.spinAngle;
      }
    }
    this.group.updateMatrixWorld(true);
  }

  primePosition() { this.lastPosition = this.group.position.clone(); }
}
