import * as THREE from 'three';
import { CONFIG } from './config.js';
import { destructionDebrisEnabled } from './StartupMetrics.js';

export class Effects {
  constructor(scene) {
    this.destructionDebrisEnabled = destructionDebrisEnabled;
    this.scene = scene;
    this.tracers = [];
    this.explosions = [];
    this.muzzleFlashes = [];
    // Retain the empty counter for performance-log compatibility.
    this.particles = [];
    this.warningIndicators = [];
    this.pendingEffects = [];
    this.bossDeathExplosionTimer = 0;
    this._explodingBosses = new WeakSet();

    // Camera shake state
    this.shakeOffset = new THREE.Vector3();
    this.shakeIntensity = 0;

    // Hit stop state
    this.hitStopTimer = 0;

    // Reusable geometries
    this._tracerGeo = new THREE.BoxGeometry(0.05, 0.05, CONFIG.weapon.tracerLength);
    this._tracerMat = new THREE.MeshBasicMaterial({ color: 0xffff00 });

    // Muzzle flash
    this._flashGeo = new THREE.PlaneGeometry(CONFIG.effects.muzzleFlashSize, CONFIG.effects.muzzleFlashSize);
    this._flashMat = new THREE.MeshBasicMaterial({
      color: 0xffaa00,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
  }

  static getExplosionMaxRadius(size = 1) {
    return CONFIG.effects.explosionMaxSize * size;
  }

  isHitStopped() {
    return this.hitStopTimer > 0;
  }

  // Trigger camera shake
  triggerShake(intensity) {
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
  }

  // Trigger hit stop
  triggerHitStop() {
    this.hitStopTimer = CONFIG.effects.hitStopDuration;
  }

  // Create muzzle flash at gun position
  createMuzzleFlash(position) {
    const flash = new THREE.Mesh(this._flashGeo, this._flashMat.clone());
    flash.position.copy(position);
    flash.material.opacity = 0.9;
    flash.lookAt(this.scene.getObjectByName('camera_target')?.position || new THREE.Vector3(0, 0, -100));
    this.scene.add(flash);
    this.muzzleFlashes.push({
      mesh: flash,
      lifetime: CONFIG.effects.muzzleFlashDuration,
      elapsed: 0,
    });
  }

  // Create tracer from gun to target
  createTracer(start, end) {
    const tracer = new THREE.Mesh(this._tracerGeo, this._tracerMat.clone());
    const mid = new THREE.Vector3().lerpVectors(start, end, 0.5);
    tracer.position.copy(mid);
    tracer.lookAt(end);
    const dist = start.distanceTo(end);
    tracer.scale.z = dist / CONFIG.weapon.tracerLength;
    this.scene.add(tracer);
    this.tracers.push({
      mesh: tracer,
      lifetime: CONFIG.weapon.tracerLifetime,
      elapsed: 0,
    });
  }

  // Explosion effect when enemy destroyed
  createExplosion(position, size = 1, { destruction = false, simple = false } = {}) {
    const maxSize = Effects.getExplosionMaxRadius(size);

    // Core explosion sphere
    const geo = new THREE.SphereGeometry(1, 8, 8);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xff4400,
      transparent: true,
      opacity: 0.9,
      // Nearby missile impacts can surround the low-flight camera. Render the
      // inside of the blast too, and keep it from hiding other transparent effects.
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const sphere = new THREE.Mesh(geo, mat);
    sphere.position.copy(position);
    if (simple) sphere.scale.setScalar(maxSize);
    this.scene.add(sphere);

    this.explosions.push({
      mesh: sphere,
      maxSize: maxSize,
      simple,
      lifetime: CONFIG.effects.explosionDuration,
      elapsed: 0,
    });

    // Secondary explosions for big enemies
    if (!simple && size > 1.5) {
      this._scheduleEffect(() => {
        const offset = new THREE.Vector3(
          (Math.random() - 0.5) * 3,
          (Math.random() - 0.5) * 3,
          (Math.random() - 0.5) * 3
        );
        this.createExplosion(position.clone().add(offset), size * 0.5, { destruction });
      }, 100);
      this._scheduleEffect(() => {
        const offset = new THREE.Vector3(
          (Math.random() - 0.5) * 4,
          (Math.random() - 0.5) * 4,
          (Math.random() - 0.5) * 4
        );
        this.createExplosion(position.clone().add(offset), size * 0.4, { destruction });
      }, 250);
    }
  }

  createBossDeathExplosions(enemy) {
    if (enemy.alive || !/^boss(?:[A-G])?$/.test(enemy.type) || this._explodingBosses.has(enemy)) return;
    this._explodingBosses.add(enemy);

    // Capture the visual model's center before it is replaced by a wreck.
    const bounds = new THREE.Box3().setFromObject(enemy.mesh);
    const center = bounds.getCenter(new THREE.Vector3());
    const spread = bounds.getSize(new THREE.Vector3()).multiplyScalar(0.4)
      .max(new THREE.Vector3(0.5, 0.5, 0.5));
    // Reuse the rocket's fading sphere in large, medium and small sizes.
    const sizes = [0.6, 0.36, 0.18];
    const count = 24;
    const interval = 90;
    this.bossDeathExplosionTimer = Math.max(this.bossDeathExplosionTimer,
      (count - 1) * interval / 1000 + CONFIG.effects.explosionDuration);
    for (let index = 0; index < count; index++) {
      const scale = sizes[index % sizes.length];
      const position = center.clone().add(new THREE.Vector3(
        (Math.random() * 2 - 1) * spread.x,
        (Math.random() * 2 - 1) * spread.y,
        (Math.random() * 2 - 1) * spread.z
      ));
      const explode = () => this.createExplosion(position, CONFIG.missile.blastEffectSize * scale, { simple: true });
      if (index === 0) explode();
      else this._scheduleEffect(explode, index * interval);
    }
  }

  _scheduleEffect(callback, delay) {
    this.pendingEffects.push({ callback, remaining: delay / 1000 });
  }

  // Warning indicator for incoming enemy attack
  createWarningIndicator(screenPos) {
    // This is handled in UI.js with DOM elements
  }

  // Show hit marker in UI
  showHitMarker(screenX, screenY, damage) {
    const el = document.createElement('div');
    el.className = 'hit-marker';
    el.textContent = damage.toString();
    el.style.left = screenX + 'px';
    el.style.top = screenY + 'px';
    document.body.appendChild(el);
    setTimeout(() => el.remove(), CONFIG.effects.hitMarkerDuration * 1000);
  }

  // Screen flash when player takes damage
  flashDamageScreen() {
    const overlay = document.createElement('div');
    overlay.style.cssText = `
      position: fixed; top: 0; left: 0; width: 100%; height: 100%;
      background: rgba(255,0,0,0.3); z-index: 9; pointer-events: none;
    `;
    document.body.appendChild(overlay);
    setTimeout(() => overlay.remove(), CONFIG.effects.damageFlashDuration * 1000);
  }

  update(dt) {
    this.bossDeathExplosionTimer = Math.max(0, this.bossDeathExplosionTimer - dt);
    for (let i = this.pendingEffects.length - 1; i >= 0; i--) {
      const pending = this.pendingEffects[i];
      pending.remaining -= dt;
      if (pending.remaining <= 0) {
        this.pendingEffects.splice(i, 1);
        pending.callback();
      }
    }

    // Hit stop
    if (this.hitStopTimer > 0) {
      this.hitStopTimer -= dt;
    }

    // Camera shake
    if (this.shakeIntensity > 0.001) {
      this.shakeOffset.set(
        (Math.random() - 0.5) * this.shakeIntensity,
        (Math.random() - 0.5) * this.shakeIntensity,
        (Math.random() - 0.5) * this.shakeIntensity * 0.5
      );
      this.shakeIntensity *= CONFIG.effects.cameraShakeDecay;
    } else {
      this.shakeOffset.set(0, 0, 0);
      this.shakeIntensity = 0;
    }

    // Update tracers
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.elapsed += dt;
      if (t.elapsed >= t.lifetime) {
        this.scene.remove(t.mesh);
        t.mesh.geometry?.dispose?.();
        t.mesh.material?.dispose?.();
        this.tracers.splice(i, 1);
      } else {
        t.mesh.material.opacity = 1 - (t.elapsed / t.lifetime);
      }
    }

    // Update muzzle flashes
    for (let i = this.muzzleFlashes.length - 1; i >= 0; i--) {
      const f = this.muzzleFlashes[i];
      f.elapsed += dt;
      if (f.elapsed >= f.lifetime) {
        this.scene.remove(f.mesh);
        f.mesh.material.dispose();
        this.muzzleFlashes.splice(i, 1);
      } else {
        f.mesh.material.opacity = 1 - (f.elapsed / f.lifetime);
        f.mesh.scale.setScalar(1 + f.elapsed / f.lifetime);
      }
    }

    // Update explosions
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const e = this.explosions[i];
      e.elapsed += dt;
      const progress = e.elapsed / e.lifetime;
      if (progress >= 1) {
        this.scene.remove(e.mesh);
        e.mesh.geometry.dispose();
        e.mesh.material.dispose();
        this.explosions.splice(i, 1);
      } else {
        const scale = e.simple ? e.maxSize : e.maxSize * Math.sin(progress * Math.PI);
        e.mesh.scale.setScalar(scale);
        e.mesh.material.opacity = 1 - progress;
        // Color shift from orange to dark red
        const r = 1;
        const g = 0.3 * (1 - progress);
        const b = 0;
        e.mesh.material.color.setRGB(r, g, b);
      }
    }

  }

  dispose() {
    this.pendingEffects = [];
    this.bossDeathExplosionTimer = 0;
    this._explodingBosses = new WeakSet();
    [...this.tracers, ...this.muzzleFlashes].forEach(item => {
      this.scene.remove(item.mesh);
      item.mesh.material?.dispose?.();
    });
    this.explosions.forEach(e => {
      this.scene.remove(e.mesh);
      e.mesh.geometry.dispose();
      e.mesh.material.dispose();
    });
    this.tracers = [];
    this.muzzleFlashes = [];
    this.explosions = [];
    this.particles = [];
    this.hitStopTimer = 0;
    this.shakeIntensity = 0;
    this.shakeOffset.set(0, 0, 0);
  }
}
