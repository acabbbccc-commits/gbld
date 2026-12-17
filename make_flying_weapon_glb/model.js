import * as THREE from 'three';

// Blockout coordinates: Y up, -Z forward. Hinges are independent named nodes.
export function createFlyingWeapon() {
  const group = new THREE.Group(); group.name = 'Crimson_Flying_Weapon';
  const palette = {
    red: [0x9d2325, .72, .18], scarlet: [0xb52e2c, .68, .18], darkRed: [0x59151a, .78, .18],
    graphite: [0x4a4b4d, .74, .32], edge: [0x646467, .67, .35], black: [0x161a1e, .84, .25],
    silver: [0xadb0b3, .52, .55], blue: [0x294b76, .69, .25], lens: [0x547681, .36, .35]
  };
  const mats = Object.fromEntries(Object.entries(palette).map(([key,[color,roughness,metalness]]) => {
    const m = new THREE.MeshStandardMaterial({color,roughness,metalness,flatShading:true});m.name=key;return [key,m];
  }));
  mats.lens.emissive.set(0x143b45); mats.lens.emissiveIntensity=.25;
  function mesh(name, geometry, material='red', parent=group) {
    const m=new THREE.Mesh(geometry,mats[material]);m.name=name;m.castShadow=true;m.receiveShadow=true;parent.add(m);return m;
  }
  function box(name,size,pos,material='red',parent=group) {
    const m=mesh(name,new THREE.BoxGeometry(...size),material,parent);m.position.set(...pos);return m;
  }
  function beam(name,a,b,width,depth,material='red',parent=group) {
    const start=new THREE.Vector3(...a),end=new THREE.Vector3(...b);
    const m=box(name,[width,start.distanceTo(end),depth],start.clone().add(end).multiplyScalar(.5).toArray(),material,parent);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),end.sub(start).normalize());return m;
  }
  function tube(name,radius,length,pos,material='graphite',parent=group,segments=8) {
    const m=mesh(name,new THREE.CylinderGeometry(radius,radius,length,segments),material,parent);m.rotation.x=Math.PI/2;m.position.set(...pos);return m;
  }
  function loft(name,rings,material='red',parent=group,segments=8) {
    const vertices=[],indices=[];
    for (const [z,rx,ry,cy=0,cx=0] of rings) for(let i=0;i<segments;i++) {
        const t=(i+.5)*Math.PI*2/segments;
        const height=name==='Main_Hull'&&Math.sin(t)>0?ry-Math.min(.19,ry*.5):ry;
        vertices.push(cx+Math.cos(t)*rx,cy+Math.sin(t)*height,z);
    }
    for(let r=0;r<rings.length-1;r++) for(let i=0;i<segments;i++) {
      const a=r*segments+i,b=r*segments+(i+1)%segments,c=b+segments,d=a+segments;indices.push(a,b,c,a,c,d);
    }
    for(const [r,reverse] of [[0,true],[rings.length-1,false]]) {
      const offset=vertices.length/3;const [z,,,cy=0,cx=0]=rings[r];vertices.push(cx,cy,z);
      for(let i=0;i<segments;i++){const a=r*segments+i,b=r*segments+(i+1)%segments;indices.push(offset,reverse?b:a,reverse?a:b);}
    }
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));g.setIndex(indices);g.computeVertexNormals();return mesh(name,g,material,parent);
  }
  function plate(name,points,bottom,top,material='red',parent=group) {
    const shape=new THREE.Shape(points.map(([x,z])=>new THREE.Vector2(x,-z)));
    const g=new THREE.ExtrudeGeometry(shape,{depth:top-bottom,bevelEnabled:false,steps:1});g.rotateX(-Math.PI/2);g.translate(0,bottom,0);return mesh(name,g,material,parent);
  }
  function sidePlate(name,points,x0,x1,material='red',parent=group,bevel=.025) {
    const shape=new THREE.Shape(points.map(([y,z])=>new THREE.Vector2(-z,y)));
    const g=new THREE.ExtrudeGeometry(shape,{depth:x1-x0,bevelEnabled:bevel>0,bevelSize:bevel,bevelThickness:bevel,bevelSegments:1,steps:1});
    g.rotateY(Math.PI/2);g.translate(x0,0,0);return mesh(name,g,material,parent);
  }
  function frame(name,outerX,outerY,innerX,innerY,depth,pos,material='graphite',parent=group) {
    const outer=[],inner=[];
    for(let j=0;j<8;j++){const a=(j+.5)*Math.PI/4;outer.push(new THREE.Vector2(Math.cos(a)*outerX,Math.sin(a)*outerY));inner.unshift(new THREE.Vector2(Math.cos(a)*innerX,Math.sin(a)*innerY));}
    const shape=new THREE.Shape(outer);shape.holes.push(new THREE.Path(inner));
    const g=new THREE.ExtrudeGeometry(shape,{depth,bevelEnabled:false,steps:1});g.translate(pos[0],pos[1],pos[2]-depth/2);return mesh(name,g,material,parent);
  }
  function hose(name,points,radius=.075,parent=group) {
    for(let j=0;j<points.length-1;j++) {
      const a=new THREE.Vector3(...points[j]),b=new THREE.Vector3(...points[j+1]),direction=b.clone().sub(a),length=direction.length();
      const quaternion=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),direction.normalize());
      const body=mesh(name+'_Segment_'+j,new THREE.CylinderGeometry(radius,radius,length,6),'blue',parent);body.position.copy(a).add(b).multiplyScalar(.5);body.quaternion.copy(quaternion);
      const count=Math.max(2,Math.ceil(length/.12));
      for(let k=0;k<count;k++) {
        const band=mesh(name+'_Rib_'+j+'_'+k,new THREE.CylinderGeometry(radius*1.23,radius*1.23,.045,6),'graphite',parent);
        band.position.copy(a).lerp(b,(k+.5)/count);band.quaternion.copy(quaternion);
      }
    }
  }
  function surfaceAt(rings,z,x,segments=10) {
    const i=rings.findIndex((r,j)=>j<rings.length-1&&r[0]<=z&&rings[j+1][0]>=z),a=rings[Math.max(i,0)],b=rings[Math.max(i,0)+1],t=(z-a[0])/(b[0]-a[0]);
    const rx=THREE.MathUtils.lerp(a[1],b[1],t),ry=THREE.MathUtils.lerp(a[2],b[2],t),cy=THREE.MathUtils.lerp(a[3]??0,b[3]??0,t),profile=[];
    for(let j=0;j<segments/2;j++){const angle=(j+.5)*Math.PI*2/segments;profile.push([Math.cos(angle)*rx,cy+Math.sin(angle)*ry]);}
    profile.sort((p,q)=>p[0]-q[0]);
    for(let j=0;j<profile.length-1;j++){const [ax,ay]=profile[j],[bx,by]=profile[j+1];if(x>=ax&&x<=bx)return [x,THREE.MathUtils.lerp(ay,by,(x-ax)/(bx-ax))+.025,z];}
    return [x,cy+.025,z];
  }
  function seam(name,points,material='darkRed',width=.018){for(let j=0;j<points.length-1;j++)beam(name+'_'+j,points[j],points[j+1],width,width,material);}
  function surfaceSeam(name,rings,path,width=.018) {
    const samples=[];
    for(let j=0;j<path.length-1;j++) {
      const a=path[j],b=path[j+1],count=Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/.08);
      for(let k=0;k<count;k++)samples.push([THREE.MathUtils.lerp(a[0],b[0],k/count),THREE.MathUtils.lerp(a[1],b[1],k/count)]);
    }
    samples.push(path.at(-1));const positions=[],indices=[];
    samples.forEach(([z,x],j)=>{
      const next=samples[Math.min(j+1,samples.length-1)],previous=samples[Math.max(j-1,0)],dx=next[1]-previous[1],dz=next[0]-previous[0],length=Math.hypot(dx,dz);
      for(const s of [-1,1])positions.push(...surfaceAt(rings,z+s*dx/length*width/2,x-s*dz/length*width/2));
      if(j<samples.length-1){const a=j*2;indices.push(a,a+1,a+2,a+1,a+3,a+2);}
    });
    const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setIndex(indices);geometry.computeVertexNormals();return mesh(name,geometry,'darkRed');
  }
  // Thick independent armor plates leave real open gutters over a lower internal deck.
  function solidArmor(name,outline,thickness=.10,ridge=.04,material='red') {
    const points=outline.map(p=>[...p]);let area=0;
    points.forEach((p,i)=>{const q=points[(i+1)%points.length];area+=p[0]*q[2]-q[0]*p[2];});
    if(area>0)points.reverse();
    const center=points.reduce((sum,p)=>sum.map((v,i)=>v+p[i]/points.length),[0,0,0]),n=points.length;
    const positions=points.flat();positions.push(...points.flatMap(([x,y,z])=>[x,y-thickness,z]));
    positions.push(center[0],center[1]+ridge,center[2],center[0],center[1]-thickness,center[2]);
    const indices=[];
    for(let j=0;j<n;j++){const k=(j+1)%n;indices.push(2*n,j,k,2*n+1,n+k,n+j,j,n+j,k,k,n+j,n+k);}
    const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setIndex(indices);geometry.computeVertexNormals();
    const panel=mesh(name,geometry,material);panel.userData.armorThickness=thickness;return panel;
  }
  function skinPlate(name,outline,rings,raise=.045,thickness=.105,ridge=.025,material='red') {
    return solidArmor(name,outline.map(([x,z])=>{const p=surfaceAt(rings,z,x);p[1]+=raise-.025;return p;}),thickness,ridge,material);
  }
  function slottedSkinPlate(name,outline,holes,rings,raise=.06,thickness=.13) {
    const boundary=outline.map(([x,z])=>new THREE.Vector2(x,-z)),cuts=holes.map(path=>path.map(([x,z])=>new THREE.Vector2(x,-z)));
    const faces=THREE.ShapeUtils.triangulateShape(boundary,cuts),loops=[boundary,...cuts],points=loops.flat(),n=points.length;
    const top=points.map(p=>{const position=surfaceAt(rings,-p.y,p.x);position[1]+=raise-.025;return position;}),positions=top.flat();
    positions.push(...top.flatMap(([x,y,z])=>[x,y-thickness,z]));const indices=[];
    for(const face of faces){let [a,b,c]=face;const normal=new THREE.Vector3().subVectors(new THREE.Vector3(...top[b]),new THREE.Vector3(...top[a])).cross(new THREE.Vector3().subVectors(new THREE.Vector3(...top[c]),new THREE.Vector3(...top[a])));if(normal.y<0)[b,c]=[c,b];indices.push(a,b,c,n+a,n+c,n+b);}
    let offset=0;
    loops.forEach((loop,loopIndex)=>{
      let area=0;loop.forEach((p,j)=>{const q=loop[(j+1)%loop.length];area+=p.x*q.y-q.x*p.y;});
      for(let j=0;j<loop.length;j++){const a=offset+j,b=offset+(j+1)%loop.length;const outward=(area>0)===(loopIndex===0);if(outward)indices.push(a,n+a,b,b,n+a,n+b);else indices.push(a,b,n+a,b,n+b,n+a);}
      offset+=loop.length;
    });
    const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setIndex(indices);geometry.computeVertexNormals();
    const panel=mesh(name,geometry,'scarlet');panel.userData={armorThickness:thickness,openSlots:holes.length};return panel;
  }

  // Continuous broad nose and humped hull, followed by a long tapered tail.
  loft('Main_Hull',[[-3.30,.065,.14,-.02],[-2.90,.48,.36,.02],[-2.15,.94,.53,.11],[-1.35,1.17,.65,.17],[-.4,1.33,.71,.23],[.70,1.24,.74,.3],[1.55,1.04,.61,.29],[2.1,.72,.44,.22]],'red',group,12);
  const noseRings=[[-3.11,.12,.06,.23],[-2.4,.57,.14,.57],[-1.58,.94,.18,.79],[-.75,.93,.17,.89],[-.60,.60,.11,.89]];
  const rearRings=[[-.47,.57,.11,.82],[.25,.89,.21,.85],[.95,.77,.23,.83],[1.5,.47,.18,.73]];
  loft('Head_Recessed_Deck',noseRings.map(([z,rx,,cy])=>[z,rx*.98,.045,cy-.065]),'darkRed',group,10);
  loft('Dorsal_Recessed_Deck',rearRings.map(([z,rx,,cy])=>[z,rx*.98,.115,cy-.065]),'darkRed',group,10);
  skinPlate('Head_Tip_Armor',[[0,-3.08],[.31,-2.57],[.32,-2.43],[-.32,-2.43],[-.31,-2.57]],noseRings,.045,.11,.035,'scarlet');
  for(const side of [-1,1]) {
    const tag=side<0?'Left':'Right';
    slottedSkinPlate('Head_Main_Plate_'+tag,[[.065,-2.36],[.34,-2.36],[.73,-1.87],[.83,-1.36],[.28,-1.16],[.14,-1.62]].map(([x,z])=>[x*side,z]),[[[.40,-1.93],[.46,-1.95],[.64,-1.54],[.57,-1.49]].map(([x,z])=>[x*side,z])],noseRings);
    skinPlate('Head_Temple_Plate_'+tag,[[.29,-1.09],[.82,-1.29],[.87,-.88],[.57,-.645],[.24,-.72]].map(([x,z])=>[x*side,z]),noseRings,.07,.145,.035,'red');
    // Long shoulder flanges bend out and down instead of lying on a smooth hull.
    solidArmor('Head_Outer_Flange_'+tag,[[side*.63,.67,-2.02],[side*.87,.79,-1.69],[side*1.10,.84,-1.18],[side*1.19,.72,-.84],[side*1.53,.45,-.95],[side*1.28,.39,-1.48],[side*.79,.48,-2.05]],.12,.035,'red');
    solidArmor('Neck_Side_Cowl_'+tag,[[side*.64,1.04,-.38],[side*.84,1.06,-.03],[side*1.13,.77,.40],[side*1.20,.61,.15],[side*1.04,.65,-.35]],.13,.045,'red');
    sidePlate('Neck_Recessed_Vent_'+tag,[[.68,-.30],[.88,-.17],[.86,.46],[.60,.39]],side*1.0-.042,side*1.0+.042,'black',group,0);
    for(let j=0;j<4;j++)beam('Neck_Vent_Tooth_'+tag+j,[side*.92,.90,-.18+j*.16],[side*1.09,.67,-.11+j*.16],.043,.07,'edge');
    // Raised lips bound the narrow open channel that houses the central flex joint.
    sidePlate('Head_Joint_Channel_Lip_'+tag,[[1.01,-1.13],[1.105,-.98],[1.11,-.75],[1.02,-.65],[.95,-.73],[.96,-1.04]],side*.21-.035,side*.21+.035,'red',group,.008);
    const latch=surfaceAt(noseRings,-1.81,side*.56);latch[1]+=.10;
    box('Head_Service_Latch_'+tag,[.11,.055,.155],latch,'red');
    const latchPin=tube('Head_Service_Latch_Pin_'+tag,.026,.085,[latch[0],latch[1]+.043,latch[2]],'graphite',group,6);latchPin.rotation.set(0,0,Math.PI/2);
    const temple=surfaceAt(noseRings,-.88,side*.68);temple[1]+=.135;
    box('Temple_Retaining_Block_'+tag,[.12,.06,.17],temple,'darkRed');
    const bolt=tube('Temple_Retaining_Bolt_'+tag,.031,.025,[temple[0],temple[1]+.042,temple[2]],'edge',group,6);bolt.rotation.x=0;
  }
  skinPlate('Head_Central_Spine_Armor',[[0,-2.37],[.029,-2.17],[.095,-1.62],[.205,-1.20],[.13,-1.10],[-.13,-1.10],[-.205,-1.20],[-.095,-1.62],[-.029,-2.17]],noseRings,.013,.105,.018,'red');
  beam('Head_Central_Keel',[0,.32,-2.88],[0,.75,-1.69],.055,.065,'red');
  box('Head_Joint_Recess',[.30,.075,.48],[0,.965,-.89],'black');
  hose('Nose_Spine_Cable',[[0,1.095,-1.11],[0,1.16,-.93],[0,1.13,-.71]],.066);
  for(const [j,z0,z1,width,raise] of [[0,-.14,.19,.70,.06],[1,.24,.66,.73,.10],[2,.71,1.12,.65,.065],[3,1.17,1.46,.46,.035]]) {
    skinPlate('Dorsal_Stepped_Armor_'+j,[[-width*.83,z0],[-width,(z0+z1)/2],[-width*.81,z1],[width*.81,z1],[width,(z0+z1)/2],[width*.83,z0]],rearRings,raise,.13,.035,'red');
    if(j<3){
      const z=(z0+z1)/2;
      for(const side of [-1,1]) {
        const x=side*width*.44,p=surfaceAt(rearRings,z,x);p[1]+=raise+.035;
        box('Dorsal_Inspection_Lid_'+j+'_'+side,[.13,.045,.105],p,'darkRed');
        box('Dorsal_Inspection_Lid_Top_'+j+'_'+side,[.095,.025,.074],[p[0],p[1]+.032,p[2]],'red');
      }
    }
  }
  box('Neck_Sensor_Socket',[.62,.085,.32],[0,.923,-.40],'black');
  for(const side of [-1,1])box('Neck_Sensor_Brow_'+side,[.11,.13,.38],[side*.335,1.02,-.42],'red');
  box('Neck_Sensor_Rear_Brow',[.76,.12,.09],[0,1.025,-.245],'red');
  hose('Tail_Root_Cable',[[0,.74,1.89],[0,.75,2.24],[0,.715,2.61]],.068);
  const sensor=tube('Central_Dorsal_Sensor',.18,.035,[0,.976,-.44],'black');sensor.rotation.x=0;
  const sensorRim=tube('Central_Sensor_Rim',.215,.025,[0,.956,-.44],'graphite');sensorRim.rotation.x=0;
  const arch=[[-2.1,.69,1.03],[-1.34,1.09,1.03],[-.55,1.29,1.03],[.55,1.29,1.03],[1.34,1.09,1.03],[2.1,.69,1.03]];
  for(let i=0;i<arch.length-1;i++)beam('Shoulder_Arch_'+i,arch[i],arch[i+1],.22,.31,'red');
  const tailRings=[[1.65,.66,.46,.20],[2.22,.69,.46,.21],[2.85,.62,.42,.23],[3.45,.52,.37,.25],[4.05,.47,.33,.25],[4.9,.35,.25,.28],[6.35,.21,.18,.31],[7.15,.07,.105,.34]];
  loft('Tail_Boom',tailRings,'red',group,10);
  function tailSection(z,expand=0) {
    const i=Math.max(0,tailRings.findIndex((r,j)=>j<tailRings.length-1&&r[0]<=z&&tailRings[j+1][0]>=z)),a=tailRings[i],b=tailRings[i+1],t=(z-a[0])/(b[0]-a[0]);
    return [z,THREE.MathUtils.lerp(a[1],b[1],t)+expand,THREE.MathUtils.lerp(a[2],b[2],t)+expand,THREE.MathUtils.lerp(a[3],b[3],t)];
  }
  loft('Tail_Blue_Collar',[tailSection(3.43,.014),tailSection(4.07,.014)],'blue',group,10);
  for(const z of [2.3,2.93,4.25,4.92,5.7,6.5])loft('Tail_Panel_Seam_'+z,[tailSection(z,.009),tailSection(z+.024,.009)],'darkRed',group,10);
  loft('Tail_Ventral_Keel',[[4.2,.21,.10,-.12],[5.3,.17,.08,-.01],[6.88,.10,.07,.12]],'graphite');
  sidePlate('Tail_Upper_Antenna',[[.43,5.99],[1.11,6.03],[1.13,6.14],[.44,6.17]],-.055,.055,'red',group,.009);
  box('Antenna_Blue_Tip',[.115,.15,.118],[0,1.075,6.088],'blue');
  for(const side of [-1,1]) {
    const tag=side<0?'Left':'Right';
    const stabilizer=plate('Tail_Stabilizer_'+tag,[[side*.14,5.55],[side*.91,6.13],[side*1.13,6.62],[side*.85,6.61],[side*.15,5.96]],-.035,.04,'red');stabilizer.rotation.z=-side*.60;stabilizer.position.y=.18;
    const tip=plate('Tail_Stabilizer_Tip_'+tag,[[side*.88,6.17],[side*.99,6.32],[side*1.13,6.62],[side*.85,6.61],[side*.76,6.43]],-.039,.044,'blue');tip.rotation.z=-side*.60;tip.position.y=.18;
    beam('Tail_Link_'+tag,[side*.13,-.03,5.65],[side*.17,.07,6.88],.055,.07,'graphite');
    beam('Tail_Link_Strut_'+tag,[side*.17,.07,6.88],[side*.095,.33,6.69],.055,.055,'edge');
    for(let i=0;i<5;i++) {
      const vent=tube('Tail_Root_Side_Vent_'+tag+i,.048,.055,[side*(.657-i*.011),.28,2.21+i*.115],'edge',group,6);vent.rotation.set(0,0,Math.PI/2);
    }
    // Low swept shoulder wings carry raised launchers and separate outer weapon arms.
    plate('Shoulder_Wing_'+tag,[[side*.68,-1.15],[side*1.95,-.85],[side*3.18,.12],[side*2.7,1.62],[side*.83,1.38]],-.04,.23,'red');
    plate('Shoulder_Armor_'+tag,[[side*1.1,-.66],[side*1.82,-.57],[side*2.75,.24],[side*2.25,.91],[side*1.14,.83]],.23,.37,'scarlet');
    plate('Hull_Cheek_Armor_'+tag,[[side*.75,-2.01],[side*1.22,-1.84],[side*1.74,-.8],[side*1.48,.17],[side*.86,-.41]],.19,.38,'red');
    plate('Hull_Cheek_Overlay_'+tag,[[side*.85,-1.70],[side*1.17,-1.55],[side*1.52,-.74],[side*1.27,-.10],[side*.97,-.66]],.38,.46,'scarlet');
    box('Intake_'+tag,[.24,.25,1.1],[side*1.04,.49,-.10],'black');
    for(let n=0;n<5;n++)box('Intake_Louver_'+tag+n,[.29,.065,.075],[side*1.05,.50,-.57+n*.22],'edge');
    hose('Shoulder_Cable_'+tag,[[side*.93,.69,-1.78],[side*1.22,.50,-1.5],[side*1.46,.41,-1.12],[side*1.52,.44,-.55],[side*1.43,.65,-.17]],.082);
    beam('Shoulder_Underside_Strut_'+tag,[side*1.0,-.27,.75],[side*2.93,-.34,-.7],.13,.16,'graphite');
    box('Pod_Pylon_'+tag,[.42,.43,.51],[side*2.08,.56,.26],'graphite');
    box('Pod_Pylon_Armor_'+tag,[.65,.23,.74],[side*2.08,.48,.26],'red');
    sidePlate('Pod_Support_Bracket_'+tag,[[.39,-.35],[.58,-.52],[.69,-.22],[.68,.66],[.43,.77]],side*2.08-.13,side*2.08+.13,'graphite',group,.012);
    // Exposed articulated-looking arms remain fixed; only requested hatches move.
    tube('Arm_Shoulder_Joint_'+tag,.31,.56,[side*2.55,-.03,.12],'edge');
    loft('Outer_Weapon_Hull_'+tag,[[-2.91,.32,.30,-.29,side*3.55],[-2.37,.49,.40,-.22,side*3.49],[-1.39,.54,.43,-.12,side*3.32],[-.44,.43,.34,-.06,side*3.11],[.21,.30,.27,-.11,side*2.93]],'red',group,10);
    plate('Arm_Upper_Armor_'+tag,[[side*3.12,-2.4],[side*3.51,-2.64],[side*3.98,-1.46],[side*3.69,-.4],[side*3.10,-.84]],.10,.26,'red');
    sidePlate('Arm_Outer_Vertical_Armor_'+tag,[[-.76,-2.19],[.22,-2.28],[.65,-1.49],[.45,-.59],[.07,.02],[-.46,-.59]],side*3.75-.07,side*3.75+.07,'red');
    sidePlate('Arm_Dorsal_Fin_'+tag,[[.24,-1.93],[.66,-1.54],[.76,-1.06],[.29,-.6]],side*3.36-.09,side*3.36+.09,'scarlet');
    beam('Arm_Lower_Frame_'+tag,[side*2.55,-.49,.24],[side*3.59,-.65,-2.15],.19,.21,'graphite');
    box('Arm_Rear_Engine_'+tag,[.62,.51,.7],[side*2.97,-.23,.56],'graphite');
    box('Arm_Engine_Nozzle_'+tag,[.47,.31,.06],[side*2.97,-.23,.94],'black');
    for(let i=0;i<3;i++)box('Engine_Exhaust_Slat_'+tag+i,[.49,.045,.08],[side*2.97,-.34+i*.10,.99],'edge');
    // Large hollow octagonal nose guard and three stacked pairs of metallic jaws.
    frame('Claw_Mount_'+tag,.52,.44,.38,.30,.53,[side*3.55,-.29,-3.06],'graphite');
    frame('Claw_Mount_Rim_'+tag,.54,.46,.39,.31,.08,[side*3.55,-.29,-3.35],'edge');
    tube('Side_Gun_Dark_Backplate_'+tag,.36,.075,[side*3.55,-.29,-2.967],'black');
    for(let row=0;row<3;row++)tube('Side_Gun_Bore_'+tag+row,.057,.10,[side*3.55,-.29+(row-1)*.19,-3.04],'edge');
    for(const y of [-.22,0,.22])for(const x of [-.27,.27]) {
      beam('Claw_Rail_'+tag+x+y,[side*3.55+x,-.29+y,-2.83],[side*3.55+x*1.22,-.29+y,-3.73],.115,.135,'silver');
      beam('Claw_Tip_'+tag+x+y,[side*3.55+x*1.22,-.29+y,-3.73],[side*3.55+x*.64,-.29+y,-3.94],.105,.115,'silver');
    }
    box('Arm_Inner_Mechanism_'+tag,[.09,.28,.95],[side*2.94,-.22,-1.06],'edge');
    for(let i=0;i<4;i++)tube('Arm_Inner_Vent_'+tag+i,.055,.11,[side*2.88,-.23,-1.40+i*.2],'black');
    seam('Arm_Outer_Panel_Line_'+tag,[[side*3.85,-.39,-1.96],[side*3.85,-.22,-1.35],[side*3.85,.13,-.90]],'darkRed',.022);
    for(const z of [-1.87,-1.16])seam('Arm_Transverse_Line_'+tag+z,[[side*3.85,-.49,z],[side*3.85,-.13,z+.10],[side*3.85,.26,z+.06]],'darkRed',.018);
  }

  const podHinges={left:[],right:[]};
  for(const side of [-1,1]) {
    const tag=side<0?'Left':'Right',key=tag.toLowerCase(),pod=new THREE.Group();pod.name='Missile_Pod_'+tag;pod.position.set(side*2.08,1.06,.1);group.add(pod);
    box('Pod_Base_'+tag,[1.72,.15,2.69],[0,-.45,.015],'graphite',pod);
    box('Pod_Rear_'+tag,[1.72,.79,.17],[0,-.03,1.39],'graphite',pod);
    for(const s of [-1,1])sidePlate('Pod_Side_'+tag+s,[[-.40,-1.13],[-.12,-1.26],[.39,-1.02],[.395,.84],[.30,1.33],[-.40,1.33]],s*.81-.055,s*.81+.055,'graphite',pod);
    box('Pod_Cavity_'+tag,[1.49,.78,.08],[0,0,-.42],'black',pod);
    // Six recessed tubes, each with a small pale missile nose inside.
    for(let row=0;row<3;row++)for(let col=0;col<2;col++) {
      const x=(col-.5)*.68,y=(row-1)*.255;
      tube('Launch_Tube_'+tag+row+col,.151,1.31,[x,y,.15],'edge',pod);
      tube('Tube_Interior_'+tag+row+col,.124,.07,[x,y,-.545],'black',pod);
      const nose=mesh('Missile_Nose_'+tag+row+col,new THREE.ConeGeometry(.083,.25,6),'silver',pod);nose.rotation.x=-Math.PI/2;nose.position.set(x,y,-.55);
    }
    // Side hinges leave the front launch aperture and chamber roof completely clear.
    for(const s of [-1,1]) {
      const hinge=new THREE.Group();hinge.name='Pod_'+tag+'_Door_'+(s<0?'Left':'Right');hinge.position.set(s*.82,.47,-.98);pod.add(hinge);
      const center=-s*.405;
      sidePlate('Pod_Armored_Cover_'+tag+s,[[-.85,-.24],[-.80,-.44],[-.53,-.58],[-.19,-.56],[.04,-.38],[.11,-.10],[.11,2.23],[.01,2.36],[-.045,2.36],[-.045,.01],[-.24,-.20],[-.49,-.32],[-.68,-.25],[-.70,-.08]],center-.365,center+.365,'graphite',hinge,.047);
      for(const z of [.15,.91,1.7]) {
        sidePlate('Pod_Cover_Rib_'+tag+s+z,[[.185,z-.045],[.185,z+.045],[.075,z+.045],[.075,z-.045]],center-.40,center+.40,'edge',hinge,.015);
        for(const dx of [-.31,.31])box('Pod_Rib_Fastener_'+tag+s+z+dx,[.032,.016,.035],[center+dx,.208,z],'graphite',hinge);
      }
      box('Pod_Front_Armor_Band_'+tag+s,[.76,.055,.045],[center,-.53,-.605],'edge',hinge);
      sidePlate('Pod_Rear_Side_Clamp_'+tag+s,[[-.14,1.82],[-.14,2.28],[-.35,2.28],[-.35,1.98]],center-.41,center+.41,'edge',hinge,.012);
      podHinges[key].push({hinge,side:s});
      tube('Pod_Hinge_'+tag+s,.055,2.55,[s*.85,.45,.08],'graphite',pod);
    }
  }

  // Underslung laser chamber: hollow front frame, lens behind the movable doors.
  const laser=new THREE.Group();laser.name='Laser_Emitter';laser.position.set(0,-.67,-2.35);group.add(laser);
  loft('Laser_Rear_Casing',[[-.44,.49,.36],[.26,.44,.35,.025],[.77,.34,.25,.065]],'graphite',laser);
  box('Laser_Front_Cavity',[.84,.62,.055],[0,0,-.515],'black',laser);
  for(const side of [-1,1]) {
    sidePlate('Laser_Side_Shroud_'+side,[[-.42,-.86],[-.29,-1.08],[.22,-1.11],[.39,-.70],[.31,.16],[-.23,.37]],side*.48-.045,side*.48+.045,'edge',laser,.018);
    box('Laser_Side_Clip_'+side,[.07,.31,.16],[side*.53,-.01,-.64],'silver',laser);
  }
  for(const y of [-.39,.39])box('Laser_Horizontal_Frame_'+y,[.98,.08,.55],[0,y,-.68],'edge',laser);
  tube('Laser_Lens_Rim',.245,.075,[0,0,-.58],'edge',laser,12);
  tube('Laser_Lens',.183,.08,[0,0,-.626],'lens',laser,12);
  tube('Laser_Lens_Core',.068,.088,[0,0,-.63],'lens',laser,8);
  box('Laser_Lower_Keel',[.74,.06,1.20],[0,-.39,-.24],'graphite',laser);
  const laserDoors=[];
  for(const s of [-1,1]) {
    const hinge=new THREE.Group();hinge.name=s>0?'Laser_Door_Upper':'Laser_Door_Lower';hinge.position.set(0,s*.38,-.93);laser.add(hinge);
    sidePlate(hinge.name+'_Panel',[[0,.07],[0,-.10],[-s*.10,-.19],[-s*.36,-.19],[-s*.375,-.02],[-s*.07,.07]],-.43,.43,'edge',hinge,.02);
    box(hinge.name+'_Ridge',[.61,.04,.045],[0,-s*.16,-.21],'graphite',hinge);
    laserDoors.push({hinge,side:s});
    const pin=tube(hinge.name+'_Pin',.046,.97,[0,s*.39,-.93],'edge',laser);pin.rotation.set(0,0,Math.PI/2);
  }
  loft('Laser_Nose_Belly',[[-2.51,.38,.17,-.41],[-1.86,.52,.22,-.32],[-1.54,.39,.19,-.22]],'darkRed');

  function setPod(key,amount){for(const {hinge,side} of podHinges[key])hinge.rotation.z=-side*amount*THREE.MathUtils.degToRad(112);}
  function setLaser(amount){for(const {hinge,side} of laserDoors)hinge.rotation.x=side*amount*THREE.MathUtils.degToRad(108);}
  function clip(name,items,axis,degrees,sign) {
    return new THREE.AnimationClip(name,1,items.map(({hinge,side})=>new THREE.QuaternionKeyframeTrack(hinge.name+'.quaternion',[0,.5,1],[0,0,0,1,...new THREE.Quaternion().setFromAxisAngle(axis,side*sign*THREE.MathUtils.degToRad(degrees/2)).toArray(),...new THREE.Quaternion().setFromAxisAngle(axis,side*sign*THREE.MathUtils.degToRad(degrees)).toArray()])));
  }
  const animations=[clip('Missile_Pod_Left_Open',podHinges.left,new THREE.Vector3(0,0,1),112,-1),clip('Missile_Pod_Right_Open',podHinges.right,new THREE.Vector3(0,0,1),112,-1),clip('Laser_Front_Open',laserDoors,new THREE.Vector3(1,0,0),108,1)];
  let triangles=0;group.traverse(o=>{if(o.isMesh)triangles+=(o.geometry.index?.count??o.geometry.attributes.position.count)/3;});
  group.userData={description:'Reference-inspired crimson flying weapon with thick stepped head armor and recessed mechanical channels',revision:11,forward:'-Z',up:'+Y',triangles};
  return {group,materials:Object.values(mats),podHinges,laserDoors,laser,setPod,setLaser,animations,triangles};
}
