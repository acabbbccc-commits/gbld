import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

export const AIRCRAFT_THICKNESS_SCALE = 1 / 2;
export const AIRCRAFT_DATUM_Y = 0.10;
export function flattenAircraftY(y) { return AIRCRAFT_DATUM_Y + (y - AIRCRAFT_DATUM_Y) * AIRCRAFT_THICKNESS_SCALE; }

// Reference-inspired blended flying wing. Rotor geometry is owned by quadrotor.js.
export function createFlyingWing({ mesh, material }) {
  const span=4.24, crossSections=64, profileSteps=32;
  const front=[[0,-3.40],[0.36,-3.16],[1.0,-2.63],[2.2,-1.57],[3.55,-0.40],[4.10,0.10],[4.24,0.36]];
  // Rounded changes of sweep retain the characteristic flying-wing sawtooth rear edge.
  const rear=[[0,1.57],[0.48,1.50],[0.85,0.95],[1.34,0.69],[1.76,0.74],[2.10,0.48],
    [2.47,-0.23],[2.74,-0.30],[3.04,0.18],[3.55,0.65],[4.10,0.72],[4.24,0.51]];
  function edge(points,x) {
    let i=0;while(i<points.length-2&&x>points[i+1][0])i++;
    const [x0,z0]=points[i],[x1,z1]=points[i+1],t=(x-x0)/(x1-x0);
    const prev=points[Math.max(i-1,0)],next=points[Math.min(i+2,points.length-1)],d=x1-x0;
    const m0=(z1-prev[1])/(x1-prev[0]),m1=(next[1]-z0)/(next[0]-x0);
    return (2*t**3-3*t*t+1)*z0+(t**3-2*t*t+t)*d*m0+(-2*t**3+3*t*t)*z1+(t**3-t*t)*d*m1;
  }
  function heights(x,z,t) {
    const ax=Math.abs(x),foil=Math.sqrt(Math.max(0,1-(1-2*t)**2));
    const thickness=0.11*Math.pow(1-ax/span,0.8)+0.016;
    const center=0.30+0.018*Math.sin(Math.PI*t);
    // Central fuselage, wing roots and engine shoulders are sculpted into ONE skin.
    const dorsal=0.43*Math.exp(-((x/0.66)**2)-((z+0.90)/1.75)**4);
    const nose=0.15*Math.exp(-((x/0.43)**2)-((z+2.25)/0.63)**2);
    const shoulders=0.13*(Math.exp(-(((x-0.99)/0.43)**2))+Math.exp(-(((x+0.99)/0.43)**2)))*Math.exp(-(((z+0.38)/1.05)**4));
    const blend=Math.pow(Math.sin(Math.PI*t),0.65);
    return {upper:center+thickness*foil+(dorsal+nose+shoulders)*blend,lower:center-thickness*foil-0.08*Math.exp(-((x/0.90)**2))*foil};
  }
  function topAt(x,z) {
    const ax=Math.min(Math.abs(x),span),t=THREE.MathUtils.clamp((z-edge(front,ax))/(edge(rear,ax)-edge(front,ax)),0,1);
    return heights(x,z,t).upper;
  }
  function smoothMesh(geometry,name){
    // Bake the vertical reduction into geometry so GLB and preview have identical thickness.
    geometry.scale(1,AIRCRAFT_THICKNESS_SCALE,1);
    geometry.translate(0,AIRCRAFT_DATUM_Y*(1-AIRCRAFT_THICKNESS_SCALE),0);
    const object=mesh(geometry,name);object.material=material;return object;
  }
  function indexed(positions,indices){const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setIndex(indices);geometry.computeVertexNormals();return geometry;}

  const vertices=[],faces=[];
  for(let i=0;i<=crossSections;i++){
    const x=-span+2*span*i/crossSections,ax=Math.abs(x);
    for(let j=0;j<profileSteps;j++){
      const angle=j/profileSteps*Math.PI*2,t=(1-Math.cos(angle))/2,z=THREE.MathUtils.lerp(edge(front,ax),edge(rear,ax),t),h=heights(x,z,t);
      vertices.push(x,Math.sin(angle)>=0?h.upper:h.lower,z);
    }
  }
  for(let i=0;i<crossSections;i++)for(let j=0;j<profileSteps;j++){
    const k=(j+1)%profileSteps,a=i*profileSteps+j,b=(i+1)*profileSteps+j,c=(i+1)*profileSteps+k,d=i*profileSteps+k;
    faces.push(a,d,b,b,d,c);
  }
  for(const end of [0,crossSections]){
    const offset=end*profileSteps,x=end===0?-span:span,z=(edge(front,span)+edge(rear,span))/2,center=vertices.length/3;
    vertices.push(x,0.30,z);
    for(let j=0;j<profileSteps;j++){const a=offset+j,b=offset+(j+1)%profileSteps;faces.push(...(end===0?[center,a,b]:[center,b,a]));}
  }
  smoothMesh(indexed(vertices,faces),'Blended_Flying_Wing');

  // Same-gray cockpit panels: a low, swept visor follows the nose rather than a separate dome.
  const canopyOutline=[[-0.32,-2.62],[0,-2.83],[0.32,-2.62],[0.44,-2.04],[0.28,-1.87],[-0.28,-1.87],[-0.44,-2.04]];
  const cockpitPositions=[0,topAt(0,-2.30)+0.045,-2.30],cockpitFaces=[],boundary=[];
  canopyOutline.forEach(([x,z],i)=>{const [nx,nz]=canopyOutline[(i+1)%canopyOutline.length];for(let k=0;k<3;k++)boundary.push([THREE.MathUtils.lerp(x,nx,k/3),THREE.MathUtils.lerp(z,nz,k/3)]);});
  for(let ring=1;ring<=6;ring++)boundary.forEach(([x,z])=>{const t=ring/6,px=x*t,pz=THREE.MathUtils.lerp(-2.30,z,t);cockpitPositions.push(px,topAt(px,pz)+0.045,pz);});
  const count=boundary.length;
  for(let i=0;i<count;i++)cockpitFaces.push(0,1+(i+1)%count,1+i);
  for(let ring=1;ring<6;ring++)for(let i=0;i<count;i++){
    const a=1+(ring-1)*count+i,b=1+(ring-1)*count+(i+1)%count,c=1+ring*count+i,d=1+ring*count+(i+1)%count;
    cockpitFaces.push(a,b,c,b,d,c);
  }
  smoothMesh(indexed(cockpitPositions,cockpitFaces),'Integrated_Cockpit');
  function seam(name,points,radius=0.009,lift=0.013){
    const positions=[];
    for(let i=0;i<points.length-1;i++){
      const [x0,z0]=points[i],[x1,z1]=points[i+1];
      for(let j=0;j<6;j++){const t=j/6,x=THREE.MathUtils.lerp(x0,x1,t),z=THREE.MathUtils.lerp(z0,z1,t);positions.push(new THREE.Vector3(x,topAt(x,z)+lift,z));}
    }
    const [x,z]=points.at(-1);positions.push(new THREE.Vector3(x,topAt(x,z)+lift,z));
    smoothMesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(positions),positions.length, radius,4,false),name);
  }
  seam('Cockpit_Rim',[...canopyOutline,canopyOutline[0]],0.013,0.046);
  seam('Cockpit_Center_Frame',[[0,-2.80],[0,-2.53],[0,-1.90]],0.012,0.051);

  // Thin hollow intake hoods, not painted dark polygons. Gray interior is shaded by the cavity.
  for(const side of [-1,1]) {
    const xCenter=side*0.98,segments=16,lengthSteps=14,positions=[],indices=[];
    const zStart=-1.64,zEnd=0.37;
    for(let layer=0;layer<2;layer++)for(let i=0;i<=lengthSteps;i++){
      const s=i/lengthSteps,z=THREE.MathUtils.lerp(zStart,zEnd,s),width=0.37*(1-0.35*s);
      const height=0.25*Math.pow(1-s,0.80)+0.012;
      for(let j=0;j<=segments;j++){
        const angle=j/segments*Math.PI,x=xCenter+width*Math.cos(angle),base=topAt(x,z);
        const offset=layer===0?0.034:0.002;
        positions.push(x,base+(height+offset)*Math.sin(angle)+0.005,z);
      }
    }
    const stride=segments+1,layerOffset=(lengthSteps+1)*stride;
    for(let layer=0;layer<2;layer++)for(let i=0;i<lengthSteps;i++)for(let j=0;j<segments;j++){
      const a=layer*layerOffset+i*stride+j,b=a+stride,c=b+1,d=a+1;
      indices.push(...(layer===0?[a,d,b,b,d,c]:[a,b,d,b,c,d]));
    }
    // Rolled lip around the open mouth, and a recessed back wall at the aft end.
    for(const end of [0,lengthSteps])for(let j=0;j<segments;j++){
      const a=end*stride+j,b=a+1,c=a+layerOffset,d=b+layerOffset;
      indices.push(...(end===0?[a,c,b,b,c,d]:[a,b,c,b,d,c]));
    }
    smoothMesh(indexed(positions,indices),'Intake_Hood_'+side);
    const backZ=-0.83,backPositions=[xCenter,topAt(xCenter,backZ)+0.01,backZ],backFaces=[];
    const s=(backZ-zStart)/(zEnd-zStart),width=0.37*(1-0.35*s),height=0.25*Math.pow(1-s,0.8);
    for(let j=0;j<=segments;j++){const angle=j/segments*Math.PI,x=xCenter+width*Math.cos(angle);backPositions.push(x,topAt(x,backZ)+height*Math.sin(angle),backZ);if(j<segments)backFaces.push(0,j+2,j+1);}
    smoothMesh(indexed(backPositions,backFaces),'Intake_Recess_'+side);
    // Wing surface seams are shallow geometric lines and use the same gray material.
    seam('Wing_Panel_Line_'+side,[[side*1.33,-1.71],[side*1.71,-1.39],[side*3.65,0.34],[side*3.86,0.45]],0.006);
    seam('Rear_Control_Surface_'+side,[[side*1.41,0.47],[side*1.73,0.50],[side*2.08,0.24],[side*2.45,-0.39]],0.006);
    seam('Engine_Exhaust_Rim_'+side,[[side*0.71,0.64],[side*0.96,0.63],[side*1.28,0.54]],0.017);
  }

  function fairing(name,points){
    const shape=new THREE.Shape(points.map(([x,z])=>new THREE.Vector2(x,-z)));
    let geometry=new THREE.ExtrudeGeometry(shape,{depth:0.08,bevelEnabled:true,bevelSize:0.033,bevelThickness:0.033,bevelSegments:3,curveSegments:8});
    geometry.rotateX(-Math.PI/2);geometry.translate(0,-0.03,0);geometry.deleteAttribute('normal');geometry.deleteAttribute('uv');geometry=mergeVertices(geometry);geometry.computeVertexNormals();smoothMesh(geometry,name);
  }
  for(const side of [-1,1])fairing('Side_Fairing_'+side,[[side*3.69,-0.69],[side*3.39,-0.18],[side*3.36,0.18],[side*3.69,0.69],[side*3.55,0.78],[side*3.19,0.20],[side*3.22,-0.20],[side*3.55,-0.78]]);
  const connector=[[-1.15,-3.60],[-0.70,-3.35],[0,-3.16],[0.70,-3.35],[1.15,-3.60],[1.23,-3.40],[0.80,-3.15],[0,-2.97],[-0.80,-3.15],[-1.23,-3.40]];
  fairing('Forward_Fairing',connector);fairing('Rear_Fairing',connector.map(([x,z])=>[x,-z]));
}
