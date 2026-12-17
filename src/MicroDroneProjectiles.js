import * as THREE from 'three';
import { createMicroDroneInstances, getMicroDroneAssets } from '../make_quadrotor_glb/micro_drone.js';
import { registerEnemyProjectileType } from './EnemyProjectileTypes.js';

export const MICRO_DRONE_TYPE = 'micro-drone';
export const MAX_ACTIVE_MICRO_DRONES = 128;
const batches = new WeakMap();
const aim = new THREE.Vector3();

registerEnemyProjectileType(MICRO_DRONE_TYPE, {
  homing: false, hitRadius: 0.825, lifetime: 14, scale: 2.25,
  createMesh() {
    // The invisible proxy keeps the existing hit/cleanup contract. Only the
    // shared two-mesh instance batch is rendered, regardless of drone count.
    const proxy = new THREE.Mesh(getMicroDroneAssets().staticGeometry, new THREE.MeshBasicMaterial());
    proxy.visible = false; return proxy;
  },
  configureProjectile(projectile, { attack, manager }) {
    projectile.mesh.name = 'micro-drone-projectile';
    projectile.microDrone = { speed: attack.speed, dropDuration: 0.7, phase: 'drop', stage: attack.stage };
    projectile.velocity.copy(attack.launchVelocity ?? new THREE.Vector3(0,-4,0));
    projectile.mesh.quaternion.identity();
    ensureBatch(manager);
  },
});

function ensureBatch(manager) {
  let batch = batches.get(manager);
  if (!batch) {
    batch = createMicroDroneInstances(MAX_ACTIVE_MICRO_DRONES);
    batch.hulls.material.color.setHex(0xffffff);
    batch.hulls.material.name = 'Suicide_Drone_White';
    batch.group.name = 'enemy-micro-drone-swarm';
    batch.hulls.count = 0; batch.props.count = 0;
    manager.scene.add(batch.group); batches.set(manager,batch);
  }
  return batch;
}

export function canSpawnMicroDrone(projectiles) {
  let count = 0;
  for (const projectile of projectiles) if (projectile.microDrone && ++count >= MAX_ACTIVE_MICRO_DRONES) return false;
  return true;
}

export function updateMicroDrone(projectile, dt, playerPosition, manager) {
  const drone = projectile.microDrone;
  if (!(dt > 0)) return false;
  if (projectile.elapsed < drone.dropDuration) {
    projectile.velocity.y -= 5 * dt;
  } else if (playerPosition && !projectile.patch11?.departed) {
    drone.phase = 'attack';
    aim.subVectors(playerPosition, projectile.mesh.position);
    if (aim.lengthSq() > 1e-8) {
      aim.normalize().multiplyScalar(drone.speed);
      projectile.velocity.lerp(aim, 1-Math.exp(-12*dt));
      if (projectile.velocity.lengthSq() > 1e-8) projectile.velocity.setLength(drone.speed);
    }
  }
  projectile.mesh.position.addScaledVector(projectile.velocity,dt);
  projectile.elapsed += dt;
  const heading = Math.atan2(-projectile.velocity.x,-projectile.velocity.z);
  // Keep the quadrotor level enough to recognize the four guard rings.
  projectile.mesh.rotation.set(drone.phase==='attack'?0.16:0,heading,0);
  const floor = manager.stageConfig.groundLevel ?? 0;
  return projectile.mesh.position.y < floor+0.15 ||
    (drone.stage?.hasClearSpawnLine && !drone.stage.hasClearSpawnLine(projectile.patch11?.previous ?? projectile.previous ?? projectile.mesh.position,projectile.mesh.position));
}

export function syncMicroDroneInstances(manager) {
  const batch = batches.get(manager); if (!batch) return;
  let count = 0;
  for (const projectile of manager.enemyProjectiles) {
    if (!projectile.microDrone || count >= MAX_ACTIVE_MICRO_DRONES) continue;
    batch.setPose(count++,projectile.mesh.position,projectile.mesh.quaternion,projectile.elapsed*50,projectile.mesh.scale.x);
  }
  batch.hulls.count = count; batch.props.count = count*4;
}

export function disposeMicroDroneInstances(manager) {
  const batch = batches.get(manager); if (!batch) return;
  batch.group.removeFromParent(); batch.dispose(); batches.delete(manager);
}
