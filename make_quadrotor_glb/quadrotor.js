import * as THREE from 'three';

import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { createFlyingWing, AIRCRAFT_THICKNESS_SCALE, flattenAircraftY } from './flying_wing.js';

// Coordinate convention: +Y up, -Z forward. All visible parts share ONE gray color.
export function createQuadrotor() {
  const group = new THREE.Group();
  group.name = 'Quadrotor_Enemy';
  const material = new THREE.MeshStandardMaterial({ color: 0x929292, roughness: 0.72, metalness: 0.22, flatShading: true });
  material.name = 'Uniform_Gray';
  const smoothMaterial = material.clone();
  smoothMaterial.name = 'Uniform_Gray_Smooth'; smoothMaterial.flatShading = false;
  const materials = [material, smoothMaterial];
  const rotors = [], hatches = [];
  function mesh(geometry, name, parent = group) {
    const object = new THREE.Mesh(geometry, material);
    object.name = name; object.castShadow = true; object.receiveShadow = true;
    parent.add(object); return object;
  }
  function box(name, size, position, parent = group) {
    const geometry=new RoundedBoxGeometry(...size,2,Math.min(...size)*0.22);
    geometry.scale(1,AIRCRAFT_THICKNESS_SCALE,1);
    const object = mesh(geometry, name, parent);
    object.material=smoothMaterial;
    object.position.set(position[0],parent===group?flattenAircraftY(position[1]):position[1]*AIRCRAFT_THICKNESS_SCALE,position[2]); return object;
  }
  // Extruded planar polygons produce a deliberately faceted blockout.
  function plate(name, points, bottom, top, parent = group) {
    const shape = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, -z)));
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: top - bottom, bevelEnabled: false, steps: 1 });
    geometry.rotateX(-Math.PI / 2); geometry.translate(0, bottom, 0);
    return mesh(geometry, name, parent);
  }
  function beam(name, start, end, width, depth, parent = group) {
    const a = new THREE.Vector3(...start), b = new THREE.Vector3(...end);
    const object = mesh(new THREE.BoxGeometry(width, a.distanceTo(b), depth), name, parent);
    object.position.copy(a).add(b).multiplyScalar(0.5);
    object.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.sub(a).normalize());
    return object;
  }
  function duct(name, outer, inner, height, segments = 24) {
    const vertices = [], indices = [];
    for (let level = 0; level < 4; level++) {
      const radius = level < 2 ? outer : inner;
      const y = level % 2 ? height / 2 : -height / 2;
      for (let i = 0; i < segments; i++) {
        const angle = i / segments * Math.PI * 2;
        vertices.push(Math.cos(angle) * radius, y, Math.sin(angle) * radius);
      }
    }
    for (let i = 0; i < segments; i++) {
      const j = (i + 1) % segments;
      for (const [a,b,c,d] of [[i,j,segments+j,segments+i], [2*segments+j,2*segments+i,3*segments+i,3*segments+j],
        [segments+i,segments+j,3*segments+j,3*segments+i], [j,i,2*segments+i,2*segments+j]]) {
        indices.push(a,d,b,b,d,c);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3)); geometry.setIndex(indices);
    geometry.computeVertexNormals();
    // Flat shading keeps each of the 24 ring facets legible.
    return mesh(geometry, name);
  }

  createFlyingWing({ mesh, material: smoothMaterial });
  const centers = [[-2.28,-2.06],[2.28,-2.06],[-2.28,2.06],[2.28,2.06]];
  centers.forEach(([x,z],index) => {
    const shroud = duct('Duct_'+index,1.94,1.76,0.34); shroud.position.set(x,0.01,z);
    // Three fixed under-rotor braces. Only blades + hub rotate.
    for (let j=0;j<3;j++) {
      const a=j*Math.PI*2/3;
      beam('Stator_'+index+'_'+j,[x,-0.10,z],[x+Math.cos(a)*1.77,-0.10,z+Math.sin(a)*1.77],0.07,0.075);
    }
    const rotor=new THREE.Group(); rotor.name='Rotor_'+index; rotor.position.set(x,0.12,z); group.add(rotor); rotors.push(rotor);
    const hub=mesh(new THREE.CylinderGeometry(0.19,0.23,0.18,8),'Hub_'+index,rotor); hub.position.y=0.03;
    for (let j=0;j<8;j++) {
      const blade=plate('Blade_'+index+'_'+j,[[0.16,-0.07],[0.44,-0.10],[1.70,0.075],[1.68,0.19],[0.42,0.07]],-0.03,0.03,rotor);
      blade.rotation.y=j*Math.PI/4;
    }
  });

  // A hollow bay between all four rotors. No solid bottom beneath the doors.
  box('Bay_Roof',[1.56,0.10,1.86],[0,0.00,0.02]);
  for (const side of [-1,1]) box('Bay_Side_'+side,[0.10,0.51,1.86],[side*0.79,-0.27,0.02]);
  for (const end of [-1,1]) box('Bay_End_'+end,[1.48,0.51,0.09],[0,-0.27,0.02+end*0.91]);
  for (const side of [-1,1]) {
    const pivot=new THREE.Group(); pivot.name=side<0?'Hatch_Left':'Hatch_Right';
    pivot.position.set(side*0.77,flattenAircraftY(-0.55),0.02); group.add(pivot); hatches.push(pivot);
    box(pivot.name+'_Panel',[0.762,0.09,1.70],[-side*0.386,-0.005,0],pivot);
    box(pivot.name+'_Rib',[0.55,0.06,0.13],[-side*0.386,-0.080,0],pivot);
    for (const z of [-0.60,0.60]) {
      const hingeGeometry=new THREE.CylinderGeometry(0.07,0.07,0.23,8);
      hingeGeometry.rotateX(Math.PI/2);hingeGeometry.scale(1,AIRCRAFT_THICKNESS_SCALE,1);
      const hinge=mesh(hingeGeometry,pivot.name+'_Hinge_'+z);
      hinge.position.set(side*0.79,flattenAircraftY(-0.55),z+0.02);
    }
  }

  function setHatch(amount) { hatches[0].rotation.z=-amount*Math.PI*100/180; hatches[1].rotation.z=amount*Math.PI*100/180; }
  const directions=[1,-1,-1,1];
  const rotationTracks=rotors.map((rotor,index) => {
    const times=[0,0.5,1,1.5,2], values=[];
    for (let i=0;i<5;i++) values.push(...new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),directions[index]*i*Math.PI/2).toArray());
    return new THREE.QuaternionKeyframeTrack(rotor.name+'.quaternion',times,values);
  });
  const hatchTracks=hatches.map((hatch,index)=>new THREE.QuaternionKeyframeTrack(hatch.name+'.quaternion',[0,1],
    [0,0,0,1,...new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1),(index===0?-1:1)*Math.PI*100/180).toArray()]));
  const animations=[new THREE.AnimationClip('Rotor_Spin',2,rotationTracks),new THREE.AnimationClip('Hatch_Open',1,hatchTracks)];
  let triangles=0;
  group.traverse(object=>{if(object.isMesh) triangles+=(object.geometry.index?.count??object.geometry.attributes.position.count)/3;});
  group.userData={description:'Low-poly gray quadrotor enemy; central underside double hatch',forward:'-Z',triangles};
  return {group,material,materials,rotors,hatches,directions,setHatch,animations,triangles};
}


