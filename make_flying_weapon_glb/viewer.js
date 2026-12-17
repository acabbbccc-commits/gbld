import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { createFlyingWeapon } from './model.js';

try {
  const $=id=>document.getElementById(id),container=$('viewport');
  const renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.setClearColor(0x1b222b);
  renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.0;
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  renderer.domElement.setAttribute('aria-label','Red flying weapon. Drag to orbit; use the wheel to zoom.');container.appendChild(renderer.domElement);
  const scene=new THREE.Scene();scene.fog=new THREE.Fog(0x1b222b,28,70);
  scene.add(new THREE.HemisphereLight(0xf1f0e8,0x685e57,1.85));
  const key=new THREE.DirectionalLight(0xffeee0,2.8);key.position.set(-7,11,-9);key.castShadow=true;
  key.shadow.mapSize.set(2048,2048);Object.assign(key.shadow.camera,{left:-9,right:9,top:10,bottom:-10,near:.5,far:40});key.shadow.bias=-.0005;scene.add(key);
  const fill=new THREE.DirectionalLight(0xdde8f4,1.35);fill.position.set(7,4,5);scene.add(fill);
  const frontLight=new THREE.DirectionalLight(0xe2ebff,.5);frontLight.position.set(0,-4,-10);scene.add(frontLight);
  const model=createFlyingWeapon(),hoverRoot=new THREE.Group();hoverRoot.name='Viewer_Hover';hoverRoot.add(model.group);scene.add(hoverRoot);
  const ground=new THREE.Mesh(new THREE.PlaneGeometry(180,180),new THREE.MeshStandardMaterial({color:0x242b33,roughness:1}));ground.rotation.x=-Math.PI/2;ground.position.y=-2.02;ground.receiveShadow=true;scene.add(ground);
  const grid=new THREE.GridHelper(40,40,0x3b4550,0x28323e);grid.position.y=-2.014;grid.material.transparent=true;grid.material.opacity=.32;scene.add(grid);
  const camera=new THREE.PerspectiveCamera(36,1,.1,180),controls=new OrbitControls(camera,renderer.domElement);
  controls.enableDamping=true;controls.dampingFactor=.08;controls.target.set(0,0,.95);controls.minDistance=7;controls.maxDistance=38;controls.autoRotateSpeed=.65;
  const views={perspective:[-14,10,-11],front:[0,2,-20],top:[0,23,.95],side:[22,2,.95],rear:[0,3,23],bottom:[-10,-10,-14],detail:[-3.8,6,-6.4]};
  let cameraGoal=null;
  function setView(name,immediate=false){
    if(!views[name])return;cameraGoal=new THREE.Vector3(...views[name]);camera.up.set(0,1,0);if(name==='top')camera.up.set(0,0,-1);
    controls.target.set(0,name==='detail'?.65:0,name==='detail'?-.5:.95);ground.visible=name!=='bottom';grid.visible=ground.visible&&$('grid').checked;
    document.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.view===name)));
    if(immediate){const damping=controls.enableDamping;controls.enableDamping=false;controls.update();controls.enableDamping=damping;camera.position.copy(cameraGoal);cameraGoal=null;}controls.update();
  }
  setView('perspective',true);
  document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>setView(b.dataset.view));
  controls.addEventListener('start',()=>{cameraGoal=null;document.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed','false'));});
  const state={left:0,right:0,laser:0},targets={left:0,right:0,laser:0};
  let demo=false,demoTime=0,last=performance.now(),elapsed=0;
  const sliders={left:$('pod-left'),right:$('pod-right'),laser:$('laser')};
  function setTarget(key,value){targets[key]=THREE.MathUtils.clamp(value,0,1);sliders[key].value=Math.round(targets[key]*100);$(sliders[key].id+'-value').textContent=Math.round(targets[key]*100)+'%';}
  function setDemo(value){demo=value;demoTime=0;$('demo').setAttribute('aria-pressed',String(value));$('demo').textContent=value?'Stop opening demo':'Play opening demo';}
  for(const [key,slider]of Object.entries(sliders))slider.oninput=()=>{setDemo(false);setTarget(key,Number(slider.value)/100);};
  $('open-all').onclick=()=>{setDemo(false);for(const key in targets)setTarget(key,1);};
  $('close-all').onclick=()=>{setDemo(false);for(const key in targets)setTarget(key,0);};
  $('demo').onclick=()=>setDemo(!demo);
  $('auto').onchange=e=>controls.autoRotate=e.target.checked;
  $('wireframe').onchange=e=>model.materials.forEach(m=>m.wireframe=e.target.checked);
  $('grid').onchange=e=>grid.visible=e.target.checked&&ground.visible;
  $('reference-toggle').onclick=()=>{const hidden=!$('reference').hidden;$('reference').hidden=hidden;$('reference-toggle').setAttribute('aria-expanded',String(!hidden));$('reference-toggle').textContent=hidden?'Show reference image':'Hide reference image';};
  $('reference-select').onchange=e=>{$('reference-image').src=window.referenceImages[e.target.value];$('reference-image').alt='Reference image:'+e.target.selectedOptions[0].textContent;};
  $('stats').textContent=model.triangles.toLocaleString()+' TRIANGLES / 3 MECHANISMS';
  function download(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);}
  async function exportGLB(){
    // Export a clone in the rest pose so active animation never races async export.
    const copy=model.group.clone(true);copy.position.set(0,0,0);copy.rotation.set(0,0,0);
    copy.traverse(o=>{if(/^Pod_(Left|Right)_Door_(Left|Right)$/.test(o.name)||/^Laser_Door_(Upper|Lower)$/.test(o.name))o.quaternion.identity();if(o.isMesh){o.material=o.material.clone();o.material.wireframe=false;}});
    copy.updateMatrixWorld(true);
    return await new GLTFExporter().parseAsync(copy,{binary:true,animations:model.animations,onlyVisible:true});
  }
  $('export').onclick=async()=>{const button=$('export');button.disabled=true;try{download(new Blob([await exportGLB()],{type:'model/gltf-binary'}),'crimson_flying_weapon.glb');$('status').textContent='GLB saved with opening animations for the side pods and laser.';}catch(error){$('status').textContent='GLB Export error:'+error.message;}finally{button.disabled=false;}};
  $('snapshot').onclick=()=>{renderer.render(scene,camera);renderer.domElement.toBlob(blob=>{if(blob)download(blob,'flying_weapon_preview.png');});};
  function resize(){const w=container.clientWidth,h=container.clientHeight;if(!w||!h)return;renderer.setSize(w,h);camera.aspect=w/h;camera.fov=THREE.MathUtils.radToDeg(2*Math.atan(Math.tan(THREE.MathUtils.degToRad(18))/Math.min(camera.aspect,1)));camera.updateProjectionMatrix();}
  new ResizeObserver(resize).observe(container);resize();
  function frame(now){requestAnimationFrame(frame);const dt=Math.min((now-last)/1000,.05);last=now;elapsed+=dt;
    if(demo){demoTime=(demoTime+dt)%10;const opening=demoTime>=1&&demoTime<6;setTarget('left',opening?1:0);setTarget('right',demoTime>=1.5&&demoTime<6.5?1:0);setTarget('laser',demoTime>=2.5&&demoTime<7?1:0);}
    for(const key in state){state[key]=THREE.MathUtils.damp(state[key],targets[key],7,dt);if(Math.abs(state[key]-targets[key])<.0001)state[key]=targets[key];}
    model.setPod('left',state.left);model.setPod('right',state.right);model.setLaser(state.laser);
    const floating=$('hover').checked;hoverRoot.position.y=floating?Math.sin(elapsed*1.35)*.08:0;hoverRoot.rotation.z=floating?Math.sin(elapsed*.83)*.009:0;
    if(cameraGoal){camera.position.lerp(cameraGoal,1-Math.exp(-8*dt));if(camera.position.distanceTo(cameraGoal)<.01){camera.position.copy(cameraGoal);cameraGoal=null;}}
    controls.update();renderer.render(scene,camera);
  }
  requestAnimationFrame(frame);
  window.flyingWeaponViewer={model,scene,camera,renderer,controls,state,targets,setTarget,setView,exportGLB};
  $('status').textContent='Ready · Available offline';
}catch(error){document.getElementById('status').textContent='3D Could not start the viewer:'+error.message;console.error(error);}
