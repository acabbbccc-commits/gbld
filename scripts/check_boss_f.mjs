import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CONFIG } from '../src/config.js';
import { Enemy } from '../src/Enemy.js';
import { EnemyManager } from '../src/EnemyManager.js';
import { registerEnemyProjectileType } from '../src/EnemyProjectileTypes.js';
import { BossFDragonflyFlight } from '../src/BossFModel.js';

const flight=new BossFDragonflyFlight(CONFIG.enemy.bossF.dragonflyFlight),flightPhases=new Set();
let flightProgress=.05,hoverFrames=0,diveMinimum=0,maxFlightSpeed=0;
for(let i=0;i<260;i++){
  const previous=flightProgress;flightProgress=flight.advance(.025,{progress:flightProgress,length:1000,baseSpeed:20});
  flightPhases.add(flight.phase);diveMinimum=Math.min(diveMinimum,flight.heightOffset);maxFlightSpeed=Math.max(maxFlightSpeed,flight.actualSpeed);
  assert(flightProgress>=previous&&flightProgress<=1);
  if(flight.phase==='hover'){assert(Math.abs(flightProgress-previous)<1e-12);hoverFrames++;}
}
assert.deepEqual([...flightPhases],['cruise','brake','hover','descent','dash']);assert(hoverFrames>=40);assert(diveMinimum< -3.9);assert(maxFlightSpeed>60);
const frozen={elapsed:flight.elapsed,progress:flight.progress,height:flight.heightOffset};flight.advance(0,{progress:flightProgress,length:1000,baseSpeed:20});
assert.deepEqual({elapsed:flight.elapsed,progress:flight.progress,height:flight.heightOffset},frozen);
const bounded=new BossFDragonflyFlight();let nominal=.2;
for(let i=0;i<180;i++){nominal+=.001;bounded.advance(.05,{progress:nominal,length:1000,baseSpeed:20,minProgress:nominal-.006,maxProgress:nominal+.006});assert(Math.abs(bounded.progress-nominal)<=.006+1e-9);}
const end=new BossFDragonflyFlight();end.advance(3,{progress:.999,length:100,baseSpeed:20});assert.equal(end.progress,1);assert.equal(end.phase,'endpoint');assert.equal(end.heightOffset,0);
const disabled=new BossFDragonflyFlight({enabled:false});assert(Math.abs(disabled.advance(1,{progress:.1,length:1000,baseSpeed:20})-.12)<1e-12);assert.equal(disabled.heightOffset,0);
globalThis.window = { location: { search: '?test' } };
await import('../src/Patch8.js');
await import('../src/Patch11.js');
await import('../src/Patch12.js');
const scene = new THREE.Scene(), config = { groundLevel: 0, engagements: [{ type: 'bossF' }], routeEnemies: [] };
const manager = new EnemyManager(scene, config);manager.reset();
const boss = new Enemy(scene, 'bossF', new THREE.Vector3(0,26,0), 'hard', config);
boss.routeControlled = true;boss.encounterIndex = 0;boss.onDestroyed = e => manager.recordDestroyed(e.type);
manager.enemies.push(boss);manager.engagementEnemies.push(boss);manager.encounterIndex = 0;manager.activeRequireClear = true;manager.bossController.enemy = boss;
const player = new THREE.Vector3(0,4,-36), shots = [];
let renderedParts = 0;boss.mesh.traverse(o => { if (o.isMesh) renderedParts++; });
assert(renderedParts < 30, 'Game model must batch static and moving geometry');
assert.equal(boss.maxHp, CONFIG.enemy.bossA.hp);
assert(manager.bossController.isBossEncounter({composition:['bossF']}));
assert.equal(manager.bossController.getEncounterTimeout({type:'bossF'},18),null);
for (let i=0;i<650;i++) {
  const attack = boss.update(.05,player);
  if (!attack) continue;
  assert(attack.origin.toArray().every(Number.isFinite));
  if (Object.hasOwn(boss.bossFModel.openings,attack.weaponId)) assert(boss.bossFModel.openings[attack.weaponId]>=.85, 'Hatch must open before firing');
  const index=boss.bossFMuzzleIndexes[attack.weaponId]-1,muzzles=boss.bossFModel.muzzles[attack.weaponId];
  assert(attack.origin.distanceTo(muzzles[index%muzzles.length].getWorldPosition(new THREE.Vector3()))<1e-8);
  assert.equal(attack.projectileType,'existing');shots.push(attack);
}
assert.deepEqual([...new Set(shots.map(a=>a.weaponId))],CONFIG.enemy.bossF.weapons.map(w=>w.id));
const customGeometry = new THREE.BoxGeometry(.3,.3,.8);
registerEnemyProjectileType('boss-f-test-laser', { homing:false, speedMultiplier:2, hitRadius:.9, lifetime:3,
  createMesh:()=>new THREE.Mesh(customGeometry,new THREE.MeshBasicMaterial({color:0x00ff00})) });
boss.setWeaponProjectile('laser','boss-f-test-laser');
assert.equal(CONFIG.enemy.bossF.weapons.find(w=>w.id==='laser').projectileType,'existing','Per-instance assignment must not modify defaults');
assert.throws(()=>boss.setWeaponProjectile('leftCannon','missing-type'));
assert.throws(()=>boss.setWeaponProjectile('missing-weapon','existing'));
const other=new Enemy(scene,'bossF',new THREE.Vector3(25,26,0),'hell',config);
assert.equal(other.hp,CONFIG.enemy.bossA.hp*2);assert.equal(other.bossFWeapons.find(w=>w.id==='laser').projectileType,'existing');
let assigned;
for(let i=0;i<220&&!assigned;i++){const attack=boss.update(.05,player);if(attack?.weaponId==='laser')assigned=attack;}
assert(assigned);manager._createProjectile({...assigned,encounterIndex:0});
boss.attackTimer=0;const shotIndex=boss.bossShotIndex;
assert.equal(boss.update(0,player),null);assert.equal(boss.bossShotIndex,shotIndex,'Paused frames must not emit shots');
const laser=manager.enemyProjectiles.at(-1);
assert.equal(laser.projectileType,'boss-f-test-laser');assert.equal(laser.weaponId,'laser');assert.equal(laser.mesh.material.color.getHex(),0x00ff00);
assert.equal(laser.patch11.seeking,false);assert.equal(laser.patch11.lifetime,3);assert(Math.abs(laser.velocity.length()-assigned.speed*.6*2)<1e-8);
manager._createProjectile({...shots[0],encounterIndex:0});assert.equal(manager.enemyProjectiles.at(-1).mesh.name,'patch11-enemy-projectile');
boss.takeDamage(boss.hp);assert.equal(manager.getDestroyedStats().bossF,1);assert.equal(boss.mesh.userData.patch8WreckType,'bossF');
assert.equal(boss.update(.05,player),null);
other.dispose();manager.reset();assert.equal(manager.enemyProjectiles.length,0);customGeometry.dispose();
console.log(JSON.stringify({renderedParts,flightPhases:[...flightPhases],hoverFrames,diveMinimum,maxFlightSpeed,flightPauseAndBounds:true,weapons:[...new Set(shots.map(a=>a.weaponId))],hatchesBeforeFire:true,worldMuzzles:true,independentBulletAssignment:true,customBulletModelAndFlight:true,hpAndWreck:true},null,2));
