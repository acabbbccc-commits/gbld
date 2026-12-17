import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createFlyingWeapon } from '../make_flying_weapon_glb/model.js';

// Boss F alone owns this flight clock. Progress is sampled from the chase
// curve; no horizontal offset can take the ship off its assigned rail slot.
export class BossFDragonflyFlight {
  constructor(settings = {}) {
    this.settings = { enabled:true, diveDepth:4, railBufferDistance:6, playerKeepOutDistance:20,
      cruiseDuration:1.2, brakeDuration:.3, hoverDuration:1.05, descentDuration:.75,
      dashDuration:.65, dashSpeedMultiplier:3.2, ...settings };
    for (const key of ['cruiseDuration','brakeDuration','hoverDuration','descentDuration','dashDuration']) {
      if (!Number.isFinite(this.settings[key])||!(this.settings[key]>0)) throw new Error(`Boss F flight ${key} must be positive`);
    }
    for(const key of ['diveDepth','railBufferDistance','playerKeepOutDistance'])if(!Number.isFinite(this.settings[key])||this.settings[key]<0)throw new Error(`Invalid Boss F flight ${key}`);
    if(!Number.isFinite(this.settings.dashSpeedMultiplier)||this.settings.dashSpeedMultiplier<=0)throw new Error('Invalid Boss F dash speed');
    this.elapsed=0;this.progress=null;this.active=false;this.phase='cruise';
    this.heightOffset=0;this.pitch=0;this.bank=0;this.speedMultiplier=1;this.actualSpeed=0;
  }
  setPhaseOffset(seconds) { this.elapsed=Math.max(0,seconds); }
  sample() {
    const s=this.settings,phases=[['cruise',s.cruiseDuration],['brake',s.brakeDuration],['hover',s.hoverDuration],['descent',s.descentDuration],['dash',s.dashDuration]];
    let time=this.elapsed%phases.reduce((sum,[,duration])=>sum+duration,0);
    for(const [phase,duration] of phases) {
      if(time<duration) {
        const u=time/duration,smooth=u*u*(3-2*u);this.phase=phase;
        this.speedMultiplier=phase==='hover'?0:phase==='brake'?1-smooth:phase==='descent'?.45:phase==='dash'?s.dashSpeedMultiplier:1;
        this.heightOffset=phase==='descent'?-s.diveDepth*smooth:phase==='dash'?-s.diveDepth*(1-smooth):0;
        this.pitch=phase==='descent'?-.10:phase==='dash'?-.17:phase==='brake'?.075:0;
        this.bank=phase==='dash'?Math.sin(u*Math.PI)*.055:Math.sin(this.elapsed*2)*.012;
        return;
      }
      time-=duration;
    }
  }
  advance(dt,{ progress, length, baseSpeed, minProgress=0, maxProgress=1 }) {
    if(this.progress===null)this.progress=THREE.MathUtils.clamp(progress,minProgress,maxProgress);
    this.active=true;
    if(!(dt>0))return this.progress;
    const start=this.progress;
    if(!this.settings.enabled) {
      this.progress=THREE.MathUtils.clamp(progress+baseSpeed*dt/length,minProgress,maxProgress);
      this.heightOffset=0;this.pitch=0;this.bank=0;this.phase='cruise';this.speedMultiplier=1;
    } else {
      let remaining=dt;
      while(remaining>1e-9) {
        const step=Math.min(remaining,.05);remaining-=step;
        if(this.progress>=1-1e-9) {
          this.progress=1;this.phase='endpoint';this.speedMultiplier=0;
          this.heightOffset=THREE.MathUtils.damp(this.heightOffset,0,5,step);this.pitch=0;this.bank=0;
          continue;
        }
        this.sample();
        this.progress=THREE.MathUtils.clamp(this.progress+baseSpeed*this.speedMultiplier*step/length,minProgress,maxProgress);
        this.elapsed+=step;
      }
    }
    this.actualSpeed=(this.progress-start)*length/dt;
    return this.progress;
  }
}

// Keep the preview geometry as the single source. Batch only static geometry;
// each door retains its own pivot so game attacks can open the original rig.
export function createBossFModel({ flight: flightSettings } = {}) {
  const flight = new BossFDragonflyFlight(flightSettings);
  const model = createFlyingWeapon();
  const rig = model.group;
  const doors = [...model.podHinges.left, ...model.podHinges.right, ...model.laserDoors].map(item => item.hinge);
  rig.updateMatrixWorld(true);
  const batches = new Map(), oldGeometries = new Set(), pieces = [];
  rig.traverse(part => {
    if (!part.isMesh) return;
    let parent = part.parent;
    while (parent !== rig && !doors.includes(parent)) parent = parent.parent;
    const owner = parent || rig;
    let materials = batches.get(owner);
    if (!materials) batches.set(owner, materials = new Map());
    let geometries = materials.get(part.material);
    if (!geometries) materials.set(part.material, geometries = []);
    const geometry = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry.clone();
    geometry.deleteAttribute('uv');
    geometry.applyMatrix4(owner.matrixWorld.clone().invert().multiply(part.matrixWorld));
    geometries.push(geometry);oldGeometries.add(part.geometry);pieces.push(part);
  });
  pieces.forEach(piece => piece.removeFromParent());oldGeometries.forEach(geometry => geometry.dispose());
  for (const [owner, materials] of batches) for (const [material, geometries] of materials) {
    const merged = mergeGeometries(geometries, false);geometries.forEach(geometry => geometry.dispose());
    const mesh = new THREE.Mesh(merged, material);mesh.name = `BossF_${owner.name}_${material.name}`;
    mesh.castShadow = true;mesh.receiveShadow = true;owner.add(mesh);
  }
  const group = new THREE.Group();group.name = 'bossF-flying-weapon';group.add(rig);
  const muzzles = {};
  function muzzle(id, position) {
    const node = new THREE.Object3D();node.name = `BossF_${id}_Muzzle_${muzzles[id]?.length || 0}`;node.position.set(...position);rig.add(node);
    (muzzles[id] ||= []).push(node);
  }
  for (const side of [-1, 1]) {
    const prefix = side < 0 ? 'left' : 'right';
    for (let row = 0; row < 3; row++) muzzle(prefix + 'Cannon', [side * 3.55, -.29 + (row - 1) * .19, -4.02]);
    for (let row = 0; row < 3; row++) for (let col = 0; col < 2; col++) muzzle(prefix + 'MissilePod', [side * 2.08 + (col - .5) * .68, 1.06 + (row - 1) * .255, -.68]);
  }
  muzzle('laser', [0, -.67, -3.56]);
  const openings = { leftMissilePod: 0, rightMissilePod: 0, laser: 0 };
  let elapsed = 0;
  function update(dt, openWeapon) {
    elapsed += dt;
    for (const id in openings) openings[id] = THREE.MathUtils.damp(openings[id], id === openWeapon ? 1 : 0, 10, dt);
    model.setPod('left', openings.leftMissilePod);model.setPod('right', openings.rightMissilePod);model.setLaser(openings.laser);
    rig.position.y = Math.sin(elapsed * 1.35) * .10;
    rig.rotation.z = Math.sin(elapsed * .83) * .009;
    rig.rotation.x = THREE.MathUtils.damp(rig.rotation.x, flight.active ? flight.pitch : 0, 9, dt);
    if(flight.active)rig.rotation.z += flight.bank;
  }
  return { group, muzzles, openings, update, flight };
}
