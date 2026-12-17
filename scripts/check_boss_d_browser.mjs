import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
import puppeteer from 'puppeteer';

const output = new URL('../artifacts/boss-d/', import.meta.url);
await mkdir(output, {recursive:true});
const fixture = JSON.parse(await readFile(new URL('../shibuya_panels.json', import.meta.url), 'utf8'));
fixture.buildings = fixture.buildings.slice(0,1);
fixture.appearance.images = fixture.appearance.images.map(() => 'data:image/svg+xml;base64,' +
  Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="100%" height="100%" fill="gray"/></svg>').toString('base64'));
const route = {stageId:'shibuya',routes:[{id:'boss-d-verification',name:'Boss D verification',
  pathPoints:[[0,4,0],[0,4,180],[100,4,280],[200,4,280]],
  bossRoute:{pathPoints:[[200,4,280],[200,4,400],[180,4,520]]},
  useDefaultEngagements:false,engagementStops:[],routeEnemies:[],railSpeed:14}]};
const server = await createServer({configFile:false,optimizeDeps:{entries:['src/main.js']},
  server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
await server.listen();let browser;
try {
  browser = await puppeteer.launch({headless:true,args:['--enable-unsafe-swiftshader']});
  const page = await browser.newPage(), errors = [];
  page.on('pageerror',e => errors.push(e.message));
  await page.setViewport({width:1440,height:1000});
  await page.evaluateOnNewDocument(() => {window.requestAnimationFrame=()=>0;});
  await page.setRequestInterception(true);
  page.on('request',request => {
    const path = new URL(request.url()).pathname;
    if (path === '/shibuya_panels.json') request.respond({contentType:'application/json',body:JSON.stringify(fixture)});
    else if (['/route_shibuya.json','/route.json'].includes(path)) request.respond({contentType:'application/json',body:JSON.stringify(route)});
    else if (['/route_shinjuku.json','/daiba_route.json'].includes(path)) request.respond({status:404,body:''});
    else request.continue();
  });
  await page.goto(server.resolvedUrls.local[0]+'?test',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(() => window.game && !document.querySelector('[data-difficulty="easy"]').disabled,{timeout:120000});
  assert.equal(await page.$$eval('[data-patch13-boss="single-d"]',nodes=>nodes.length),1);
  assert.equal(await page.$$eval('[data-patch13-boss="single-f"]',nodes=>nodes.length),1);
  await page.click('[data-patch13-boss="single-d"]');
  await page.mouse.move(720,500);
  const report = await page.evaluate(async () => {
    const game = window.game, T = await import('/node_modules/three/build/three.module.js');
    const ensure = (condition,message) => {if(!condition)throw new Error(message);};
    const boss = game.enemyManager.bossController.enemy;
    ensure(boss?.type === 'bossD','D button must spawn the walker');
    ensure(boss.walker.model.legs.length === 4 && boss.weaponController.weapons.size === 7,'D rig');
    const seen = new Set();const start = boss.mesh.position.clone(), initialCycle = boss.walker.walkTime;
    for(let i=0;i<180;i++) {
      game._update(.05);
      for(const p of game.enemyManager.enemyProjectiles) if(p.sourceEnemyType==='bossD')seen.add(p.weaponId);
    }
    ensure(seen.size===7,'All seven weapons must shoot in the game: '+[...seen]);
    ensure(boss.mesh.position.distanceTo(start)>20 && boss.walker.walkTime>initialCycle,'D follows the chase rail with walking feet');
    ensure(boss.mesh.position.y===game.stageConfig.groundLevel,'D remains on the ground');
    game._animate();
    const bar=document.querySelector('[data-patch14-boss-type="bossD"]');
    ensure(bar && bar.style.display!=='none','D HP bar visible in the normal camera '+JSON.stringify({state:game.state,bar:bar?.outerHTML,boss:boss.mesh.position.toArray(),player:game.player.mesh.position.toArray(),camera:game.camera.position.toArray(),direction:game.camera.getWorldDirection(new T.Vector3()).toArray()}));
    const center = new T.Box3().setFromObject(boss.mesh).getCenter(new T.Vector3()).project(game.camera);
    ensure(Math.abs(center.x)<1&&Math.abs(center.y)<1&&center.z>-1&&center.z<1,'D in normal camera '+center.toArray());
    const positions=game.enemyManager.enemyProjectiles.map(p=>p.mesh.position.toArray());
    const timers=[...boss.weaponController.weapons.values()].map(w=>w.timer),cycle=boss.walker.walkTime;
    game.player.update(0,game.input,game.effects,game.stage,game.stageConfig.railSpeed);
    game.enemyManager.update(0,game.player.mesh.position,game.camera);
    ensure(JSON.stringify(positions)===JSON.stringify(game.enemyManager.enemyProjectiles.map(p=>p.mesh.position.toArray())),'Zero delta freezes bullets');
    ensure(JSON.stringify(timers)===JSON.stringify([...boss.weaponController.weapons.values()].map(w=>w.timer))&&cycle===boss.walker.walkTime,'Zero delta freezes weapons and gait');
    game.renderer.render(game.scene,game.camera);
    return {type:boss.type,weapons:[...seen],worldPosition:boss.mesh.position.toArray(),normalCameraVisible:true,
      chaseTravel:boss.mesh.position.distanceTo(start),walkCycle:boss.walker.walkTime*.42,pause:true};
  });
  await page.screenshot({path:fileURLToPath(new URL('boss-d-in-game.png',output))});
  const modes = await page.evaluate(() => {
    const game = window.game, reports=[];
    for(const mode of ['double-d','pair-ad','single-f','single-c']) {
      game._restartGame();game._startGame('easy',{startAtBoss:'final',bossBattle:mode});game._update(.05);
      reports.push({mode,types:game.enemyManager.engagementEnemies.map(e=>e.type)});
      if(mode==='double-d') {
        const bosses=game.enemyManager.engagementEnemies;
        bosses[0].takeDamage(bosses[0].hp);
        if(game.player.isFinished())throw new Error('Double D ends only after both bosses are destroyed');
        game._update(.05);
        if(!bosses[1].alive || !bosses[1].walker)throw new Error('Surviving D must retain its rig');
        bosses[1].takeDamage(bosses[1].hp);
        if(!game.player.isFinished())throw new Error('Double D completion');
        if(game.enemyManager.getDestroyedStats().bossD!==2)throw new Error('D kill statistics');
      }
    }
    for(const difficulty of ['easy','hard','hell']) {
      game._restartGame();game._startGame(difficulty);game.player.railProgress=1;
      game.enemyManager.checkSpawns(1,game.stage,game.player.mesh.position);
      if(game.enemyManager.engagementEnemies.length!==1 || game.enemyManager.bossController.enemy?.type!=='bossF') {
        throw new Error('Normal final boss must remain F: '+difficulty);
      }
    }
    game._restartGame();game._startGame('easy',{startAtBoss:'final',bossBattle:'single-d'});
    game._update(.05);game._animate();game.renderer.render(game.scene,game.camera);
    return reports;
  });
  assert.deepEqual(modes.map(m=>m.types),[['bossD','bossD'],['bossA','bossD'],['bossF'],['bossC']]);
  assert.deepEqual(errors,[]);
  await writeFile(new URL('verification.json',output),JSON.stringify({report,modes,normalFinalBoss:'bossF',errors},null,2));
  console.log(JSON.stringify({report,modes,normalFinalBoss:'bossF',errors},null,2));
} catch(error) {
  const page=(await browser?.pages())?.at(-1);
  if(page)await page.screenshot({path:fileURLToPath(new URL('browser-failure.png',output))});
  throw error;
} finally {await browser?.close();await server.close();}
