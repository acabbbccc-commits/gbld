import * as THREE from 'three';
import { createQuadrotor } from '../make_quadrotor_glb/quadrotor.js';

export function createBossEFlyingWingModel(){
  const airframe=createQuadrotor(),group=new THREE.Group();group.name='bossE-flying-wing';
  airframe.group.rotation.y=Math.PI;group.add(airframe.group);
  const weaponMounts={};
  for(const [id,position] of Object.entries({leftCannon:[-0.94,0.25,-1.78],rightCannon:[0.94,0.25,-1.78],droneBay:[0,-0.30,0.02]})){
    const mount=new THREE.Object3D();mount.name='bossE-'+id;mount.position.set(...position);airframe.group.add(mount);weaponMounts[id]=mount;
  }
  group.userData.displayName='Boss E';return {group,airframe,weaponMounts};
}
