import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Enemy } from '../src/Enemy.js';
import { EnemyManager } from '../src/EnemyManager.js';
import { CONFIG } from '../src/config.js';
import { registerEnemyProjectileType } from '../src/EnemyProjectileTypes.js';

globalThis.window = { location: { search: '?test' } };
await import('../src/Patch1.js');
const { getPatch8WreckStats } = await import('../src/Patch8.js');
await import('../src/Patch11.js');
await import('../src/Patch12.js');
await import('../src/Patch14.js');
const stage = { groundLevel: 7, engagements: [], routeEnemies: [] };
const scene = new THREE.Scene(), manager = new EnemyManager(scene, stage);
manager.reset();manager.activeRequireClear = true;
const boss = new Enemy(scene, 'bossD', new THREE.Vector3(0, 99, 0), 'hard', stage);
const player = new THREE.Vector3(0, 11, 40);
boss.encounterIndex = -1;boss.onDestroyed = enemy => manager.recordDestroyed(enemy.type);
manager.enemies.push(boss);manager.engagementEnemies.push(boss);
assert.equal(boss.mesh.position.y, 7);
assert.equal(boss.hp, CONFIG.enemy.bossA.hp);
assert.equal(boss.walker.model.legs.length, 4);
assert.equal(boss.weaponController.weapons.size, 7);
assert(manager.bossController.isBossEncounter({ composition: ['bossD'] }));
assert.equal(manager.bossController.getEncounterTimeout({ type: 'bossD' }, 18), null);
const bounds = new THREE.Box3().setFromObject(boss.mesh);
assert(Math.abs(bounds.min.y - 7) < .0001);
assert(boss.boundingSphere.center.y > boss.mesh.position.y + 3);

// Real cooldowns must eventually fire every mount from its own world muzzle.
const ids = new Set();
for (let i = 0; i < 180; i++) {
  const batch = boss.update(.05, player);
  for (const shot of batch?.shots || []) {
    ids.add(shot.weaponId);assert.equal(shot.projectileType, 'existing');
    const weapon = boss.weaponController.weapons.get(shot.weaponId);
    const muzzle = weapon.muzzles[(weapon.tubeIndex - 1) % weapon.muzzles.length];
    assert(shot.origin.distanceTo(muzzle.getWorldPosition(new THREE.Vector3())) < 1e-8);
  }
}
assert.deepEqual([...ids].sort(), Object.keys(CONFIG.enemy.bossD.weapons).sort());

// Configure just one gun, then exercise the manager's real batched spawn path.
registerEnemyProjectileType('boss-d-test', { speedMultiplier: .5, damageMultiplier: 3,
  scale: .5, color: 0x44aa88, homing: false, hitRadius: .8, lifetime: 3 });
boss.setWeaponProjectileType('armLeft', 'boss-d-test');
assert.equal(CONFIG.enemy.bossD.weapons.armLeft.projectileType, 'existing');
assert.throws(() => boss.setWeaponProjectileType('armLeft', 'missing'));
assert.throws(() => boss.setWeaponProjectileType('missing', 'existing'));
for (const weapon of boss.weaponController.weapons.values()) weapon.timer = 0;
manager.update(.01, player);
assert.equal(manager.enemyProjectiles.length, 7);
const custom = manager.enemyProjectiles.find(p => p.weaponId === 'armLeft');
assert.equal(custom.projectileType, 'boss-d-test');assert.equal(custom.damage, 3);
assert(Math.abs(custom.velocity.length() - 19 * .6 * .5) < 1e-8);
assert.equal(custom.mesh.scale.x, .5);assert.equal(custom.mesh.material.color.getHex(), 0x44aa88);
assert.equal(custom.patch11.seeking, false);assert.equal(custom.patch11.lifetime, 3);
assert(manager.enemyProjectiles.filter(p => p !== custom).every(p => p.projectileType === 'existing' && p.damage === 1));
assert(manager.enemyProjectiles.every(p => p.sourceEnemyType === 'bossD'));

const timers = () => [...boss.weaponController.weapons.values()].map(w => w.timer);
const pose = () => boss.walker.model.legs.map(l => [l.root.rotation.y, l.upper.rotation.z, l.lower.rotation.z, l.ankle.rotation.z]);
const pauseTimers = timers(), pausePose = pose(), pauseBullets = manager.enemyProjectiles.length;
manager.update(0, player);
assert.deepEqual(timers(), pauseTimers);assert.deepEqual(pose(), pausePose);assert.equal(manager.enemyProjectiles.length, pauseBullets);

const oldWalkTime = boss.walker.walkTime;
boss.mesh.position.x += 1.4;boss.update(.05, player);
assert(Math.abs(boss.walker.walkTime - oldWalkTime - 1.4 / (8 * .42)) < 1e-8);
boss.mesh.updateMatrixWorld(true);
const feet = boss.walker.model.legs.map(l => l.contact.getWorldPosition(new THREE.Vector3()).y);
assert(feet.every(y => y >= 7 - .0001));assert(feet.filter(y => Math.abs(y - 7) < .0001).length >= 3);
const stationaryTime = boss.walker.walkTime;boss.update(.05, player);assert.equal(boss.walker.walkTime, stationaryTime);

// Endpoint acceleration scales all independent cooldowns, not just one gun.
const beforeRage = timers();boss.attackInterval *= .25;boss.update(.001, player);
assert(timers().every((timer, i) => Math.abs(timer - (beforeRage[i] * .25 - .001)) < .0001));
const other = new Enemy(scene, 'bossD', new THREE.Vector3(25, 7, 0), 'hell', stage);
assert.equal(other.hp, CONFIG.enemy.bossA.hp * 2);assert.equal(other.weaponController.weapons.get('armLeft').config.projectileType, 'existing');
other.dispose();

const materials = new Set(), geometries = new Set();let releasedMaterials = 0, releasedGeometries = 0;
boss.mesh.traverse(o => { if (o.isMesh) { materials.add(o.material);geometries.add(o.geometry); } });
for (const material of materials) material.addEventListener('dispose', () => releasedMaterials++);
for (const geometry of geometries) geometry.addEventListener('dispose', () => releasedGeometries++);
const emissive = [...materials].map(m => m.emissive.getHex());
assert.equal(boss.takeDamage(25), 0);assert.deepEqual([...materials].map(m => m.emissive.getHex()), emissive);
assert.equal(boss.takeDamage(99999), 2000);
assert.equal(boss.mesh.userData.patch8WreckType, 'bossD');assert.equal(boss.walker, null);assert.equal(boss.weaponController, null);
assert.equal(releasedMaterials, materials.size);assert.equal(releasedGeometries, geometries.size);
assert.equal(manager.getDestroyedStats().bossD, 1);assert.equal(manager.getDestroyedStats().total, 1);
assert.equal(boss.takeDamage(100), 0);assert.equal(manager.getDestroyedStats().bossD, 1);
manager.update(4.1, player);manager.update(.01, player);
assert.equal(manager.enemies.length, 0);assert.equal(getPatch8WreckStats(scene).active, 0);
manager.reset();
console.log(JSON.stringify({ boss: 'bossD', weapons: [...ids], groundContact: true,
  ownWorldMuzzles: true, independentAssignment: true, batchSpawn: true, pause: true,
  distanceDrivenWalk: true, endpointCooldowns: true, hpAndWreckAndScore: true,
  materialDisposals: releasedMaterials, geometryDisposals: releasedGeometries }, null, 2));
