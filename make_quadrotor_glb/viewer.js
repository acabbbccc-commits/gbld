import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { createQuadrotor } from './quadrotor.js';
import { createMicroDrone } from './micro_drone.js';

try {
  const container=document.getElementById('viewport');
  const renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio,2)); renderer.setClearColor(0x222528);
  renderer.shadowMap.enabled=true; renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  renderer.outputColorSpace=THREE.SRGBColorSpace; renderer.toneMapping=THREE.ACESFilmicToneMapping; renderer.toneMappingExposure=1.25;
  container.appendChild(renderer.domElement); renderer.domElement.setAttribute('aria-label','Gray 4 Rotor vehicle 3D view. Drag to orbit; use the wheel to zoom.');
  const scene=new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff,0x777777,2.2));
  const key=new THREE.DirectionalLight(0xffffff,3.0);key.position.set(-5,9,-6);key.castShadow=true;
  key.shadow.mapSize.set(2048,2048);Object.assign(key.shadow.camera,{left:-8,right:8,top:8,bottom:-8,near:0.5,far:30}); key.shadow.bias=-0.0005;scene.add(key);
  const fill=new THREE.DirectionalLight(0xffffff,1.2);fill.position.set(5,-3,3);scene.add(fill);
  const carrier=createQuadrotor(),microDrone=createMicroDrone();let model=carrier;scene.add(carrier.group,microDrone.group);microDrone.group.visible=false;
  const ground=new THREE.Mesh(new THREE.PlaneGeometry(200,200),new THREE.MeshStandardMaterial({color:0x292c2f,roughness:1}));
  ground.rotation.x=-Math.PI/2;ground.position.y=-1.75;ground.receiveShadow=true;scene.add(ground);
  const grid=new THREE.GridHelper(30,30,0x44484b,0x33373a);grid.position.y=-1.742;scene.add(grid);
  const camera=new THREE.PerspectiveCamera(37,1,0.1,200);
  const controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;controls.dampingFactor=0.07;
  controls.minDistance=5;controls.maxDistance=35;controls.target.set(0,0,0);controls.autoRotateSpeed=0.65;
  let cameraGoal=null;
  const views={perspective:[10,9,-12],top:[0,16,0.001],front:[0,2,-16],side:[16,2,0],bottom:[8,-10,-10]};
  function setView(name,immediate=false) {
    cameraGoal=new THREE.Vector3(...views[name]).multiplyScalar(model===carrier?1:0.08);
    document.querySelectorAll('[data-view]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.view===name)));
    const underside=name==='bottom';ground.visible=!underside;grid.visible=!underside && document.getElementById('grid').checked;
    camera.up.set(0,1,0);if(name==='top')camera.up.set(0,0,-1);
    if(immediate){camera.position.copy(cameraGoal);cameraGoal=null;}controls.target.set(0,0,0);controls.update();
  }
  setView('perspective',true);
  controls.addEventListener('start',()=>{cameraGoal=null;document.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed','false'));});
  document.querySelectorAll('[data-view]').forEach(button=>button.onclick=()=>setView(button.dataset.view));
  const rpm=document.getElementById('rpm'), hatch=document.getElementById('hatch');
  let hatchCurrent=0, last=performance.now();
  function hatchLabel(){document.getElementById('hatch-value').textContent=Math.round(Number(hatch.value))+'%';}
  hatch.oninput=hatchLabel;
  document.getElementById('hatch-toggle').onclick=()=>{hatch.value=Number(hatch.value)>50?'0':'100';hatchLabel();};
  rpm.oninput=()=>document.getElementById('rpm-value').textContent=rpm.value+' rpm';
  document.getElementById('wireframe').onchange=e=>{model.materials.forEach(m=>m.wireframe=e.target.checked);};
  document.getElementById('auto').onchange=e=>{controls.autoRotate=e.target.checked;};
  document.getElementById('grid').onchange=e=>{grid.visible=e.target.checked&&ground.visible;};
  document.getElementById('reference-toggle').onclick=()=>{const reference=document.getElementById('reference');reference.hidden=!reference.hidden;};
  document.getElementById('reference-select').onchange=e=>{document.querySelectorAll('[data-reference]').forEach(img=>img.hidden=img.dataset.reference!==e.target.value);};
  document.getElementById('stats').textContent=model.triangles.toLocaleString()+' triangles · 4 rotors · 2 hatch leaves';
  function selectModel(value){
    model=value==='micro'?microDrone:carrier;carrier.group.visible=model===carrier;microDrone.group.visible=model===microDrone;
    const small=model===microDrone;
    controls.minDistance=small?0.35:5;controls.maxDistance=small?4:35;
    ground.position.y=small?-0.12:-1.75;grid.scale.setScalar(small?0.08:1);grid.position.y=ground.position.y+0.001;
    document.getElementById('hatch-controls').hidden=small;document.getElementById('reference-toggle').hidden=small;document.getElementById('reference').hidden=true;
    document.getElementById('model-title').textContent=small?'Micro Drone':'4 Rotor enemy';
    document.getElementById('model-intro').textContent=small?'AR.Drone 2.0 indoor frame inspired this gray low-poly model.':'Gray flying-wing model. Thickness relative to the first flying-wing model: 1/2.';
    document.getElementById('model-note').textContent=small?'868 polygons. Slim covers and X shaped arms / 2 blades / 4 protective rings. Sized to fit inside the carrier underside hatch.':'Rotors retain their original shape. The fuselage follows flying-wing reference photos. The central underside hatch has double doors.';
    document.getElementById('stage-title').textContent=small?'MICRO DRONE / LOW POLY':'QUADROTOR / THIN FLYING WING';
    document.getElementById('stats').textContent=model.triangles.toLocaleString()+' triangles · 4 rotors'+(small?' · 5 meshes':' · 2 hatch leaves');
    document.getElementById('model-select').value=small?'micro':'carrier';model.materials.forEach(m=>m.wireframe=document.getElementById('wireframe').checked);setView('perspective',true);
  }
  document.getElementById('model-select').onchange=e=>selectModel(e.target.value);
  selectModel(document.body.dataset.initialModel||'carrier');

  async function exportGLB() {
    // Export a clean closed rest pose; runtime motion and wireframe are viewer-only.
    const saved=model.rotors.map(rotor=>rotor.quaternion.clone()),angles=model.hatches.map(h=>h.rotation.z),wire=model.materials.map(m=>m.wireframe);
    model.rotors.forEach(rotor=>rotor.quaternion.identity()); model.setHatch(0);model.materials.forEach(m=>m.wireframe=false);model.group.updateMatrixWorld(true);
    try{return await new GLTFExporter().parseAsync(model.group,{binary:true,animations:model.animations,onlyVisible:true});}
    finally{model.rotors.forEach((rotor,i)=>rotor.quaternion.copy(saved[i]));model.hatches.forEach((h,i)=>h.rotation.z=angles[i]);model.materials.forEach((m,i)=>m.wireframe=wire[i]);}
  }
  function download(blob,name){const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),2000);}
  document.getElementById('export').onclick=async()=>{
    const button=document.getElementById('export');button.disabled=true;
    try{download(new Blob([await exportGLB()],{type:'model/gltf-binary'}),model===carrier?'quadrotor_enemy.glb':'micro_drone.glb');document.getElementById('status').textContent='With animations GLB saved';}
    catch(error){document.getElementById('status').textContent='GLB Export error: '+error.message;}finally{button.disabled=false;}
  };
  document.getElementById('snapshot').onclick=()=>{renderer.render(scene,camera);renderer.domElement.toBlob(blob=>{if(blob)download(blob,'quadrotor_preview.png');});};
  function resize(){const w=container.clientWidth,h=container.clientHeight;renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix();}
  new ResizeObserver(resize).observe(container);resize();
  function frame(now){requestAnimationFrame(frame);const dt=Math.min((now-last)/1000,0.05);last=now;
    if(document.getElementById('spin').checked){const angle=Number(rpm.value)/60*Math.PI*2*dt;model.rotors.forEach((rotor,index)=>rotor.rotation.y+=angle*model.directions[index]);}
    hatchCurrent=THREE.MathUtils.damp(hatchCurrent,Number(hatch.value)/100,7,dt);model.setHatch(hatchCurrent);
    if(cameraGoal){camera.position.lerp(cameraGoal,1-Math.exp(-8*dt));if(camera.position.distanceTo(cameraGoal)<0.01){camera.position.copy(cameraGoal);cameraGoal=null;}}
    controls.update();renderer.render(scene,camera);
  }requestAnimationFrame(frame);
  // A small inspection API supports render QA and downstream model export.
  window.quadrotorViewer={get model(){return model},scene,camera,renderer,controls,setView,selectModel,exportGLB,get hatchCurrent(){return hatchCurrent;}};
  document.getElementById('status').textContent='Ready';
}catch(error){document.getElementById('status').textContent='3D Could not start the viewer: '+error.message;console.error(error);}
