import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// AR.Drone 2.0 indoor-hull silhouette for the game's small drone asset.
// Y up, -Z forward. No textures; one gray material, five meshes, shared geometry.
let assets;
const centers=[[-0.17,-0.155],[0.17,-0.155],[-0.17,0.155],[0.17,0.155]];
const directions=[1,-1,-1,1];
function buildAssets(){
  const pieces=[];
  function add(g,position=[0,0,0],rotation=[0,0,0]){
    const matrix=new THREE.Matrix4().compose(new THREE.Vector3(...position),new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)),new THREE.Vector3(1,1,1));
    g.applyMatrix4(matrix);g.deleteAttribute('uv');pieces.push(g.index?g.toNonIndexed():g);
  }
  function guard(x,z){
    const v=[],indices=[],n=10;
    for(let layer=0;layer<4;layer++)for(let i=0;i<n;i++){
      const a=i/n*Math.PI*2,r=layer<2?0.15:0.129,y=layer%2?0.016:-0.019;
      v.push(x+Math.cos(a)*r,y,z+Math.sin(a)*r);
    }
    for(let i=0;i<n;i++){
      const j=(i+1)%n;
      for(const [a,b,c,d] of [[i,j,n+j,n+i],[2*n+j,2*n+i,3*n+i,3*n+j],[n+i,n+j,3*n+j,3*n+i],[j,i,2*n+i,2*n+j]])indices.push(a,d,b,b,d,c);
    }
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(v,3));g.setIndex(indices);g.computeVertexNormals();add(g);
  }
  // Faceted elongated removable foam cover and shallow underside electronics pod.
  const body=new THREE.SphereGeometry(1,8,4);body.scale(0.069,0.041,0.20);add(body,[0,0.015,-0.009]);
  add(new THREE.BoxGeometry(0.075,0.032,0.17),[0,-0.027,0.005]);
  const lens=new THREE.CylinderGeometry(0.014,0.014,0.009,6);add(lens,[0,0.013,-0.201],[Math.PI/2,0,0]);
  for(const [x,z] of centers){
    guard(x,z);
    const length=Math.hypot(x,z),arm=new THREE.BoxGeometry(0.019,0.015,length);
    add(arm,[x/2,-0.014,z/2],[0,Math.atan2(x,z),0]);
    add(new THREE.CylinderGeometry(0.019,0.022,0.047,6),[x,-0.018,z]);
    add(new THREE.BoxGeometry(0.028,0.018,0.038),[x,-0.052,z]);
  }
  // Foam guard connections distinguish this from the carrier's large ducted fans.
  for(const x of [-0.17,0.17])add(new THREE.BoxGeometry(0.022,0.026,0.073),[x,-0.006,0]);
  for(const z of [-0.155,0.155])add(new THREE.BoxGeometry(0.065,0.026,0.022),[0,-0.006,z]);
  const staticGeometry=mergeGeometries(pieces,false);pieces.forEach(p=>p.dispose());
  const propParts=[];
  const hub=new THREE.CylinderGeometry(0.014,0.014,0.009,6);hub.deleteAttribute('uv');propParts.push(hub.toNonIndexed());hub.dispose();
  // Two thin tapered propeller blades per motor, rather than eight spokes.
  for(const side of [-1,1]){
    const shape=new THREE.Shape([[0.008,-0.008],[0.043,-0.014],[0.122,-0.010],[0.123,0.011],[0.036,0.009]].map(([x,z])=>new THREE.Vector2(side*x,-side*z)));
    const g=new THREE.ExtrudeGeometry(shape,{depth:0.003,bevelEnabled:false,steps:1});g.rotateX(-Math.PI/2);g.translate(0,-0.0015,0);g.deleteAttribute('uv');propParts.push(g);
  }
  const rotorGeometry=mergeGeometries(propParts,false);propParts.forEach(p=>p.dispose());
  const triangles=(staticGeometry.attributes.position.count+4*rotorGeometry.attributes.position.count)/3;
  return {staticGeometry,rotorGeometry,triangles};
}
export function getMicroDroneAssets(){return assets??=buildAssets();}
export function createMicroDrone(){
  const {staticGeometry,rotorGeometry,triangles}=getMicroDroneAssets();
  const material=new THREE.MeshStandardMaterial({color:0x929292,roughness:0.78,metalness:0.12,flatShading:true});material.name='Micro_Drone_Gray';
  const group=new THREE.Group();group.name='Micro_Drone';
  const hull=new THREE.Mesh(staticGeometry,material);hull.name='Micro_Drone_Hull';group.add(hull);
  const rotors=centers.map(([x,z],i)=>{
    const rotor=new THREE.Mesh(rotorGeometry,material);rotor.name='MicroRotor_'+i;rotor.position.set(x,0.027,z);group.add(rotor);return rotor;
  });
  group.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true;}});
  const tracks=rotors.map((rotor,index)=>{
    const values=[];for(let i=0;i<5;i++)values.push(...new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),directions[index]*i*Math.PI/2).toArray());
    return new THREE.QuaternionKeyframeTrack(rotor.name+'.quaternion',[0,0.25,0.5,0.75,1],values);
  });
  group.userData={role:'game-drone',forward:'-Z',triangles};
  return {group,material,materials:[material],rotors,directions,triangles,hatches:[],setHatch(){},animations:[new THREE.AnimationClip('Micro_Rotor_Spin',1,tracks)]};
}

// A swarm can use two instanced draw calls: all bodies + all rotating propellers.
export function createMicroDroneInstances(count=64){
  if(!Number.isInteger(count)||count<1||count>4096)throw new RangeError('Drone count must be 1..4096');
  const {staticGeometry,rotorGeometry}=getMicroDroneAssets();
  const material=new THREE.MeshStandardMaterial({color:0x929292,roughness:0.78,metalness:0.12,flatShading:true});
  const group=new THREE.Group(),hulls=new THREE.InstancedMesh(staticGeometry,material,count),props=new THREE.InstancedMesh(rotorGeometry,material,count*4);
  hulls.name='Micro_Drone_Bodies';props.name='Micro_Drone_Propellers';group.add(hulls,props);
  hulls.instanceMatrix.setUsage(THREE.DynamicDrawUsage);props.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  hulls.frustumCulled=false;props.frustumCulled=false;
  const pose=new THREE.Matrix4(),rotorPose=new THREE.Matrix4(),local=new THREE.Matrix4(),rotation=new THREE.Quaternion(),unit=new THREE.Vector3(1,1,1),axis=new THREE.Vector3(0,1,0);
  function setPose(index,position,quaternion,phase=0,scale=1){
    if(!Number.isInteger(index)||index<0||index>=count)throw new RangeError('Drone index out of range');
    pose.compose(position,quaternion,unit.setScalar(scale));hulls.setMatrixAt(index,pose);
    unit.setScalar(1);
    centers.forEach(([x,z],i)=>{local.compose(new THREE.Vector3(x,0.027,z),rotation.setFromAxisAngle(axis,phase*directions[i]),unit);rotorPose.multiplyMatrices(pose,local);props.setMatrixAt(index*4+i,rotorPose);});
    hulls.instanceMatrix.needsUpdate=true;props.instanceMatrix.needsUpdate=true;
  }
  return {group,hulls,props,setPose,count,dispose(){material.dispose();hulls.dispose();props.dispose();}};
}
