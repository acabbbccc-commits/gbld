import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

// Reference blockout. Y up; -Z forward. All articulated pivots are named.
export function createWalker() {
  const group = new THREE.Group(); group.name = 'WalkingWeapon';
  const mat = (name,color,metalness=.55,roughness=.57) => {
    const m=new THREE.MeshStandardMaterial({color,metalness,roughness,flatShading:true});m.name=name;return m;
  };
  const M={armor:mat('Graphite_Armor',0x39414a),edge:mat('Edge_Armor',0x5b636c),panel:mat('Inset_Armor',0x464e57),dark:mat('Dark_Frame',0x171c22),steel:mat('Joint_Steel',0x777f87,.7,.45),yellow:mat('Safety_Yellow',0xbfa736,.3,.6),black:mat('Bore_Black',0x080b10,.1,.9),olive:mat('Central_Olive',0x555b48,.35,.7),red:mat('Sensor_Red',0xae2529,.2,.45),heat:mat('Radiator_Copper',0x62382b,.45,.7)};
  M.red.emissive.setHex(0x661014);M.red.emissiveIntensity=.4;
  const materials=Object.values(M);
  function node(parent,name,x=0,y=0,z=0){const n=new THREE.Group();n.name=name;n.position.set(x,y,z);parent.add(n);return n;}
  let meshCount=0;
  function mesh(p,g,m,x=0,y=0,z=0,name='Part'){const o=new THREE.Mesh(g,m);o.name=name+'_'+meshCount++;o.position.set(x,y,z);o.castShadow=true;o.receiveShadow=true;p.add(o);return o;}
  function box(p,w,h,d,x,y,z,m=M.armor,name='Armor'){return mesh(p,new THREE.BoxGeometry(w,h,d),m,x,y,z,name);}
  function cyl(p,r,h,x,y,z,m=M.dark,axis='y',r2=r,sides=8){const o=mesh(p,new THREE.CylinderGeometry(r2,r,h,sides),m,x,y,z,'Cylinder');if(axis==='x')o.rotation.z=Math.PI/2;if(axis==='z')o.rotation.x=Math.PI/2;return o;}
  function rod(p,a,b,r,m=M.steel,sides=6){const A=new THREE.Vector3(...a),B=new THREE.Vector3(...b),o=mesh(p,new THREE.CylinderGeometry(r,r,A.distanceTo(B),sides),m);o.position.copy(A.clone().add(B).multiplyScalar(.5));o.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),B.sub(A).normalize());return o;}
  function plate(p,points,y,h,m=M.armor,name='Plate'){
    const s=new THREE.Shape();points.forEach(([x,z],i)=>i?s.lineTo(x,-z):s.moveTo(x,-z));s.closePath();
    const g=new THREE.ExtrudeGeometry(s,{depth:h,bevelEnabled:false,steps:1});g.rotateX(-Math.PI/2);return mesh(p,g,m,0,y,0,name);
  }
  function bevel(p,w,h,d,x,y,z,m=M.armor,c=.055,name='Chamfered_Armor'){
    const shape=new THREE.Shape(),a=w/2,b=d/2,cut=Math.min(c,a*.35,b*.35);
    [[-a+cut,-b],[a-cut,-b],[a,-b+cut],[a,b-cut],[a-cut,b],[-a+cut,b],[-a,b-cut],[-a,-b+cut]].forEach(([u,v],i)=>i?shape.lineTo(u,v):shape.moveTo(u,v));shape.closePath();
    const edge=Math.min(c*.48,h*.24),g=new THREE.ExtrudeGeometry(shape,{depth:h-2*edge,bevelEnabled:true,bevelSegments:1,bevelSize:edge,bevelThickness:edge,steps:1});
    g.rotateX(-Math.PI/2);g.translate(0,-h/2+edge,0);return mesh(p,g,m,x,y,z,name);
  }
  function face(p,points,z,depth,m=M.armor,name='Face_Armor'){
    const s=new THREE.Shape();points.forEach(([x,y],i)=>i?s.lineTo(x,y):s.moveTo(x,y));s.closePath();
    return mesh(p,new THREE.ExtrudeGeometry(s,{depth,bevelEnabled:false,steps:1}),m,0,0,z,name);
  }
  function seam(p,a,b,y,width=.018,m=M.dark){const dx=b[0]-a[0],dz=b[1]-a[1];const o=box(p,width,.012,Math.hypot(dx,dz),(a[0]+b[0])/2,y,(a[1]+b[1])/2,m,'Panel_Seam');o.rotation.y=Math.atan2(dx,dz);return o;}
  function torus(p,r,t,x,y,z,m=M.dark,axis='y',segments=12){const o=mesh(p,new THREE.TorusGeometry(r,t,4,segments),m,x,y,z,'Collar');if(axis==='y')o.rotation.x=Math.PI/2;if(axis==='x')o.rotation.y=Math.PI/2;return o;}
  function hose(p,points,r=.045){const curve=new THREE.CatmullRomCurve3(points.map(v=>new THREE.Vector3(...v)));return mesh(p,new THREE.TubeGeometry(curve,8,r,5,false),M.dark,0,0,0,'Hydraulic_Hose');}
  function bolts(p,r,y,count=8,cx=0,cz=0){for(let i=0;i<count;i++){const a=i*Math.PI*2/count;cyl(p,.036,.035,cx+Math.cos(a)*r,y,cz+Math.sin(a)*r,M.steel,'y',.036,6);}}
  function axisBolt(p,x,y,z,r=.045){cyl(p,r,.027,x,y,z,M.dark,'z',r,6);}
  function edgeChip(p,x,y,z,length=.12){seam(p,[x,z],[x+length,z+.018],y,.013,M.steel);}
  function stripe(p,a,b,y,width=.035){const dx=b[0]-a[0],dz=b[1]-a[1];const o=box(p,width,.016,Math.hypot(dx,dz), (a[0]+b[0])/2,y,(a[1]+b[1])/2,M.yellow,'Yellow_Trim');o.rotation.y=Math.atan2(dx,dz);}
  function bearing(p,r,y){cyl(p,r,.14,0,y,0,M.dark,'y',r,12);cyl(p,r*.89,.055,0,y+.1,0,M.steel,'y',r*.89,12);cyl(p,r*.8,.15,0,y+.19,0,M.dark,'y',r*.8,12);bolts(p,r*.87,y+.145,8);}
  function sensor(p,x,y,z){cyl(p,.095,.05,x,y,z,M.steel,'z');cyl(p,.063,.065,x,y,z-.025,M.red,'z');}
  const base=node(group,'Leg_Base_Swivel',0,2.08,0);
  bearing(base,1.02,0);cyl(base,.8,.25,0,-.17,0,M.dark);
  torus(base,.94,.052,0,-.19,0);torus(base,.94,.047,0,.29,0);
  for(let i=0;i<12;i++){const a=i*Math.PI/6;box(base,.15,.12,.14,Math.sin(a)*.91,.25,Math.cos(a)*.91,M.armor,'Ring_Block');}
  const torso=node(group,'Upper_Chassis',0,2.48,0);
  cyl(torso,.61,.32,0,0,0,M.dark);cyl(torso,.51,.16,0,.23,0,M.steel);
  box(torso,1.18,1.21,1.08,0,.8,.13,M.dark,'Spine');
  box(torso,.73,.98,.32,0,.8,.79,M.armor,'Spine_Back');
  bevel(torso,.86,.48,.15,0,.57,-.49,M.armor,.06,'Chest_Block');
  for(let k=0;k<5;k++)box(torso,.67,.033,.07,0,.47+k*.092,-.58,M.steel,'Chest_Grille');
  bevel(torso,.79,.73,.13,0,.94,.98,M.panel,.06,'Rear_Spine_Casing');
  for(let k=0;k<5;k++)box(torso,.55,.028,.06,0,.78+k*.08,1.055,M.dark,'Rear_Cooling_Slot');
  for(const s of [-1,1]){
    bevel(torso,.19,1.03,.47,s*.47,.85,.49,M.armor,.035,'Spine_Side_Rib');
    torus(torso,.35,.045,s*.74,.5,0,M.dark,'x');
    cyl(torso,.16,.06,s*.76,.5,0,M.dark,'x');
    for(let i=0;i<4;i++){const a=i*Math.PI/2;cyl(torso,.037,.04,s*.77,.5+Math.cos(a)*.24,Math.sin(a)*.24,M.dark,'x',.037,6);}
    rod(torso,[s*.78,.17,-.49],[s*.85,1.19,-.71],.06,M.dark);
    rod(torso,[s*.85,.57,-.57],[s*.85,1.38,-.75],.034,M.steel);
    hose(torso,[[s*.29,.17,.4],[s*.73,.3,.61],[s*.87,.67,.45],[s*.49,1.02,.37]],.042);
  }
  for(const s of [-1,1]){
    rod(torso,[s*.45,.3,-.33],[s*.85,1.6,-.64],.12,M.steel);
    rod(torso,[s*.52,.42,.42],[s*3.62,1.61,.6],.1,M.dark);
    cyl(torso,.43,.16,s*.64,.5,0,M.armor,'x');cyl(torso,.3,.18,s*.67,.5,0,M.steel,'x');
  }
  const deck=node(torso,'Wing_Deck',0,1.78,0);
  // Broad separated shoulder decks, narrow spine and forward olive head.
  plate(deck,[[-.48,-2.35],[.48,-2.35],[.57,-.7],[.45,1.3],[-.45,1.3],[-.57,-.7]],-.1,.33,M.armor,'Central_Keel');
  bevel(deck,.72,.16,2.55,0,.32,-.04,M.edge,.08,'Dorsal_Rail');
  box(deck,.43,.045,1.6,0,.39,.08,M.dark,'Dorsal_Inset');
  for(const x of [-.155,.155])box(deck,.043,.06,1.35,x,.445,.08,M.panel,'Dorsal_Rail_Inner');
  for(let k=0;k<3;k++)bevel(deck,.56,.075,.18,0,.435,-.84+k*.68,M.armor,.035,'Dorsal_Cross_Brace');
  const head=node(deck,'Central_Head',0,-.32,-2.01);head.rotation.x=-.12;
  bevel(head,1.02,.83,.74,0,0,0,M.armor,.1,'Head_Bevel');
  face(head,[[-.35,.32],[.35,.32],[.43,.22],[.4,-.26],[.25,-.35],[-.25,-.35],[-.4,-.26],[-.43,.22]],-.393,.028,M.olive,'Head_Face');
  box(head,.72,.032,.032,0,.37,-.387,M.yellow,'Head_Trim');
  for(const s of [-1,1]){
    box(head,.029,.59,.025,s*.45,-.01,-.381,M.yellow,'Head_Edge');
    axisBolt(head,s*.365,.264,-.409,.027);axisBolt(head,s*.335,-.258,-.409,.027);
    for(let k=0;k<3;k++){const o=box(head,.043,.245,.014,s*.085,.16-k*.15,-.426,M.edge,'Head_Chevron');o.rotation.z=s*.8;}
  }
  bevel(deck,.63,.19,.46,0,.33,-1.67,M.panel,.055,'Head_Upper_Cowl');
  for(const s of [-1,1]){
    sensor(deck,s*.64,-.37,-2.22);
    plate(deck,[[s*.56,-1.88],[s*1.28,-1.72],[s*1.32,-.89],[s*.65,-.98]],-.2,.35,M.edge,'Inner_Cheek');
    const pts=[[1.1,-1.95],[2.0,-2.18],[4.42,-1.87],[5.13,-.84],[5.05,.8],[4.67,1.48],[1.56,1.5],[1.04,.61]].map(([x,z])=>[s*x,z]);
    plate(deck,pts,-.13,.3,M.armor,'Broad_Wing');
    plate(deck,[[1.54,-1.74],[2.3,-1.95],[4.26,-1.72],[4.56,-1.18],[3.58,-.81],[1.7,-.96]].map(([x,z])=>[s*x,z]),.18,.1,M.panel,'Forward_Wing_Armor');
    plate(deck,[[3.62,-.77],[4.56,-1.13],[4.54,.45],[4.15,.75],[3.56,.67]].map(([x,z])=>[s*x,z]),.18,.13,M.edge,'Outer_Wing_Armor');
    plate(deck,[[1.73,-.91],[3.54,-.77],[3.51,.68],[1.73,.52]].map(([x,z])=>[s*x,z]),.18,.105,M.edge,'Inner_Wing_Armor');
    plate(deck,[[4.58,-1.12],[4.88,-.82],[4.82,.65],[4.57,.75]].map(([x,z])=>[s*x,z]),.18,.06,M.panel,'Outer_Edge_Strip');
    plate(deck,[[1.12,-1.48],[1.53,-1.54],[1.8,1.25],[1.37,1.3]].map(([x,z])=>[s*x,z]),.32,.13,M.armor,'Inner_Ridge');
    const inset=[[2.02,-1.39],[2.13,-1.58],[2.43,-1.58],[2.55,-1.41],[2.48,.09],[2.32,.37],[2.12,.34],[2.02,.11]].map(([x,z])=>[s*x,z]);
    plate(deck,inset,.293,.025,M.dark,'Long_Recess');
    const inner=inset.map(([x,z])=>[s*2.29+(x-s*2.29)*.8,-.61+(z+.61)*.92]);
    plate(deck,inner,.32,.024,M.armor,'Long_Inset');
    for(let k=0;k<inset.length;k++)stripe(deck,inset[k],inset[(k+1)%inset.length],.349,.022);
    // Angular panel boundaries and recessed triangular markings from the top photo.
    for(const poly of [[[2.91,-.66],[3.35,-.6],[3.32,-.17],[2.98,-.2]],[[3.72,-.78],[4.17,-.92],[4.28,-.48],[3.82,-.39]],[[3.83,-.12],[4.28,-.25],[4.22,.3],[3.8,.28]]]){
      const outline=poly.map(([x,z])=>[s*x,z]);for(let k=0;k<outline.length;k++)seam(deck,outline[k],outline[(k+1)%outline.length],.319,.017);
    }
    for(const [x,z] of [[2.92,.24],[4.04,.55]]){
      const triangle=[[x-.16,z-.11],[x+.14,z-.1],[x,z+.12]].map(([u,v])=>[s*u,v]);
      for(let k=0;k<3;k++)stripe(deck,triangle[k],triangle[(k+1)%3],.321,.024);
    }
    bevel(deck,1.36,.115,1.0,s*3.15,.285,.59,M.armor,.09,'Turret_Plinth');
    for(let k=0;k<5;k++){
      bevel(deck,.17,.078,.2,s*(1.71+k*.31),.28,1.19,M.panel,.018,'Rear_Deck_Tile');
      bevel(deck,.15,.084,.16,s*(4.34+k*.09),.25,-.69+k*.26,M.armor,.015,'Outer_Fastener_Tab');
    }
    bevel(deck,.22,.14,.41,s*1.35,.47,-1.22,M.panel,.035,'Shoulder_Lock');
    for(const z of [-1.24,-.25,.53])cyl(deck,.071,.045,s*1.48,.48,z,M.dark);
    for(const [x,z] of [[2.79,-1.43],[3.34,-1.51],[4.31,-1.29],[4.23,.52],[1.83,-.74]]){
      cyl(deck,.045,.035,s*x,.327,z,M.dark,'y',.045,6);edgeChip(deck,s*(x+.06),.33,z+.035,s*.09);
    }
    stripe(deck,[s*4.45,-1.59],[s*4.9,-.86],.199);
    stripe(deck,[s*1.76,-1.9],[s*2.06,-2.02],.199);
    stripe(deck,[s*4.88,.82],[s*4.58,1.26],.199);
    // Large rear heat exchanger and underside skeleton remain visible from behind.
    box(deck,2.35,.58,.44,s*3.12,-.22,1.23,M.dark,'Rear_Radiator');
    for(let k=0;k<12;k++)box(deck,.055,.45,.1,s*(2.1+k*.186),-.2,1.49,M.heat,'Radiator_Fin');
    box(deck,2.57,.1,.55,s*3.12,.09,1.25,M.edge,'Radiator_Lip');
    box(deck,2.57,.1,.55,s*3.12,-.53,1.25,M.armor,'Radiator_Base');
    box(deck,.45,.55,1.67,s*1.25,-.27,.2,M.dark,'Inner_Frame');
    bevel(deck,.4,.29,.65,s*4.62,-.22,.25,M.panel,.045,'Outer_Underside_Casing');
    for(let k=0;k<4;k++)box(deck,.03,.18,.45,s*(4.48+k*.09),-.29,.31,M.dark,'Underside_Vent');
    rod(deck,[s*1.62,-.28,1.1],[s*4.64,-.31,1.1],.06,M.dark);
    for(let k=0;k<4;k++)box(deck,.12,.15,.07,s*(2.03+k*.63),-.2,1.53,M.armor,'Rear_Heat_Clasp');
    for(let k=0;k<4;k++)box(deck,.15,.05,.25,s*1.34,.48,-.82+k*.52,M.dark,'Deck_Fastener');
    for(let k=0;k<4;k++)cyl(deck,.055,.05,s*(2.65+k*.45),.32,-1.45,M.dark);
  }
  const weapons=[];
  function mount(parent,name,x,y,z,type){const yaw=node(parent,name+'_Yaw',x,y,z),pitch=node(yaw,name+'_Pitch');const w={name,yaw,pitch,type,spin:null};weapons.push(w);return w;}
  function tubes(p,width,height,cols,rows,z,r){
    // A perforated face and recessed tube interiors, rather than painted disks.
    const shape=new THREE.Shape(),w=width/2+.055,h=height/2+.036,c=.025;
    [[-w+c,-h],[w-c,-h],[w,-h+c],[w,h-c],[w-c,h],[-w+c,h],[-w,h-c],[-w,-h+c]].forEach(([x,y],i)=>i?shape.lineTo(x,y):shape.moveTo(x,y));shape.closePath();
    for(let row=0;row<rows;row++)for(let col=0;col<cols;col++){
      const x=(col-(cols-1)/2)*(width/cols),y=(row-(rows-1)/2)*(height/rows);
      const hole=new THREE.Path();hole.absarc(x,y,r,0,Math.PI*2,true);shape.holes.push(hole);
      const tube=mesh(p,new THREE.CylinderGeometry(r*.98,r*.98,.14,8,1,true),M.dark,x,y,z+.105,'Launch_Tube');tube.rotation.x=Math.PI/2;
      cyl(p,r*.98,.012,x,y,z+.18,M.black,'z');
    }
    mesh(p,new THREE.ExtrudeGeometry(shape,{depth:.055,curveSegments:4,steps:1,bevelEnabled:false}),M.edge,0,0,z,'Perforated_Launch_Face');
  }
  function rack(p,width,height,depth,cols,rows){
    box(p,width,height,depth*.5,0,0,depth*.25,M.dark,'Missile_Recess');
    bevel(p,width+.18,.12,depth+.07,0,height/2+.055,0,M.panel,.05,'Pod_Overhang');
    const nose=bevel(p,width-.06,.1,.21,0,height/2+.075,-depth*.44,M.edge,.035,'Pod_Rolled_Lip');nose.rotation.x=-.22;
    bevel(p,width+.12,.09,depth+.07,0,-height/2-.04,0,M.armor,.035,'Pod_Floor');
    for(const s of [-1,1]){
      bevel(p,.2,height+.12,depth+.14,s*(width/2+.08),0,0,M.armor,.05,'Pod_End_Cap');
      const cap=bevel(p,.24,.12,.24,s*(width/2+.11),height/2+.067,-depth*.42,M.edge,.04,'Pod_Flared_Corner');cap.rotation.z=s*.14;
      box(p,.038,.125,.023,s*(width/2-.046),-.04,-depth/2-.065,M.yellow,'Pod_Marking');
      axisBolt(p,s*(width/2+.07),-height*.28,-depth*.5-.074,.025);
      for(let k=0;k<3;k++){const marking=box(p,.024,.1,.016,s*(width/2+.048+(k-1)*.039),height*.31,-depth*.5-.09,M.dark,'Pod_Diagonal_Marking');marking.rotation.z=-.3;}
    }
    for(let k=0;k<cols;k++)box(p,.09,.052,.07,(k-(cols-1)/2)*(width*.85/cols),-height/2+.015,-depth*.5-.035,M.dark,'Pod_Lower_Clasp');
    tubes(p,width*.85,height*.82,cols,rows,-depth/2-.04,Math.min(width/(cols*2.9),height/(rows*2.65)));
    box(p,width*.78,.02,.045,0,-height/2-.09,-depth/2-.025,M.steel,'Pod_Edge_Wear');
  }
  function gatling(w,length,scale=1){
    const p=w.pitch;bevel(p,.54*scale,.56*scale,.55*scale,0,0,.1,M.armor,.06*scale,'Gun_Breech');
    cyl(p,.24*scale,.53*scale,0,0,-.22,M.dark,'z');
    bevel(p,.38*scale,.095*scale,.45*scale,0,.31*scale,.02,M.panel,.04*scale,'Gun_Top_Casing');
    for(const s of [-1,1]){
      bevel(p,.04*scale,.37*scale,.35*scale,s*.29*scale,0,.07,M.panel,.015*scale,'Gun_Side_Plate');
      for(let k=0;k<3;k++)box(p,.044*scale,.029*scale,.2*scale,s*.317*scale,-.09*scale+k*.083*scale,.06,M.dark,'Gun_Cooling_Slot');
      axisBolt(p,s*.22*scale,.2*scale,-.205,.027*scale);
    }
    const spin=node(p,w.name+'_Barrels',0,0,-.28);w.spin=spin;
    for(let i=0;i<6;i++){const a=i*Math.PI/3,x=Math.cos(a)*.135*scale,y=Math.sin(a)*.135*scale;
      cyl(spin,.043*scale,length,x,y,-length/2,M.armor,'z',.043*scale,6);
      const muzzle=mesh(spin,new THREE.CylinderGeometry(.055*scale,.048*scale,.1,6,1,true),M.steel,x,y,-length-.012,'Hollow_Muzzle');muzzle.rotation.x=Math.PI/2;
      cyl(spin,.043*scale,.012,x,y,-length+.025,M.black,'z',.043*scale,6);
    }
    for(const z of [-.18,-length*.58,-length+.09])torus(spin,.186*scale,.028*scale,0,0,z,M.dark,'z',12);
    cyl(spin,.067*scale,length*.93,0,0,-length/2,M.dark,'z');
    for(let k=0;k<4;k++)cyl(p,.244*scale,.033*scale,0,0,-.12-k*.085*scale,M.panel,'z');
  }
  for(const s of [1,-1]){
    const side=s===1?'Left':'Right';
    const top=mount(deck,'TopPod_'+side,s*3.15,.73,.49,'pod');bearing(top.yaw,.53,-.28);
    torus(top.yaw,.475,.035,0,-.36,0,M.armor);cyl(top.yaw,.34,.13,0,-.057,0,M.dark,'y',.34,10);
    for(const q of [-1,1]){cyl(top.pitch,.09,.085,q*.46,.08,0,M.steel,'x');rod(top.pitch,[q*.22,-.16,.12],[q*.41,.28,.12],.045,M.steel);}
    for(const q of [-1,1])rod(top.pitch,[q*.22,-.16,0],[q*.42,.17,0],.065,M.dark);
    rack(node(top.pitch,'TopRackLower',0,.36,-.05),1.44,.37,.7,4,2);
    rack(node(top.pitch,'TopRackUpper',0,.89,.06),1.44,.37,.7,4,2);
    sensor(top.pitch,-.9,.57,-.28);
    bevel(top.pitch,.24,.23,.3,-.85,.51,.02,M.armor,.035,'Pod_Sensor_Housing');
    const front=mount(deck,'FrontPod_'+side,s*3.17,-.37,-1.62,'pod');
    rack(front.pitch,1.56,.52,.63,4,2);
    const cover=bevel(deck,1.88,.19,.88,s*3.17,.028,-1.61,M.panel,.09,'Front_Upper_Lip');cover.rotation.x=-.1;
    for(const q of [-1,1]){
      const cheek=bevel(deck,.24,.64,.76,s*3.17+q*.89,-.3,-1.57,M.armor,.07,'Front_Frame_Slope');cheek.rotation.z=q*.31;
      box(deck,.06,.36,.026,s*3.17+q*.81,-.3,-2.017,M.edge,'Front_Frame_Wear');
    }
    box(deck,1.53,.045,.07,s*3.17,-.76,-1.97,M.edge,'Front_Pod_Lower_Frame');
    for(let k=0;k<3;k++)box(deck,.18,.06,.35,s*(2.47+k*.44),.08,-1.78,M.armor,'Front_Hood_Clasp');
    cyl(deck,.21,.32,s*4.23,-.56,-1.7,M.dark);sensor(deck,s*4.23,-.65,-1.88);
    // Outer arm with hanging elbow, forward barrels, and black supply loop.
    cyl(deck,.27,.45,s*4.95,-.37,.05,M.dark);
    rod(deck,[s*4.95,-.48,.05],[s*5.28,-1.15,-.12],.18,M.armor);
    const bracket=bevel(deck,.31,.44,.42,s*5.06,-.72,.02,M.panel,.04,'Arm_Shoulder_Plate');bracket.rotation.z=s*.35;
    cyl(deck,.26,.1,s*4.95,-.45,-.2,M.armor,'z');torus(deck,.21,.03,s*4.95,-.45,-.27,M.dark,'z');
    const arm=mount(deck,'ArmGun_'+side,s*5.28,-1.21,-.22,'gatling');
    cyl(arm.yaw,.3,.49,0,.1,0,M.armor,'x');torus(arm.yaw,.24,.034,s*.27,.1,0,M.dark,'x');
    bevel(arm.pitch,.44,.5,.7,0,0,.21,M.armor,.065,'Ammo_Box');gatling(arm,1.54,.87);
    bevel(arm.pitch,.065,.36,.49,s*.27,-.01,.32,M.panel,.022,'Ammo_Box_Cover');
    box(arm.pitch,.085,.032,.21,s*.29,.09,.23,M.dark,'Ammo_Latch');
    box(arm.pitch,.04,.17,.026,s*.25,-.11,-.17,M.yellow,'Ammo_Warning');
    const curve=new THREE.CatmullRomCurve3([new THREE.Vector3(s*.25,.1,.42),new THREE.Vector3(s*.64,-.03,.63),new THREE.Vector3(s*.67,-.53,.4),new THREE.Vector3(s*.23,-.45,.05)]);
    mesh(arm.pitch,new THREE.TubeGeometry(curve,8,.045,5,false),M.dark,0,0,0,'Ammo_Cable');
  }
  const center=mount(deck,'CentralGun',0,-.92,-2.08,'gatling');gatling(center,.94,.9);
  box(center.yaw,.58,.14,.55,0,.29,.15,M.dark,'Chin_Mount');
  for(const s of [-1,1]){
    const cheek=bevel(deck,.24,.39,.68,s*.51,-.68,-1.93,M.panel,.055,'Chin_Angled_Cheek');cheek.rotation.z=s*.22;
    cyl(center.pitch,.07,.06,s*.32,.11,.06,M.yellow,'x');
    for(let k=0;k<3;k++)box(deck,.15,.025,.16,s*.51,-.66+k*.085,-2.31,M.dark,'Chin_Vent');
  }

  const legs=[];
  for(const [i,sx,sz] of [[0,1,-1],[1,-1,-1],[2,1,1],[3,-1,1]]){
    const label=['FrontLeft','FrontRight','RearLeft','RearRight'][i];
    const root=node(base,'Hip_'+label,sx*.8,-.03,sz*.55);const yaw=Math.atan2(-sz*.54,sx*.84);root.rotation.y=yaw;
    cyl(root,.28,.47,0,0,0,M.dark);cyl(root,.24,.12,0,.27,0,M.steel);
    torus(root,.255,.042,0,.15,0,M.armor);bolts(root,.21,.335,6);
    const upper=node(root,'UpperLeg_'+label);const l1=1.63,l2=2.24;
    box(upper,l1,.39,.48,l1/2,0,0,M.dark,'Upper_Link');
    plate(upper,[[.12,-.31],[1.21,-.39],[1.44,-.28],[1.4,.28],[1.21,.39],[.12,.31]],.17,.16,M.armor,'Thigh_Plate');
    bevel(upper,.9,.1,.19,.78,.38,0,M.panel,.035,'Thigh_Central_Ridge');
    for(const z of [-.36,.36]){
      rod(upper,[.2,-.16,z],[1.2,-.16,z],.08,M.dark);
      cyl(upper,.065,.05,.25,.03,z*1.1,M.steel,'z',.065,6);cyl(upper,.065,.05,1.2,.03,z*1.1,M.steel,'z',.065,6);
    }
    box(upper,.12,.019,.25,.64,.335,0,M.dark,'Thigh_Score');
    rod(upper,[.12,-.24,-.24],[l1-.1,-.24,-.24],.075,M.steel);
    cyl(upper,.27,.71,l1,0,0,M.dark,'z');cyl(upper,.2,.75,l1,0,0,M.steel,'z');
    const lower=node(upper,'LowerLeg_'+label,l1,0,0);
    box(lower,l2,.43,.59,l2/2,0,0,M.dark,'Lower_Link');
    plate(lower,[[.07,-.45],[.97,-.45],[1.25,-.24],[.97,.45],[.07,.45]],.21,.135,M.armor,'Shin_Armor');
    for(const s of [-1,1]){
      const shell=bevel(lower,.94,.105,.35,.53,.367,s*.235,M.panel,.042,'Split_Knee_Shield');shell.rotation.x=s*.15;
      cyl(lower,.2,.055,.1,-.01,s*.44,M.armor,'z');cyl(lower,.085,.06,.1,-.01,s*.463,M.dark,'z');
      hose(lower,[[.14,-.15,s*.41],[.43,-.47,s*.59],[1.08,-.42,s*.59],[1.46,-.19,s*.35]],.045);
      hose(lower,[[.23,-.15,s*.43],[.55,-.38,s*.64],[1.12,-.33,s*.61],[1.5,-.08,s*.35]],.031);
      for(let k=0;k<2;k++)cyl(lower,.043,.035,.24+k*.55,.36,s*.43,M.dark,'z',.043,6);
    }
    bevel(lower,.65,.14,.085,.46,.425,0,M.dark,.025,'Knee_Central_Groove');
    bevel(lower,.3,.13,.93,.15,.39,0,M.armor,.04,'Knee_Upper_Ridge');
    bevel(lower,.42,.16,.49,.93,.295,0,M.armor,.045,'Knee_Nose');
    bevel(lower,.53,.27,.71,1.72,.03,0,M.armor,.055,'Lower_Actuator_Case');
    for(let k=0;k<3;k++)box(lower,.035,.04,.43,1.55+k*.12,.18,0,M.dark,'Actuator_Vent');
    for(const z of [-.31,.31]){
      rod(lower,[.16,-.2,z],[l2-.15,-.2,z],.08,M.dark);
      rod(lower,[.68,-.2,z],[l2-.11,-.2,z],.045,M.steel);
      for(let j=0;j<3;j++){
        cyl(lower,.148,.12,.25+j*.25,.2,z*1.54,M.dark,'z');
        cyl(lower,.115,.13,.25+j*.25,.2,z*1.62,M.steel,'z');
        cyl(lower,.037,.145,.25+j*.25,.2,z*1.66,M.armor,'z',.037,6);
      }
      cyl(lower,.095,.13,1.14,-.14,z*1.24,M.dark,'z');
    }
    const ankle=node(lower,'Foot_'+label,l2,0,0);
    bevel(ankle,.59,.16,.34,.15,.03,0,M.dark,.035,'Ankle_Link');cyl(ankle,.19,.53,.02,0,0,M.steel,'z');
    // Tall ankle shroud and narrow spike foot, as in the reference.
    cyl(ankle,.15,1.35,.24,-.21,0,M.dark);cyl(ankle,.14,.21,.24,.55,0,M.steel);
    cyl(ankle,.25,.15,.24,.24,0,M.yellow);
    plate(ankle,[[-.09,-.41],[.57,-.41],[.66,-.3],[.66,.3],[.57,.41],[-.09,.41],[-.18,.3],[-.18,-.3]],-.58,.8,M.armor,'Octagonal_Foot_Shroud');
    torus(ankle,.43,.043,.24,.225,0,M.dark);torus(ankle,.43,.045,.24,-.6,0,M.dark);
    for(const s of [-1,1]){
      face(ankle,[[-.06,.17],[.53,.17],[.59,.075],[.56,-.52],[.38,-.64],[.08,-.64],[-.1,-.49]],s*.419,.035,M.panel,'Ankle_Faceted_Panel');
      box(ankle,.06,.62,.018,.23,-.18,s*.456,M.dark,'Foot_Vertical_Groove');
      box(ankle,.024,.63,.02,.365,-.17,s*.457,M.edge,'Foot_Long_Edge');
      axisBolt(ankle,.03,.073,s*.461,.025);axisBolt(ankle,.49,-.49,s*.461,.025);
      hose(ankle,[[.02,.18,s*.32],[-.25,.22,s*.31],[-.29,-.04,s*.32],[.02,-.06,s*.41]],.034);
      rod(ankle,[.66,.12,s*.21],[.56,-.57,s*.21],.026,M.steel);
      face(ankle,[[.05,-.5],[.42,-.51],[.36,-.92],[.25,-1.04],[.1,-.91]],s*.205,.065,M.armor,'Split_Toe_Claw');
    }
    bevel(ankle,.06,.62,.53,.665,-.17,0,M.panel,.02,'Foot_Outer_Plate');
    cyl(ankle,.15,.13,.24,-.68,0,M.dark);cyl(ankle,.085,.05,.24,-.66,-.16,M.steel,'z');
    cyl(ankle,.07,.57,.24,-.85,0,M.armor,'y',.22,5);
    box(ankle,.08,.23,.17,.24,-.86,-.13,M.dark,'Toe_Central_Groove');
    for(let k=0;k<3;k++)box(ankle,.17,.029,.12,.24,-.62-k*.07,-.14,M.steel,'Toe_Joint_Rib');
    cyl(ankle,.106,.06,.24,.403,0,M.panel);cyl(ankle,.145,.033,.24,.62,0,M.dark);
    const contact=node(ankle,'Contact_'+label,.24,-1.135,0);
    const leg={name:label,root,upper,lower,ankle,contact,yaw,l1,l2,manual:{yaw:0,lift:0,reach:0}};legs.push(leg);
  }
  const rad=THREE.MathUtils.degToRad;
  function poseLeg(leg,footX=3.04,footY=-.915,yawOffset=0){
    const d=Math.min(Math.hypot(footX,footY),leg.l1+leg.l2-.001);
    const phi=Math.atan2(footY,footX),alpha=Math.acos(THREE.MathUtils.clamp((leg.l1**2+d*d-leg.l2**2)/(2*leg.l1*d),-1,1));
    const upper=phi+alpha,knee=-Math.acos(THREE.MathUtils.clamp((d*d-leg.l1**2-leg.l2**2)/(2*leg.l1*leg.l2),-1,1));
    leg.root.rotation.y=leg.yaw+yawOffset;leg.upper.rotation.z=upper;leg.lower.rotation.z=knee;leg.ankle.rotation.z=-(upper+knee);
  }
  function update(t,{walk=false,demo=false,spin=false,swivel=0,speed=1}={}){
    base.rotation.y=rad(swivel);
    legs.forEach((leg,i)=>{
      // Crawl gait: each leg swings for 25%; at least three feet stay on the floor.
      const phase=((t*speed*.42+[0,.5,.75,.25][i])%1+1)%1;
      const swing=phase<.25;
      const lift=walk&&swing?.33*Math.sin(phase/.25*Math.PI):0;
      const offset=walk?(swing?THREE.MathUtils.lerp(-.14,.14,phase/.25):THREE.MathUtils.lerp(.14,-.14,(phase-.25)/.75)):0;
      poseLeg(leg,3.04+leg.manual.reach,-.915+lift+leg.manual.lift,rad(leg.manual.yaw)+offset);
    });
    weapons.forEach((w,i)=>{
      const aim=w.manual||{yaw:0,pitch:0};w.yaw.rotation.y=rad(aim.yaw+(demo?Math.sin(t*.65+i*.72)*(w.type==='pod'?17:23):0));
      w.pitch.rotation.x=rad(aim.pitch+(demo?Math.sin(t*.81+i)*9:0));
      if(w.spin)w.spin.rotation.z=spin?t*15:0;
    });
  }
  update(0);
  function sampleClip(name,duration,options,targets){
    const times=Array.from({length:49},(_,i)=>i*duration/48),tracks=[];
    for(const n of targets){const q=[];for(const t of times){update(t,options);q.push(...n.quaternion.toArray());}tracks.push(new THREE.QuaternionKeyframeTrack(n.name+'.quaternion',times,q));}
    return new THREE.AnimationClip(name,duration,tracks);
  }
  const walkClip=sampleClip('Walk_Crawl',1/(.42),{walk:true},legs.flatMap(l=>[l.root,l.upper,l.lower,l.ankle]));
  const spinClip=sampleClip('Gatling_Spin',Math.PI*2/15,{spin:true},weapons.filter(w=>w.spin).map(w=>w.spin));
  const aimClip=sampleClip('Weapon_Sweep',Math.PI*2,{demo:true},weapons.flatMap(w=>[w.yaw,w.pitch]));
  // Weapon sweep and swivel use explicit cyclic poses to ensure clean loops.
  aimClip.tracks.forEach(track=>{const i=weapons.findIndex(w=>track.name.startsWith(w.name+'_')),isPitch=track.name.includes('_Pitch.');const e=new THREE.Euler(),q=new THREE.Quaternion();for(let k=0;k<track.times.length;k++){const a=Math.sin(track.times[k]+i*.72)*rad(isPitch?9:17);e.set(isPitch?a:0,isPitch?0:a,0);q.setFromEuler(e);q.toArray(track.values,k*4);}});
  const swivelTimes=[0,1,2,3,4],swivelValues=[];for(const a of [0,.42,0,-.42,0])swivelValues.push(...new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),a).toArray());
  const swivelClip=new THREE.AnimationClip('Leg_Base_Swivel',4,[new THREE.QuaternionKeyframeTrack(base.name+'.quaternion',swivelTimes,swivelValues)]);
  update(0);
  // Merge only static parts within each joint; movable groups stay independent.
  // This keeps the detailed blockout responsive without flattening the rig.
  const parents=[];group.traverse(o=>{if(o.isGroup)parents.push(o);});
  let originalMeshes=0;
  for(const parent of parents){
    const buckets=new Map();
    for(const child of parent.children.filter(o=>o.isMesh&&o.children.length===0)){
      originalMeshes++;child.updateMatrix();const geometry=child.geometry.index?child.geometry.toNonIndexed():child.geometry.clone();geometry.applyMatrix4(child.matrix);
      const key=child.material.uuid;if(!buckets.has(key))buckets.set(key,{material:child.material,geometries:[],objects:[]});
      buckets.get(key).geometries.push(geometry);buckets.get(key).objects.push(child);
    }
    for(const {material,geometries,objects} of buckets.values()){
      const merged=mergeGeometries(geometries,false);if(!merged)throw new Error('Static geometry merge failed: '+parent.name);
      for(const o of objects){parent.remove(o);o.geometry.dispose();}for(const g of geometries)g.dispose();
      const o=mesh(parent,merged,material,0,0,0,'Static_'+parent.name+'_'+material.name);o.userData.partCount=objects.length;
    }
  }
  let triangles=0;group.traverse(o=>{if(o.isMesh)triangles+=(o.geometry.index?o.geometry.index.count:o.geometry.attributes.position.count)/3;});
  let meshes=0;group.traverse(o=>{if(o.isMesh)meshes++;});
  return {group,base,torso,deck,legs,weapons,materials,triangles,meshes,originalMeshes,update,poseLeg,animations:[walkClip,spinClip,aimClip,swivelClip]};
}
