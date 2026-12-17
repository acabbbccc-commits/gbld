import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';

// The credit stays copyable even if WebGL or model loading is unavailable.
document.getElementById('copy-credit').onclick=async()=>{
  const text=document.getElementById('credit-text'),status=document.getElementById('credit-copy-status');
  try{
    if(!navigator.clipboard?.writeText)throw new Error('Clipboard API unavailable');
    await navigator.clipboard.writeText(text.value);status.textContent='Copied';
  }catch{
    text.focus();text.select();let copied=false;
    try{copied=document.execCommand('copy');}catch{}
    status.textContent=copied?'Copied':'Text selected. Ctrl+C to copy.';
  }
};

async function start(){
  const $=id=>document.getElementById(id),container=$('viewport');
  const renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.setClearColor(0x202825);
  renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  renderer.domElement.setAttribute('aria-label','Albino Rex of 3D View');container.appendChild(renderer.domElement);
  const scene=new THREE.Scene();scene.add(new THREE.HemisphereLight(0xe9f0ff,0x6a6353,2));
  const key=new THREE.DirectionalLight(0xfff1df,3);key.position.set(-5,12,-8);key.castShadow=true;
  key.shadow.mapSize.set(2048,2048);Object.assign(key.shadow.camera,{left:-10,right:10,top:10,bottom:-10,near:.1,far:45});key.shadow.normalBias=.03;scene.add(key);
  const fill=new THREE.DirectionalLight(0xcce0ff,1.4);fill.position.set(7,5,4);scene.add(fill);
  const camera=new THREE.PerspectiveCamera(36,1,.05,200),controls=new OrbitControls(camera,renderer.domElement);
  controls.enableDamping=true;controls.minDistance=3;controls.maxDistance=45;controls.maxPolarAngle=Math.PI*.495;
  const ground=new THREE.Mesh(new THREE.PlaneGeometry(160,160),new THREE.MeshStandardMaterial({color:0x27322c,roughness:1}));ground.rotation.x=-Math.PI/2;ground.position.y=-.035;ground.receiveShadow=true;scene.add(ground);
  const grid=new THREE.GridHelper(60,60,0x596c5e,0x38453c);grid.position.y=-.02;scene.add(grid);
  const loader=new GLTFLoader();
  // This supplied GLB uses the older specular/glossiness material extension.
  // Map its embedded diffuse texture into the current material without changing the GLB.
  loader.register(parser=>({name:'KHR_materials_pbrSpecularGlossiness',extendMaterialParams(index,params){
    const legacy=parser.json.materials[index]?.extensions?.KHR_materials_pbrSpecularGlossiness;
    if(!legacy)return;const factor=legacy.diffuseFactor||[1,1,1,1];
    params.color=new THREE.Color().fromArray(factor);params.opacity=factor[3];params.metalness=0;params.roughness=1-(legacy.glossinessFactor??1);
    if(legacy.diffuseTexture)return parser.assignTexture(params,'map',legacy.diffuseTexture,THREE.SRGBColorSpace);
  }}));
  let gltf=null,model=null,wrapper=null,skeleton=null,mixer=null,clips=[],materials=new Set(),triangles=0,bones=0,meshes=0,modelId=null,loadToken=0;
  const target=new THREE.Vector3(0,3,0);let radius=10;
  function setView(name){const views={perspective:[-radius*1.35,target.y+radius*.48,-radius*1.35],side:[radius*1.85,target.y,0],front:[0,target.y,-radius*1.85],rear:[0,target.y,radius*1.85],top:[0,radius*2.5,.001]};camera.position.set(...views[name]);camera.up.set(0,1,0);if(name==='top')camera.up.set(0,0,-1);controls.target.copy(target);controls.update();document.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.view===name)));}
  function resize(){const w=container.clientWidth,h=container.clientHeight;renderer.setSize(w,h);camera.aspect=w/h;camera.fov=THREE.MathUtils.radToDeg(2*Math.atan(Math.tan(Math.PI/10)*Math.max(1,1.1/camera.aspect)));camera.updateProjectionMatrix();}
  new ResizeObserver(resize).observe(container);resize();setView('perspective');
  const labels={Idle:'Queued',Run:'Run',RunNew:'Run (new)',Walk:'Walk',WalkNew:'Walk (new)',Attack1:'Attack 1',Attack2:'Attack 2',Attack3:'Attack 3',Attack4:'Attack 4',Die:'Death',Dodge:'Dodge',Injure1:'Hit 1',Injure2:'Hit 2',Roar1:'Roar 1',Roar2:'Roar 2'};
  const label=name=>labels[name.replaceAll(' ','')]||name;
  let action=null,playing=true;
  function sync(){const duration=action?.getClip().duration??0,time=action?.time??0;$('time').max=duration||1;$('time').value=time;$('time').disabled=!action;$('time-value').textContent=time.toFixed(2)+' / '+duration.toFixed(2)+'seconds';$('play').textContent=playing?'Pause':'Play';$('play').setAttribute('aria-pressed',String(!playing));}
  function choose(index){if(!mixer)return;mixer.stopAllAction();action=index>=0?mixer.clipAction(clips[index]):null;playing=!!action;if(action){action.reset();action.clampWhenFinished=true;action.setLoop($('loop').checked?THREE.LoopRepeat:THREE.LoopOnce,$('loop').checked?Infinity:1);action.play();mixer.update(0);}$('animation').value=String(index);$('motion-label').textContent=action?label(action.getClip().name):'Default pose';sync();}
  function dispose(root){const geometries=new Set(),mats=new Set(),textures=new Set();root.traverse(o=>{if(o.isMesh){geometries.add(o.geometry);(Array.isArray(o.material)?o.material:[o.material]).forEach(m=>mats.add(m));if(o.isSkinnedMesh)o.skeleton.dispose();}});mats.forEach(m=>Object.values(m).forEach(v=>{if(v?.isTexture)textures.add(v);}));geometries.forEach(g=>g.dispose());textures.forEach(t=>t.dispose());mats.forEach(m=>m.dispose());}
  async function selectModel(id){
    const entry=window.dinosaurModels.find(m=>m.id===id);if(!entry)throw new Error('Unknown model: '+id);
    const token=++loadToken;playing=false;action=null;sync();
    for(const name of ['animation','play','restart','step','time'])$(name).disabled=true;
    $('status').textContent=entry.title+'loading…';$('load-error').textContent='';
    try{
      const raw=atob(entry.base64),bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
      const loaded=await loader.parseAsync(bytes.buffer,'');
      if(token!==loadToken){dispose(loaded.scene);return;}
      if(mixer){mixer.stopAllAction();mixer.uncacheRoot(model);}if(wrapper){scene.remove(wrapper);dispose(model);}if(skeleton){scene.remove(skeleton);skeleton.dispose();}
      gltf=loaded;model=gltf.scene;wrapper=new THREE.Group();wrapper.add(model);scene.add(wrapper);model.updateMatrixWorld(true);
      const originalBox=new THREE.Box3().setFromObject(model),originalSize=originalBox.getSize(new THREE.Vector3());
      wrapper.scale.setScalar(12/Math.max(originalSize.x,originalSize.y,originalSize.z));wrapper.updateMatrixWorld(true);
      const box=new THREE.Box3().setFromObject(wrapper),center=box.getCenter(new THREE.Vector3()),size=box.getSize(new THREE.Vector3());
      wrapper.position.set(-center.x,-box.min.y,-center.z);wrapper.updateMatrixWorld(true);target.set(0,size.y*.48,0);radius=Math.max(size.x,size.z,size.y*1.5)*.9;
      materials=new Set();triangles=0;bones=0;meshes=0;
      model.traverse(o=>{if(o.isBone)bones++;if(o.isMesh){meshes++;triangles+=(o.geometry.index?.count??o.geometry.attributes.position.count)/3;o.castShadow=true;o.receiveShadow=true;(Array.isArray(o.material)?o.material:[o.material]).forEach(m=>{m.wireframe=$('wireframe').checked;materials.add(m);});}});
      skeleton=new THREE.SkeletonHelper(model);skeleton.visible=$('skeleton').checked;scene.add(skeleton);
      clips=gltf.animations.filter(c=>c.duration>0);mixer=new THREE.AnimationMixer(model);mixer.addEventListener('finished',()=>{playing=false;sync();});modelId=id;
      $('animation').replaceChildren(new Option('Default pose','-1'),...clips.map((c,i)=>new Option(label(c.name)+' / '+c.name,String(i))));
      for(const name of ['animation','play','restart','step'])$(name).disabled=false;
      choose(clips.length?Math.max(0,clips.findIndex(c=>c.name==='Idle')):-1);setView('perspective');
      $('model-select').value=id;$('model-title').textContent=entry.title;$('model-file').textContent=id+'.glb';document.querySelector('.topline').firstChild.textContent=entry.title.toUpperCase();renderer.domElement.setAttribute('aria-label',entry.title+'of 3D View');
      $('credit-text').value=entry.credit;$('credit-copy-status').textContent='';$('model-source').textContent=entry.title;$('model-source').href=entry.source;$('model-author').textContent=entry.author;$('model-license').href=entry.licenseUrl;
      $('stats').textContent=triangles.toLocaleString()+' triangles · '+bones+' bones · '+clips.length+' animations';$('status').textContent='Loaded · HTML Standalone\nGLB geometry, skeleton and textures are used';
    }catch(e){if(token!==loadToken)return;$('load-error').textContent='Could not display the model: '+e.message;$('status').textContent='Load failed';if(modelId){$('model-select').value=modelId;for(const name of ['animation','play','restart','step'])$(name).disabled=false;}console.error(e);}
  }
  $('model-select').onchange=e=>selectModel(e.target.value);
  $('animation').onchange=e=>choose(Number(e.target.value));
  $('play').onclick=()=>{if(action){playing=!playing;if(playing&&action.time>=action.getClip().duration)action.reset().play();sync();}};
  $('restart').onclick=()=>{if(action){action.reset().play();playing=true;mixer.update(0);sync();}};
  $('step').onclick=()=>{if(action){playing=false;action.paused=false;mixer.update(1/30);sync();}};
  $('loop').onchange=()=>{if(action){action.setLoop($('loop').checked?THREE.LoopRepeat:THREE.LoopOnce,$('loop').checked?Infinity:1);action.paused=false;}};
  $('speed').oninput=()=>{$('speed-value').textContent=Number($('speed').value).toFixed(1)+'×';};
  $('time').oninput=e=>{if(action){playing=false;action.paused=false;action.time=Number(e.target.value);mixer.update(0);sync();}};
  document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>setView(b.dataset.view));$('fit').onclick=()=>setView('perspective');
  $('auto').onchange=e=>controls.autoRotate=e.target.checked;
  $('grid').onchange=e=>grid.visible=e.target.checked;
  $('wireframe').onchange=e=>materials.forEach(m=>m.wireframe=e.target.checked);
  $('skeleton').onchange=e=>{if(skeleton)skeleton.visible=e.target.checked;};
  $('snapshot').onclick=()=>{renderer.render(scene,camera);renderer.domElement.toBlob(blob=>{if(!blob)return;const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=(modelId||'model')+'_preview.png';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);});};
  window.albinoViewer={get model(){return model;},get wrapper(){return wrapper;},get gltf(){return gltf;},get clips(){return clips;},get mixer(){return mixer;},get materials(){return materials;},get skeleton(){return skeleton;},get modelId(){return modelId;},get triangles(){return triangles;},get bones(){return bones;},get meshes(){return meshes;},renderer,scene,camera,controls,setView,choose,selectModel,get action(){return action;},get playing(){return playing;},set playing(v){playing=v;sync();},render(){renderer.render(scene,camera);}};
  await selectModel('albino_rex');
  let last=performance.now();function frame(now){requestAnimationFrame(frame);const dt=Math.min((now-last)/1000,.05);last=now;if(playing&&mixer)mixer.update(dt*Number($('speed').value));sync();controls.update();renderer.render(scene,camera);}requestAnimationFrame(frame);
}
start().catch(e=>{document.getElementById('load-error').textContent='GLB could not be displayed: '+e.message;document.getElementById('status').textContent='Load failed';console.error(e);});
