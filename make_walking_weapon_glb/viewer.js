import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { createWalker } from './walker.js';

try {
  const $=id=>document.getElementById(id),container=$('viewport');
  const renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.setClearColor(0x222a31);
  renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.24;
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);renderer.domElement.setAttribute('aria-label','4 legged walking weapon 3D model. Drag to orbit; use the wheel to zoom.');
  const scene=new THREE.Scene();scene.fog=new THREE.Fog(0x222a31,35,90);scene.add(new THREE.HemisphereLight(0xe8f0ff,0x737063,2.6));
  const key=new THREE.DirectionalLight(0xfff2d8,3.2);key.position.set(-5,11,-8);key.castShadow=true;key.shadow.mapSize.set(2048,2048);
  Object.assign(key.shadow.camera,{left:-10,right:10,top:10,bottom:-10,near:.1,far:40});key.shadow.bias=-.0003;scene.add(key);
  const fill=new THREE.DirectionalLight(0xdbe6ff,1.5);fill.position.set(7,6,3);scene.add(fill);
  const model=createWalker();scene.add(model.group);
  const ground=new THREE.Mesh(new THREE.PlaneGeometry(200,200),new THREE.MeshStandardMaterial({color:0x252d34,roughness:1}));
  ground.rotation.x=-Math.PI/2;ground.position.y=-.025;ground.receiveShadow=true;scene.add(ground);
  const grid=new THREE.GridHelper(60,60,0x515d64,0x303b43);grid.position.y=-.012;scene.add(grid);
  const camera=new THREE.PerspectiveCamera(36,1,.1,250),controls=new OrbitControls(camera,renderer.domElement);
  controls.target.set(0,3.0,0);controls.enableDamping=true;controls.dampingFactor=.07;controls.minDistance=9;controls.maxDistance=42;controls.autoRotateSpeed=.65;
  const views={perspective:[11,9.2,-15.5],front:[0,5.15,-21],top:[0,24,.01],side:[21,5.7,0],rear:[0,6,21],bottom:[9,-10,-13]};
  let cameraGoal=null,view='perspective',walk=false,demo=false,elapsed=0,last=performance.now(),exporting=false;
  function setView(name,immediate=false){view=name;cameraGoal=new THREE.Vector3(...views[name]);camera.up.set(0,1,0);if(name==='top')camera.up.set(0,0,-1);controls.target.set(0,3,0);
    document.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.view===name)));
    ground.visible=name!=='bottom';grid.visible=ground.visible&&$('grid').checked;
    if(immediate){camera.position.copy(cameraGoal);cameraGoal=null;controls.update();renderer.render(scene,camera);}
  }
  function resize(){const w=container.clientWidth,h=container.clientHeight;renderer.setSize(w,h);camera.aspect=w/h;camera.fov=THREE.MathUtils.radToDeg(2*Math.atan(Math.tan(THREE.MathUtils.degToRad(36)/2)*Math.max(1,1.1/camera.aspect)));camera.updateProjectionMatrix();}
  new ResizeObserver(resize).observe(container);resize();setView('perspective',true);
  controls.addEventListener('start',()=>{cameraGoal=null;document.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed','false'));});
  document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>setView(b.dataset.view));
  function motionButton(id,enabled,on,off){$(id).setAttribute('aria-pressed',String(enabled));$(id).textContent=enabled?on:off;}
  function setWalk(value){walk=value;motionButton('walk',walk,'Stop walk','Play walk');}
  function setDemo(value){demo=value;motionButton('demo',demo,'Stop weapon demo','Weapon motion demo');}
  $('walk').onclick=()=>setWalk(!walk);$('demo').onclick=()=>setDemo(!demo);
  $('speed').oninput=()=>{$('speed-value').textContent=Number($('speed').value).toFixed(1)+'×';};
  model.weapons.forEach(w=>w.manual={yaw:0,pitch:0});
  const weapon=()=>model.weapons[Number($('weapon').value)],leg=()=>model.legs[Number($('leg').value)];
  function showWeapon(){for(const axis of ['yaw','pitch']){$('weapon-'+axis).value=weapon().manual[axis];$('weapon-'+axis+'-value').textContent=weapon().manual[axis]+'°';}}
  $('weapon').onchange=showWeapon;
  for(const axis of ['yaw','pitch'])$('weapon-'+axis).oninput=()=>{setDemo(false);weapon().manual[axis]=Number($('weapon-'+axis).value);showWeapon();};
  function showLeg(){$('hip').value=leg().manual.yaw;$('lift').value=Math.round(leg().manual.lift/.7*100);$('reach').value=Math.round(leg().manual.reach/.24*100);
    $('hip-value').textContent=$('hip').value+'°';$('lift-value').textContent=$('lift').value+'%';$('reach-value').textContent=$('reach').value+'%';}
  $('leg').onchange=showLeg;
  for(const id of ['hip','lift','reach'])$(id).oninput=()=>{setWalk(false);leg().manual={yaw:Number($('hip').value),lift:Number($('lift').value)/100*.7,reach:Number($('reach').value)/100*.24};showLeg();};
  $('swivel').oninput=()=>{$('swivel-value').textContent=$('swivel').value+'°';};
  function reset(){setWalk(false);setDemo(false);$('spin').checked=false;$('swivel').value=0;$('swivel-value').textContent='0°';elapsed=0;
    model.weapons.forEach(w=>w.manual={yaw:0,pitch:0});model.legs.forEach(l=>l.manual={yaw:0,lift:0,reach:0});showWeapon();showLeg();model.update(0);}
  $('reset').onclick=reset;
  $('auto').onchange=e=>controls.autoRotate=e.target.checked;$('wireframe').onchange=e=>model.materials.forEach(m=>m.wireframe=e.target.checked);
  $('grid').onchange=e=>grid.visible=e.target.checked&&ground.visible;
  $('reference-toggle').onclick=()=>{$('reference').hidden=!$('reference').hidden;$('reference-toggle').setAttribute('aria-expanded',String(!$('reference').hidden));};
  $('reference-select').onchange=e=>{$('reference-image').src=window.referenceImages[e.target.value];};
  const bounds=new THREE.Box3().setFromObject(model.group),size=bounds.getSize(new THREE.Vector3());
  $('stats').textContent=model.triangles.toLocaleString()+' triangles / 4 legs / 7 Weapons';
  async function exportGLB(){
    exporting=true;const saved=[];model.group.traverse(o=>saved.push([o,o.position.clone(),o.quaternion.clone(),o.scale.clone()]));
    const weaponSettings=model.weapons.map(w=>({...w.manual})),legSettings=model.legs.map(l=>({...l.manual})),wires=model.materials.map(m=>m.wireframe);
    try{
      model.weapons.forEach(w=>w.manual={yaw:0,pitch:0});model.legs.forEach(l=>l.manual={yaw:0,lift:0,reach:0});model.update(0);model.materials.forEach(m=>m.wireframe=false);model.group.updateMatrixWorld(true);
      return await new GLTFExporter().parseAsync(model.group,{binary:true,animations:model.animations,onlyVisible:true});
    }finally{
      saved.forEach(([o,p,q,s])=>{o.position.copy(p);o.quaternion.copy(q);o.scale.copy(s);});
      model.weapons.forEach((w,i)=>w.manual=weaponSettings[i]);model.legs.forEach((l,i)=>l.manual=legSettings[i]);model.materials.forEach((m,i)=>m.wireframe=wires[i]);exporting=false;
    }
  }
  function download(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);}
  $('export').onclick=async()=>{$('export').disabled=true;try{download(new Blob([await exportGLB()],{type:'model/gltf-binary'}),'walking_weapon_enemy.glb');$('status').textContent='GLB saved with walking, barrel rotation, weapon yaw and leg yaw animations';}catch(e){$('status').textContent='GLB Export error: '+e.message;}finally{$('export').disabled=false;}};
  $('snapshot').onclick=()=>{renderer.render(scene,camera);renderer.domElement.toBlob(b=>{if(b)download(b,'walking_weapon_preview.png');});};
  function frame(now){requestAnimationFrame(frame);const dt=Math.min((now-last)/1000,.05);last=now;if(!exporting){elapsed+=dt;model.update(elapsed,{walk,demo,spin:$('spin').checked,swivel:Number($('swivel').value),speed:Number($('speed').value)});}
    if(cameraGoal){camera.position.lerp(cameraGoal,1-Math.exp(-8*dt));if(camera.position.distanceTo(cameraGoal)<.01){camera.position.copy(cameraGoal);cameraGoal=null;}}
    controls.update();renderer.render(scene,camera);
  }
  window.walkerViewer={model,scene,camera,controls,renderer,setView,exportGLB,reset,get elapsed(){return elapsed;},get motion(){return {walk,demo};},dimensions:size.toArray(),get view(){return view;}};
  $('status').textContent='Ready · HTML Standalone';requestAnimationFrame(frame);
}catch(e){document.getElementById('status').textContent='3D Could not start the viewer: '+e.message;console.error(e);}
