import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'vite';
import puppeteer from 'puppeteer';
const output=new URL('../artifacts/boss-f/',import.meta.url);await mkdir(output,{recursive:true});
const fixture=JSON.parse(await readFile(new URL('../shibuya_panels.json',import.meta.url),'utf8'));fixture.buildings=fixture.buildings.slice(0,1);
fixture.appearance.images=fixture.appearance.images.map(()=> 'data:image/svg+xml;base64,'+Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="100%" height="100%" fill="gray"/></svg>').toString('base64'));
const route={stageId:'shibuya',routes:[{id:'boss-f-verification',name:'Boss F verification',pathPoints:[[0,4,0],[0,4,180],[100,4,280],[200,4,280]],
  bossRoute:{pathPoints:[[200,4,280],[200,4,400],[180,4,520]]},useDefaultEngagements:false,engagementStops:[],routeEnemies:[],railSpeed:14}]};
const server=await createServer({configFile:false,optimizeDeps:{entries:['src/main.js']},server:{host:'127.0.0.1',port:0},logLevel:'error'});await server.listen();
let browser;
try{
  browser=await puppeteer.launch({headless:true,args:['--enable-unsafe-swiftshader']});const page=await browser.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));await page.setViewport({width:1440,height:1000});
  await page.evaluateOnNewDocument(()=>{window.requestAnimationFrame=()=>0;});
  await page.setRequestInterception(true);page.on('request',r=>{
    const path=new URL(r.url()).pathname;
    if(path==='/shibuya_panels.json')r.respond({contentType:'application/json',body:JSON.stringify(fixture)});
    else if(['/route_shibuya.json','/route.json'].includes(path))r.respond({contentType:'application/json',body:JSON.stringify(route)});
    else if(['/route_shinjuku.json','/daiba_route.json'].includes(path))r.respond({status:404,body:''});
    else r.continue();
  });
  await page.goto(server.resolvedUrls.local[0]+'?test',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.game&&!document.querySelector('[data-difficulty="easy"]').disabled,{timeout:120000});
  assert(await page.$('[data-patch13-boss="single-f"]'));
  await page.click('[data-patch13-boss="single-f"]');
  await page.mouse.move(720,500);
  const report=await page.evaluate(async()=>{
    const game=window.game,T=await import('/node_modules/three/build/three.module.js');
    const ensure=(condition,message)=>{if(!condition)throw new Error(message);};
    let boss=game.enemyManager.bossController.enemy;ensure(boss?.type==='bossF','Boss F title button');
    game.input.mouseDown=false;game.input.isShooting=false;game.input.missileRequested=false;game.player.invincibleTimer=Infinity;
    const seen=new Set(),phases=new Set(),flightSamples=[];
    const curve=new T.CatmullRomCurve3(game.stageConfig.bossRoute.pathPoints.map(p=>new T.Vector3(...p)),false,'catmullrom',.5);
    for(let i=0;i<200;i++){
      const previous=boss.mesh.position.clone();game._update(.05);
      for(const p of game.enemyManager.enemyProjectiles)seen.add(p.weaponId);
      const f=boss.bossFModel.flight,rail=curve.getPointAt(f.progress);
      ensure(Math.hypot(rail.x-boss.mesh.position.x,rail.z-boss.mesh.position.z)<1e-7,'Boss F remains exactly on chase rail');
      ensure(boss.mesh.position.y>=game.stageConfig.groundLevel+6,'Safe flight floor');
      ensure(game.player.railProgress===1,'Public stage progress remains at 100%');
      phases.add(f.phase);flightSamples.push({time:i*.05,phase:f.phase,progress:f.progress,height:boss.mesh.position.y,speed:f.actualSpeed});
      if(f.phase==='hover')ensure(Math.hypot(previous.x-boss.mesh.position.x,previous.z-boss.mesh.position.z)<1e-7,'Hover stops movement on rail');
    }
    ensure(phases.has('hover')&&phases.has('descent')&&phases.has('dash'),'Dragonfly flight phases occur in game');
    const frozen={elapsed:boss.bossFModel.flight.elapsed,progress:boss.bossFModel.flight.progress,height:boss.mesh.position.y,rotation:boss.mesh.rotation.toArray()};
    game.player.update(0,game.input,game.effects,game.stage,game.stageConfig.railSpeed);boss.update(0,game.player.mesh.position,game.camera);
    ensure(JSON.stringify(frozen)===JSON.stringify({elapsed:boss.bossFModel.flight.elapsed,progress:boss.bossFModel.flight.progress,height:boss.mesh.position.y,rotation:boss.mesh.rotation.toArray()}),'Paused chase flight remains frozen');
    ensure(seen.size===5,'All five weapon mounts fire in actual game');
    ensure(boss.mesh.position.y>=game.stageConfig.groundLevel+9.9,'Boss F remains airborne on chase rail');
    game._animate();ensure(document.querySelector('[data-patch14-boss-type="bossF"]'),'Boss F HP bar');
    const center=new T.Box3().setFromObject(boss.mesh).getCenter(new T.Vector3()).project(game.camera);
    ensure(Math.abs(center.x)<1&&Math.abs(center.y)<1&&center.z<1&&center.z>-1,'Boss F visible in normal camera '+JSON.stringify({projected:center.toArray(),fov:game.camera.fov,direction:game.camera.getWorldDirection(new T.Vector3()).toArray(),camera:game.camera.position.toArray(),boss:boss.mesh.position.toArray(),player:game.player.mesh.position.toArray(),state:game.state}));
    ensure(document.querySelector('[data-patch14-boss-type="bossF"]').style.display!=='none','Boss F HP bar visible');
    game.renderer.render(game.scene,game.camera);
    const savedCamera=game.camera.position.toArray();
    return {weapons:[...seen],type:boss.type,hp:boss.hp,position:boss.mesh.position.toArray(),camera:savedCamera,normalCameraVisible:true,flightPhases:[...phases],flightSamples,projectiles:game.enemyManager.enemyProjectiles.length};
  });
  await page.screenshot({path:new URL('boss-f-in-game.png',output).pathname.slice(1)});
  await page.evaluate(async()=>{const game=window.game,T=await import('/node_modules/three/build/three.module.js');const boss=game.enemyManager.bossController.enemy;game.camera.position.copy(boss.mesh.position).add(new T.Vector3(-18,12,-23));game.camera.lookAt(boss.mesh.position);game.renderer.render(game.scene,game.camera);});
  await page.screenshot({path:new URL('boss-f-detail.png',output).pathname.slice(1)});
  const endpoint=await page.evaluate(()=>{
    const game=window.game,boss=game.enemyManager.bossController.enemy;
    for(let i=0;i<200&&boss.bossFModel.flight.phase!=='endpoint';i++)game._update(.05);
    if(boss.bossFModel.flight.progress!==1||boss.bossFModel.flight.phase!=='endpoint')throw new Error('Chase reaches the endpoint');
    const end=boss.mesh.position.clone(),interval=boss.attackInterval;
    const paused=game.player.railPosition.clone();game._update(0);
    if(!game.player.railPosition.equals(paused))throw new Error('Pause freezes turnaround');
    for(let i=0;i<300&&boss.bossFModel.flight.progress===1;i++)game._update(.05);
    if(boss.bossFModel.flight.progress===1)throw new Error('Endpoint must restart the chase in reverse');
    for(let i=0;i<100;i++)game._update(.05);
    if(boss.mesh.position.distanceTo(end)<10)throw new Error('Boss must travel back toward the boss fight start');
    if(Math.abs(boss.attackInterval-interval*.8)>1e-9)throw new Error('Turnaround shortens attack interval');
    if(game.player.railProgress!==1||game.player.isFinished())throw new Error('Return chase retains combat and 100% HUD');
    return {phase:boss.bossFModel.flight.phase,progress:boss.bossFModel.flight.progress,height:boss.mesh.position.y};
  });
  const modes=await page.evaluate(()=>{
    const game=window.game,reports=[];
    for(const mode of ['double-f','pair-af','single-a','single-b','single-c']){
      game._restartGame();game._startGame('easy',{startAtBoss:'final',bossBattle:mode});
      game.input.mouseDown=false;game.input.isShooting=false;game.input.missileRequested=false;game.player.invincibleTimer=Infinity;
      const bosses=game.enemyManager.engagementEnemies;
      const initialA=mode==='pair-af'?bosses[0].mesh.position.clone():null;
      let previousA=initialA,hoverCount=0;
      for(let i=0;i<120;i++){
        game._update(.05);
        if(bosses.length===2){const a=bosses[0].mesh.position,b=bosses[1].mesh.position;if(Math.hypot(a.x-b.x,a.z-b.z)<15)throw new Error('Double/pair rail separation');}
        for(const boss of bosses)if(boss.bossFModel?.flight.phase==='hover')hoverCount++;
        if(mode==='pair-af'){
          if(bosses[0].mesh.position.distanceTo(previousA)<.1)throw new Error('Boss A must continue moving while F hovers');
          previousA=bosses[0].mesh.position.clone();
        }
      }
      if(mode==='pair-af'&&bosses[0].bossFModel)throw new Error('Boss A must not gain F flight behavior');
      if(mode==='double-f'||mode==='pair-af')if(!hoverCount)throw new Error('F phases in multi-boss chase');
      reports.push({mode,types:bosses.map(e=>e.type),hoverCount});
    }
    game._restartGame();game._startGame('hard');game.player.railProgress=1;
    game.enemyManager.checkSpawns(1,game.stage,game.player.mesh.position);
    if(game.enemyManager.bossController.enemy?.type!=='bossF')throw new Error('Normal progression must spawn Boss F');
    const boss=game.enemyManager.bossController.enemy;boss.takeDamage(boss.hp);game._update(.05);
    if(game.enemyManager.getDestroyedStats().bossF!==1)throw new Error('Boss F kill statistics');
    return reports;
  });
  assert.deepEqual(modes.map(r=>r.types),[['bossF','bossF'],['bossA','bossF'],['bossA'],['bossB'],['bossC']]);assert.deepEqual(errors,[]);
  await writeFile(new URL('verification.json',output),JSON.stringify({report,modes,endpoint,normalProgression:true,errors},null,2));
  const {flightSamples,...summary}=report;
  console.log(JSON.stringify({report:{...summary,samples:flightSamples.length},modes,endpoint,normalProgression:true,errors},null,2));
}finally{await browser?.close();await server.close();}
