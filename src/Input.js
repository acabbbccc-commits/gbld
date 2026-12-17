import { CONFIG } from './config.js';

export class Input {
  constructor() {
    this.mouseX = window.innerWidth / 2;
    this.mouseY = window.innerHeight / 2;
    this.normalizedX = 0; // -1 to 1
    this.normalizedY = 0; // -1 to 1
    this.smoothX = 0;
    this.smoothY = 0;
    this.isShooting = false;
    this.isPaused = false;
    this.mouseDown = false;
    this.missileRequested = false;
    this.aimKeys = new Set();
    this.keyboardAimSpeed = 1.25;
    this.keyboardAimStep = 0.1;

    this._crosshair = document.getElementById('crosshair');

    window.addEventListener('mousemove', (e) => this._onMouseMove(e));
    window.addEventListener('mousedown', (e) => this._onMouseDown(e));
    window.addEventListener('mouseup', (e) => this._onMouseUp(e));
    window.addEventListener('keydown', (e) => this._onKeyDown(e));
    window.addEventListener('keyup', (e) => this._onKeyUp(e));
    window.addEventListener('blur', () => this.aimKeys.clear());
    window.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  _onMouseMove(e) {
    if (this.isPaused) return;
    this.mouseX = e.clientX;
    this.mouseY = e.clientY;
    this.normalizedX = (e.clientX / window.innerWidth) * 2 - 1;
    this.normalizedY = -(e.clientY / window.innerHeight) * 2 + 1;
  }

  _onMouseDown(e) {
    if (this.isPaused) return;
    if (e.button === 0) {
      this.mouseDown = true;
      this.isShooting = true;
      this.missileRequested = true;
    }
  }

  _onMouseUp(e) {
    if (e.button === 0) {
      this.mouseDown = false;
    }
  }

  _onKeyDown(e) {
    if (this.isPaused) return;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
      e.preventDefault();
      this.aimKeys.add(e.code);
      if (!e.repeat) {
        if (e.code === 'ArrowLeft') this.normalizedX -= this.keyboardAimStep;
        if (e.code === 'ArrowRight') this.normalizedX += this.keyboardAimStep;
        if (e.code === 'ArrowUp') this.normalizedY += this.keyboardAimStep;
        if (e.code === 'ArrowDown') this.normalizedY -= this.keyboardAimStep;
        this.normalizedX = Math.max(-1, Math.min(1, this.normalizedX));
        this.normalizedY = Math.max(-1, Math.min(1, this.normalizedY));
        this._syncAimPosition();
      }
    } else if (e.code === 'Space' || e.code === 'Enter') {
      e.preventDefault();
      if (!e.repeat) this.missileRequested = true;
    }
  }

  _onKeyUp(e) {
    this.aimKeys.delete(e.code);
  }

  startShooting() {
    this.isShooting = true;
  }

  setPaused(paused) {
    this.isPaused = paused;
    if (paused) this.stopShooting();
  }

  stopShooting() {
    this.isShooting = false;
    this.mouseDown = false;
    this.missileRequested = false;
    this.aimKeys.clear();
  }

  update(dt = 0) {
    const aimStep = this.keyboardAimSpeed * dt;
    if (this.aimKeys.has('ArrowLeft')) this.normalizedX -= aimStep;
    if (this.aimKeys.has('ArrowRight')) this.normalizedX += aimStep;
    if (this.aimKeys.has('ArrowUp')) this.normalizedY += aimStep;
    if (this.aimKeys.has('ArrowDown')) this.normalizedY -= aimStep;
    this.normalizedX = Math.max(-1, Math.min(1, this.normalizedX));
    this.normalizedY = Math.max(-1, Math.min(1, this.normalizedY));
    this._syncAimPosition();
    const smoothing = CONFIG.player.aimSmoothing;
    this.smoothX += (this.normalizedX - this.smoothX) * (1 - smoothing);
    this.smoothY += (this.normalizedY - this.smoothY) * (1 - smoothing);

    // Update crosshair position
    if (this._crosshair) {
      this._crosshair.style.left = this.mouseX + 'px';
      this._crosshair.style.top = this.mouseY + 'px';
    }

    // Shooting is enabled once when the game starts and stays enabled.
  }

  consumeMissileRequest() {
    const requested = this.missileRequested;
    this.missileRequested = false;
    return requested;
  }

  _syncAimPosition() {
    this.mouseX = (this.normalizedX + 1) * 0.5 * window.innerWidth;
    this.mouseY = (1 - this.normalizedY) * 0.5 * window.innerHeight;
    if (this._crosshair) {
      this._crosshair.style.left = this.mouseX + 'px';
      this._crosshair.style.top = this.mouseY + 'px';
    }
  }
}
