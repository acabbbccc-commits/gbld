import * as THREE from 'three';
import { CONFIG } from './config.js';
import { getEnemyProjectileType } from './EnemyProjectileTypes.js';

export class BossDWeaponController {
  constructor(enemy, walker) {
    this.enemy = enemy;
    this.walker = walker;
    this.intervalScale = null;
    this.weapons = new Map();
    for (const [id, config] of Object.entries(CONFIG.enemy.bossD.weapons)) {
      const mount = walker.model.weapons.find(weapon => weapon.name === config.mount);
      if (!mount) throw new Error(`Boss D weapon has no mount: ${id}`);
      const muzzles = [];
      const add = (parent, x, y, z) => {
        const muzzle = new THREE.Object3D();muzzle.name = 'BossD_Muzzle_' + id + '_' + muzzles.length;
        muzzle.position.set(x, y, z);parent.add(muzzle);muzzles.push(muzzle);
      };
      if (mount.spin) {
        add(mount.spin, 0, 0, id === 'centralGatling' ? -1.015 : -1.615);
      } else {
        const top = id.startsWith('topPod');
        const width = (top ? 1.44 : 1.56) * .85, height = (top ? .37 : .52) * .82;
        for (const rack of top ? [[.36, -.55], [.89, -.44]] : [[0, -.465]]) {
          for (let row = 0; row < 2; row++) for (let col = 0; col < 4; col++) {
            add(mount.pitch, (col - 1.5) * width / 4, rack[0] + (row - .5) * height / 2, rack[1]);
          }
        }
      }
      this.weapons.set(id, { id, config: { ...config }, mount, muzzles, tubeIndex: 0, timer: config.initialDelay });
    }
    walker.group.userData.muzzles = [...this.weapons.values()].flatMap(weapon => weapon.muzzles);
  }

  setProjectileType(id, type) {
    const weapon = this.weapons.get(id);
    if (!weapon) throw new Error(`Unknown Boss D weapon: ${id}`);
    getEnemyProjectileType(type);
    weapon.config.projectileType = type;
  }

  update(dt, target) {
    const enemy = this.enemy;
    if (!(dt > 0) || !target || !enemy.alive || enemy.isPassive || enemy.markedForRemoval) return null;
    const scale = enemy.attackInterval / CONFIG.enemy.bossD.attackInterval;
    if (scale !== this.intervalScale) {
      for (const weapon of this.weapons.values()) weapon.timer *= this.intervalScale === null ? scale : scale / this.intervalScale;
      this.intervalScale = scale;
    }
    const shots = [];
    enemy.mesh.updateMatrixWorld(true);
    for (const weapon of this.weapons.values()) {
      if (weapon.config.enabled === false) continue;
      weapon.timer -= dt;
      if (weapon.timer > 0) continue;
      weapon.timer = weapon.config.fireInterval * scale;
      const muzzle = weapon.muzzles[weapon.tubeIndex++ % weapon.muzzles.length];
      shots.push({ origin: muzzle.getWorldPosition(new THREE.Vector3()), target: target.clone(),
        speed: enemy.projectileSpeed, damage: enemy.damage, weaponId: weapon.id,
        projectileType: weapon.config.projectileType, sourceEnemyType: 'bossD' });
      if (weapon.mount.spin) weapon.mount.spinRemaining = .4;
    }
    enemy.attackTimer = Math.min(...[...this.weapons.values()].filter(w => w.config.enabled !== false).map(w => w.timer));
    enemy.attackWarning = enemy.attackTimer < .6;
    // Keep the existing single-shot shape for wrappers, with an explicit batch
    // for frames when more than one independent weapon is ready.
    return shots.length ? { ...shots[0], shots } : null;
  }
}
