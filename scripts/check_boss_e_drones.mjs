import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Enemy } from '../src/Enemy.js';
import { EnemyManager } from '../src/EnemyManager.js';
import { MAX_ACTIVE_MICRO_DRONES } from '../src/MicroDroneProjectiles.js';
globalThis.window={location:{search:'?test'}};
await import('../src/Patch11.js');
const {setHighSpeedFireMode,getHighSpeedFireState}=await import('../src/Patch22.js');
const scene=new THREE.Scene(),stage={groundLevel:0,engagements:[],routeEnemies:[]};
const manager=new EnemyManager(scene,stage),boss=new Enemy(scene,'bossE',new THREE.Vector3(0,26,30),'easy',stage);
const target=new THREE.Vector3(0,8,0);
boss.attackTimer=0;assert.equal(boss.update(.01,target),null,'Closed hatch must not launch drones');
setHighSpeedFireMode(boss,'only'); // Even an explicit fast-fire mode must not convert Boss E drones.
let launches=0;
for(let frame=0;frame<20&&!launches;frame++){
  const attack=boss.update(.05,target);
  if(!attack)continue;
  assert(attack.shots.length>=3&&attack.shots.length<=8,'Each drop must contain 3-8 drones in one frame');
  for(const shot of attack.shots){
    assert.equal(shot.weaponId,'droneBay');assert.equal(shot.projectileType,'micro-drone');
    assert(boss.hatchOpenAmount>=.9);assert(shot.launchVelocity.y<0);
    manager._createProjectile(shot);launches++;
  }
}
assert(launches>=3&&launches<=8);assert.equal(getHighSpeedFireState(boss).pending,0);
assert.equal(boss.droneBurstRemaining,0);
const drones=manager.enemyProjectiles.filter(p=>p.microDrone);assert.equal(drones.length,launches);
manager.update(.05,target);const first=drones[0],dropY=first.mesh.position.y;
manager.update(.05,target);assert(first.mesh.position.y<dropY);assert.equal(first.microDrone.phase,'drop');
for(let i=0;i<20;i++)manager.update(.05,target);assert.equal(first.microDrone.phase,'attack');
const distance=first.mesh.position.distanceTo(target);for(let i=0;i<4;i++)manager.update(.05,target);
assert(first.mesh.position.distanceTo(target)<distance,'Drone must pursue during moving boss chase');
assert.equal(first.mesh.scale.x,2.25);
const chaseScene=new THREE.Scene(),chaseManager=new EnemyManager(chaseScene,stage);
chaseManager._createProjectile(boss._createBossEWeaponAttack(boss.bossEWeapons[0],target));
let hits=0;
for(let i=0;i<200&&!hits;i++){const movingTarget=target.clone().add(new THREE.Vector3(i*.25,0,0));chaseManager.update(.05,movingTarget);hits+=chaseManager.checkPlayerHit(movingTarget);}
assert.equal(hits,1,'Drone must hit a moving player through pursuit');chaseManager.dispose();
const paused=first.mesh.position.clone(),elapsed=first.elapsed;manager.update(0,target);
assert(first.mesh.position.equals(paused));assert.equal(first.elapsed,elapsed);
const batch=scene.getObjectByName('enemy-micro-drone-swarm');assert.equal(batch.children.length,2);
assert.equal(batch.children[0].material.color.getHex(),0xffffff);
assert.equal(batch.children[1].material.color.getHex(),0xffffff);
assert.equal(batch.children[0].count,launches);assert.equal(batch.children[1].count,launches*4);
const ray=new THREE.Raycaster(first.mesh.position.clone().add(new THREE.Vector3(0,0,2)),new THREE.Vector3(0,0,-1));
const beforeIntercept=manager.enemyProjectiles.length;assert(manager.raycastProjectile(ray));assert.equal(manager.enemyProjectiles.length,beforeIntercept-1);
const victim=manager.enemyProjectiles.find(p=>p.microDrone);victim.mesh.position.copy(target);victim.patch11.previous.copy(target);
assert.equal(manager.checkPlayerHit(target),1,JSON.stringify({data:victim.patch11,owner:victim.ownerEncounter,completed:[...manager.completedEncounters],position:victim.mesh.position.toArray(),target:target.toArray()}));assert(!manager.enemyProjectiles.includes(victim));
const bayWeapon=boss.bossEWeapons.find(w=>w.id==='droneBay');
for(let i=0;i<200;i++)manager._createProjectile(boss._createBossEWeaponAttack(bayWeapon,target));
assert.equal(manager.enemyProjectiles.filter(p=>p.microDrone).length,MAX_ACTIVE_MICRO_DRONES,'Swarm must remain bounded');
manager.reset();assert(!scene.getObjectByName('enemy-micro-drone-swarm'));assert.equal(manager.enemyProjectiles.length,0);
boss.droneBurstRemaining=10;boss.takeDamage(boss.hp);assert.equal(boss.droneBurstRemaining,0);
const originalRandom=Math.random;
try{
  const counts=[];
  for(let n=0;n<6;n++){
    Math.random=()=> (n+.5)/6;
    boss.alive=true;boss.isPassive=false;boss.hatchOpenAmount=1;boss.attackTimer=0;
    const attack=boss.update(.01,target);counts.push(attack.shots.length);
  }
  assert.deepEqual(counts,[3,4,5,6,7,8],'Every count in the random range must be selectable');
}finally{Math.random=originalRandom;}
boss.dispose();manager.dispose();
console.log('PASS: Boss E simultaneous 3-8-drone drop with Patch22 enabled, hatch gating, drop/pursuit, instancing, pause, interception, self-destruction hit, 128 cap, death cancellation and reset.');
