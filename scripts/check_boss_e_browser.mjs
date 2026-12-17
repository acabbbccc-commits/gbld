import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile,mkdir,writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';
const root=fileURLToPath(new URL('../dist/',import.meta.url)),output=fileURLToPath(new URL('../investigations/boss-e/',import.meta.url));
await mkdir(output,{recursive:true});
const server=createServer(async(req,res)=>{
  try{const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname),file=path.resolve(root,'.'+(pathname==='/'?'/index.html':pathname));
    const relative=path.relative(root,file);if(relative.startsWith('..')||path.isAbsolute(relative)){res.writeHead(403).end();return;}
    const mime={'.html':'text/html','.js':'text/javascript','.json':'application/json','.glb':'model/gltf-binary'};
    res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');res.end(await readFile(file));
  }catch{res.writeHead(404).end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await puppeteer.launch({headless:true,args:['--enable-unsafe-swiftshader']});
try{
  const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setViewport({width:1280,height:800});
  await page.evaluateOnNewDocument(()=>{window.requestAnimationFrame=()=>0;});
  const url=`http://127.0.0.1:${server.address().port}/?test`;
  await page.goto(url,{waitUntil:'domcontentloaded',timeout:120000});
  await page.waitForFunction(()=>window.game&&!document.querySelector('[data-patch13-boss="single-e"]').disabled,{timeout:120000,polling:100});
  const reports=[];
  for(const mapType of ['json','glb']){
    await page.select('#map-type-select',mapType);
    await page.waitForFunction(mode=>window.game.stageConfig.mapType===mode&&!document.querySelector('[data-patch13-boss="single-e"]').disabled,{timeout:120000,polling:100},mapType);
    for(const mode of ['single-e','double-e','pair-ae']){
      console.log(`Checking ${mapType}/${mode}`);
      await page.click(`[data-patch13-boss="${mode}"]`);
      const report=await page.evaluate(({mode,mapType})=>{
        const game=window.game,ensure=(condition,message)=>{if(!condition)throw new Error(message);};
        game.input.isShooting=false;game.player.invincibleTimer=999;
        game._update(.05);
        const living=game.enemyManager.enemies.filter(e=>e.alive),bosses=living.filter(e=>e.type==='bossE');
        ensure(bosses.length===(mode==='double-e'?2:1),'Boss E count mismatch');
        ensure(living.length===(mode==='single-e'?1:2),'Unexpected boss composition');
        const boss=bosses[0];ensure(boss.mesh.position.y>=25,'Boss E is not airborne');
        ensure(boss.flyingWing.airframe.rotors.length===4,'Missing approved rotors');
        const manager=game.enemyManager,shots=[];
        const create=manager._createProjectile;
        let closedLaunches=0;
        manager._createProjectile=function(attack){if(attack.sourceEnemyType==='bossE'){
          shots.push({weapon:attack.weaponId,type:attack.projectileType});
          if(attack.projectileType==='micro-drone'){
            const source=bosses.reduce((nearest,e)=>e.mesh.position.distanceToSquared(attack.origin)<nearest.mesh.position.distanceToSquared(attack.origin)?e:nearest,bosses[0]);
            if(source.hatchOpenAmount<.9)closedLaunches++;
          }
        }return create.call(this,attack);};
        for(let i=0;i<400;i++){
          game._update(.05);
          const drones=manager.enemyProjectiles.filter(p=>p.microDrone);
          if(shots.filter(s=>s.type==='micro-drone').length>=3&&drones.length>=3)break;
        }
        ensure(shots.length>0&&shots.every(s=>s.weapon==='droneBay'&&s.type==='micro-drone'),'Boss E must only launch suicide drones');
        ensure(shots.filter(s=>s.weapon.endsWith('Cannon')).every(s=>['enemy-default','existing'].includes(s.type)),'Cannons must keep stock bullets');
        const drones=manager.enemyProjectiles.filter(p=>p.microDrone);
        ensure(drones.length>=3,'Mass drone drop did not appear: '+JSON.stringify({shots:shots.length,drones:drones.length,remaining:boss.droneBurstRemaining,hatch:boss.hatchOpenAmount,alive:boss.alive}));
        ensure(closedLaunches===0,'Drones launched before the hatch opened');
        const swarm=game.scene.getObjectByName('enemy-micro-drone-swarm');
        ensure(swarm&&swarm.children.length===2&&swarm.children[0].count===drones.length,'Instance batch does not match live drones');
        ensure(drones.every(p=>p.mesh.scale.x===2.25),'Incorrect enlarged drone scale');
        manager._createProjectile=create;
        game._animate();
        const hpBar=document.querySelector('[data-patch14-boss-type="bossE"]');
        for(let i=0;i<80&&hpBar&&getComputedStyle(hpBar).display==='none';i++){game._update(.05);game._animate();}
        ensure(hpBar&&getComputedStyle(hpBar).display!=='none','Boss E HP bar is not visible: '+JSON.stringify({mode,mapType,boss:boss.mesh.position.toArray(),projected:boss.mesh.position.clone().project(game.camera).toArray(),camera:game.camera.position.toArray(),bars:[...document.querySelectorAll('[data-patch14-boss-type="bossE"]')].map(b=>b.style.display)}));
        const hp=boss.hp;
        // Use the real ray/hit path at the current boss pose.
        let clearShot=false,rayHit,blocker,origin;
        for(let attempt=0;attempt<80&&!clearShot;attempt++){
          origin=game.camera.position.clone();
          const candidates=[boss.boundingSphere.center,...boss.flyingWing.airframe.rotors.map(r=>r.getWorldPosition(boss.mesh.position.clone()))];
          for(const point of candidates){
            game.player.raycaster.set(origin,point.clone().sub(origin).normalize());
            rayHit=manager.raycastEnemy(game.player.raycaster);blocker=game.stage.raycastBuilding(game.player.raycaster);
            if(rayHit?.enemy===boss&&(!blocker||blocker.distance>rayHit.distance)){clearShot=true;break;}
          }
          if(!clearShot)game._update(.05);
        }
        ensure(clearShot,'No clear firing line to Boss E on the chase route');
        const flights=manager.enemyProjectiles;manager.enemyProjectiles=[];
        game._handleShoot();manager.enemyProjectiles=flights;
        ensure(boss.hp<hp,'Player gun did not hit Boss E: '+JSON.stringify({mode,mapType,rayType:rayHit?.enemy.type,distance:rayHit?.distance,blocker:blocker?.distance,boss:boss.mesh.position.toArray(),camera:origin.toArray(),hp,after:boss.hp}));
        game._pauseGame();const angle=boss.flyingWing.airframe.rotors[0].rotation.y,dronePoint=drones[0].mesh.position.clone(),remaining=boss.droneBurstRemaining;game._animate();
        ensure(boss.flyingWing.airframe.rotors[0].rotation.y===angle&&drones[0].mesh.position.equals(dronePoint)&&boss.droneBurstRemaining===remaining,'Pause advanced drone attack');
        game._resumeGame();game.input.isShooting=false;
        return {mapType,mode,types:living.map(e=>e.type),shots,liveDrones:drones.length,instancedMeshes:swarm.children.length,closedLaunches,gunHit:true,hpBar:true,pause:true};
      },{mode,mapType});
      if(mode==='single-e')await page.screenshot({path:path.join(output,`boss-e-drone-drop-${mapType}.png`)});
      const burst=await page.evaluate(()=>{
        const game=window.game;game.input.isShooting=false;
        const before=game.enemyManager.enemyProjectiles.length;
        for(let i=0;i<65;i++)game._update(.05);
        return {before,after:game.enemyManager.enemyProjectiles.length,bossAlive:game.enemyManager.enemies.some(e=>e.type==='bossE'&&e.alive)};
      });assert(burst.bossAlive);
      const death=await page.evaluate(()=>{
        const game=window.game,bosses=game.enemyManager.enemies.filter(e=>e.alive);
        for(const boss of bosses)boss.takeDamage(boss.hp);
        const removed=game.enemyManager.getDestroyedStats().bossE;
        game._animate();
        for(let i=0;i<100;i++)game.enemyManager.update(.05,game.player.mesh.position,game.camera);
        const cleared=game.player.isFinished();game._restartGame();
        return {removed,cleared,projectiles:game.enemyManager.enemyProjectiles.length,hpBars:document.querySelectorAll('[data-patch14-boss-type="bossE"]').length,swarmRemoved:!game.scene.getObjectByName('enemy-micro-drone-swarm')};
      });
      assert(death.cleared);assert.equal(death.removed,mode==='double-e'?2:1);assert.equal(death.projectiles,0);assert.equal(death.hpBars,0);
      assert(death.swarmRemoved);
      reports.push({...report,...death});
      await page.waitForFunction(()=>!document.querySelector('[data-patch13-boss="single-e"]').disabled,{timeout:120000,polling:100});
    }
  }
  assert.deepEqual(errors,[]);await writeFile(path.join(output,'verification.json'),JSON.stringify({url,reports,errors},null,2));
  console.log(`PASS: ${reports.length} Boss E battles on built JSON/GLB game; EASY default, mass drone drop, two-mesh rendering, gun hit, HP bar, pause, victory and swarm cleanup.`);
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
