import { isEnemyMarkerInRange } from './enemyMarkerRange.js';
import { isSpecialEasyMode } from './gameModes.js';
import { localizedGameMode, routeName, stageDescription, stageName } from './gameplayText.js';
import { onLanguageChange, t } from './i18n.js';

const FLIGHT_PHASES = ['rollin', 'turn', 'rollout', 'straight'];

export class UI {
  constructor() {
    this.livesEl = document.getElementById('lives');
    this.scoreEl = document.getElementById('score');
    this.stageEl = document.getElementById('stage-display');
    this.startScreen = document.getElementById('start-screen');
    this.configScreen = document.getElementById('config-screen');
    this.configOpen = false;
    this.pauseScreen = document.getElementById('pause-screen');
    this.gameOverScreen = document.getElementById('game-over-screen');
    this.stageSelect = document.getElementById('stage-select');
    this.routeSelect = document.getElementById('route-select');
    this.mapTypeSelect = document.getElementById('map-type-select');
    this.stageDescription = document.getElementById('stage-description');
    this.finalScoreEl = document.getElementById('final-score');
    this.crosshair = document.getElementById('crosshair');
    this.flightStatus = document.getElementById('flight-status');
    this.bankReadout = document.getElementById('bank-readout');
    this.missileAmmoEl = document.getElementById('missile-ammo');
    this.killStreakFill = document.getElementById('kill-streak-fill');
    this.killStreakCount = document.getElementById('kill-streak-count');
    this.killStreakNext = document.getElementById('kill-streak-next');
    this.killStreakBar = document.getElementById('kill-streak-bar');
    this.difficultyButtons = [...document.querySelectorAll('[data-difficulty]')];
    this.stages = [];
    this.onStageRouteChange = null;
    this.onMapTypeChange = null;

    this.stageSelect?.addEventListener('change', () => {
      const stage = this.stages.find(item => item.id === this.stageSelect.value);
      if (!stage) return;
      this._setRouteOptions(stage);
      this._setMapTypeOptions(stage);
      const route = stage.routes.find(item => item.id === this.routeSelect.value) || stage.routes.at(-1);
      this._updateStageDescription(stage, route);
      this.onStageRouteChange?.(stage.id, route?.id, this.mapTypeSelect?.value || 'glb');
    });
    this.routeSelect?.addEventListener('change', () => {
      const stage = this.stages.find(item => item.id === this.stageSelect?.value);
      const route = stage?.routes.find(item => item.id === this.routeSelect.value);
      if (!stage || !route) return;
      this._updateStageDescription(stage, route);
      this.onStageRouteChange?.(stage.id, route.id, this.mapTypeSelect?.value || 'glb');
    });
    this.mapTypeSelect?.addEventListener('change', () => {
      const stage = this.stages.find(item => item.id === this.stageSelect?.value);
      const route = stage?.routes.find(item => item.id === this.routeSelect?.value) || stage?.routes[0];
      const mapType = this.mapTypeSelect.value;
      if (stage && route) this._updateStageDescription(stage, route);
      this.onMapTypeChange?.(mapType);
      if (stage && route) {
        this.onStageRouteChange?.(stage.id, route.id, mapType);
      }
    });
    
    // Lock-on marker container
    this.markerContainer = document.createElement('div');
    this.markerContainer.style.cssText = 'position: absolute; top: 0; left: 0; width: 100%; height: 100%; pointer-events: none; z-index: 5; overflow: hidden;';
    document.body.appendChild(this.markerContainer);
    this.markers = new Map();
    this.offscreenEnemyIndicators = new Map();
    onLanguageChange(() => {
      this._localizeStageOptions();
      if (this.killStreakLabel) this._updateKillStreakLabel();
      if (this.missileCount != null) this._updateMissileAmmoLabel();
      if (this.stageProgressArgs) this.updateStageProgress(...this.stageProgressArgs);
      if (this.flightAttitudeArgs) this.updateFlightAttitude(...this.flightAttitudeArgs);
      if (this.results) this._renderResults(this.results);
    });
  }

  setStageOptions(stages, selectedStageId, selectedRouteId, onSelectionChange, selectedMapType = 'glb') {
    this.stages = stages;
    this.onStageRouteChange = onSelectionChange;
    this.stageSelect.replaceChildren(...stages.map(stage => {
      const option = document.createElement('option');
      option.value = stage.id;
      option.textContent = stageName(stage.id, stage.name);
      return option;
    }));
    const stage = stages.find(item => item.id === selectedStageId) || stages[0];
    this.stageSelect.value = stage.id;
    if (this.mapTypeSelect) {
      this.mapTypeSelect.value = selectedMapType || 'glb';
    }
    this._setMapTypeOptions(stage);
    this._setRouteOptions(stage, selectedRouteId);
    const route = stage.routes.find(item => item.id === this.routeSelect.value) || stage.routes[0];
    this._updateStageDescription(stage, route);
  }

  setMapType(mapType) {
    if (this.mapTypeSelect) {
      this.mapTypeSelect.value = mapType;
    }
  }

  _setMapTypeOptions(stage) {
    if (!this.mapTypeSelect) return;
    for (const option of this.mapTypeSelect.options) {
      option.disabled = option.value === 'json' && !stage.jsonUrl;
    }
    if (this.mapTypeSelect.value === 'json' && !stage.jsonUrl) this.mapTypeSelect.value = 'glb';
  }

  _setRouteOptions(stage, selectedRouteId) {
    const routes = [...stage.routes].reverse();
    this.routeSelect.replaceChildren(...routes.map(route => {
      const option = document.createElement('option');
      option.value = route.id;
      option.textContent = routeName(route.name, route.id);
      return option;
    }));
    this.routeSelect.value = routes.some(route => route.id === selectedRouteId)
      ? selectedRouteId
      : routes[0]?.id;
  }

  _updateStageDescription(stage, route) {
    if (!this.stageDescription || !route) return;
    const mapType = this.mapTypeSelect?.value === 'json' ? 'json' : 'glb';
    this.stageDescription.textContent = t('gameplay.stageDetails', {
      description: stageDescription(stage.id, stage.description),
      route: routeName(route.name, route.id),
      format: t(`gameplay.map.${mapType}`),
    });
  }

  _localizeStageOptions() {
    if (!this.stageSelect) return;
    for (const option of this.stageSelect.options) {
      const stage = this.stages.find(item => item.id === option.value);
      if (stage) option.textContent = stageName(stage.id, stage.name);
    }
    const stage = this.stages.find(item => item.id === this.stageSelect.value);
    if (!stage || !this.routeSelect) return;
    for (const option of this.routeSelect.options) {
      const route = stage.routes.find(item => item.id === option.value);
      if (route) option.textContent = routeName(route.name, route.id);
    }
    this._updateStageDescription(stage, stage.routes.find(item => item.id === this.routeSelect.value));
  }

  updateMarkers(attackingEnemies, camera, isMarkerEnabled = () => true) {
    attackingEnemies = attackingEnemies.filter(({ enemy, pos }) =>
      enemy.alive && isEnemyMarkerInRange(pos, camera) && isMarkerEnabled(enemy));
    // Keep one marker per enemy so changing enemy order never swaps animations.
    const aliveEnemies = new Set(attackingEnemies.map(({ enemy }) => enemy));
    for (const [enemy, marker] of this.markers) {
      if (!aliveEnemies.has(enemy)) {
        marker.remove();
        this.markers.delete(enemy);
      }
    }

    for (const { enemy, pos } of attackingEnemies) {
      let marker = this.markers.get(enemy);
      if (!marker) {
        marker = document.createElement('div');
        marker.className = 'enemy-marker';
        marker.setAttribute('aria-hidden', 'true');
        marker.innerHTML = '<span class="enemy-marker__core"></span>';
        this.markerContainer.appendChild(marker);
        this.markers.set(enemy, marker);
      }

      const screenPos = pos.clone().project(camera);
      const onScreen = screenPos.z >= -1 && screenPos.z <= 1
        && screenPos.x >= -1 && screenPos.x <= 1
        && screenPos.y >= -1 && screenPos.y <= 1;
      if (!onScreen) {
        marker.classList.remove('is-visible');
        continue;
      }

      marker.style.left = `${(screenPos.x * 0.5 + 0.5) * window.innerWidth}px`;
      marker.style.top = `${(-screenPos.y * 0.5 + 0.5) * window.innerHeight}px`;
      marker.classList.add('is-visible');
    }
  }

  updateOffscreenEngagementIndicators(enemies, camera, enabled) {
    const targets = enabled ? enemies.filter(enemy =>
      enemy.alive && isEnemyMarkerInRange(enemy.mesh.position, camera)) : [];
    const visibleEnemies = new Set(targets);
    for (const [enemy, indicator] of this.offscreenEnemyIndicators) {
      if (!visibleEnemies.has(enemy)) {
        indicator.remove();
        this.offscreenEnemyIndicators.delete(enemy);
      }
    }

    const halfWidth = window.innerWidth / 2;
    const halfHeight = window.innerHeight / 2;
    const margin = 34;
    for (const enemy of targets) {
      const projected = enemy.mesh.position.clone().project(camera);
      const inFront = projected.z >= -1 && projected.z <= 1;
      const onScreen = inFront && projected.x >= -1 && projected.x <= 1
        && projected.y >= -1 && projected.y <= 1;
      if (onScreen) {
        this.offscreenEnemyIndicators.get(enemy)?.classList.remove('is-visible');
        continue;
      }

      let dx = projected.x;
      let dy = -projected.y;
      if (projected.z < -1) {
        dx *= -1;
        dy *= -1;
      }
      const length = Math.hypot(dx, dy);
      if (length < 1e-5) {
        dx = 0;
        dy = -1;
      } else {
        dx /= length;
        dy /= length;
      }
      const edgeScale = Math.min(
        (halfWidth - margin) / Math.max(Math.abs(dx), 1e-5),
        (halfHeight - margin) / Math.max(Math.abs(dy), 1e-5)
      );
      let indicator = this.offscreenEnemyIndicators.get(enemy);
      if (!indicator) {
        indicator = document.createElement('div');
        indicator.className = 'offscreen-engagement-enemy-indicator';
        indicator.setAttribute('aria-hidden', 'true');
        indicator.innerHTML = '<svg viewBox="0 0 52 34" focusable="false"><path d="M 5 29 A 21 21 0 0 1 47 29" /></svg>';
        document.body.appendChild(indicator);
        this.offscreenEnemyIndicators.set(enemy, indicator);
      }
      indicator.style.left = `${halfWidth + dx * edgeScale}px`;
      indicator.style.top = `${halfHeight + dy * edgeScale}px`;
      indicator.style.setProperty('--direction', `${Math.atan2(dy, dx) + Math.PI / 2}rad`);
      indicator.classList.add('is-visible');
    }
  }

  setTargeting(isTargeting) {
    this.crosshair?.classList.toggle('is-targeting', isTargeting);
  }

  updateLives(lives) {
    if (this.livesEl) this.livesEl.textContent = lives;
  }

  showExtraLife(amount = 1) {
    if (!this.livesEl) return;
    const popup = document.createElement('span');
    popup.className = 'life-reward-popup';
    popup.textContent = `+${amount}`;
    this.livesEl.parentElement?.appendChild(popup);
    popup.addEventListener('animationend', () => popup.remove(), { once: true });
    window.setTimeout(() => popup.remove(), 1100);
  }

  updateKillStreak(streak, nextReward, timeRemaining, windowSeconds) {
    if (!this.killStreakFill) return;
    const progress = Math.min(1, Math.max(0, timeRemaining / windowSeconds));
    this.killStreakFill.style.transform = `scaleX(${progress})`;
    this.killStreakFill.classList.toggle('is-active', streak > 0);
    this.killStreakBar.setAttribute('aria-valuenow', String(Math.round(progress * 100)));
    const remaining = Math.max(0, nextReward - streak);
    if (this.killStreakLabel?.streak === streak && this.killStreakLabel.remaining === remaining) return;
    this.killStreakLabel = { streak, remaining };
    this._updateKillStreakLabel();
  }

  _updateKillStreakLabel() {
    this.killStreakCount.textContent = t('gameplay.hud.streak', this.killStreakLabel);
    this.killStreakNext.textContent = t('gameplay.hud.nextLife', this.killStreakLabel);
    this.killStreakBar.setAttribute('aria-label', t('gameplay.hud.streakAria', this.killStreakLabel));
  }

  updateMissileAmmo(ammo) {
    if (!this.missileAmmoEl) return;
    const count = Math.max(0, Math.floor(Number(ammo) || 0));
    const orbitRadius = 29;
    this.missileAmmoEl.replaceChildren(...Array.from({ length: count }, (_, index) => {
      const pip = document.createElement('i');
      pip.className = 'missile-pip';
      const angle = (index / count) * Math.PI * 2 - Math.PI / 2;
      pip.style.left = `calc(50% + ${Math.cos(angle) * orbitRadius}px)`;
      pip.style.top = `calc(50% + ${Math.sin(angle) * orbitRadius}px)`;
      return pip;
    }));
    this.missileCount = count;
    this._updateMissileAmmoLabel();
  }

  _updateMissileAmmoLabel() {
    const key = this.usesSharedAmmo ? 'gameplay.hud.sharedAmmo' : 'gameplay.hud.missiles';
    this.missileAmmoEl.parentElement?.setAttribute('aria-label', t(key, { count: this.missileCount }));
  }

  updateScore(score) {
    if (this.scoreEl) this.scoreEl.textContent = score;
  }

  updateStageProgress(progress, stageConfig) {
    this.stageProgressArgs = [progress, stageConfig];
    const pct = Math.floor(Math.min(progress, stageConfig.finishProgress) * 100);
    if (this.stageEl) {
      this.stageEl.textContent = t('gameplay.hud.stageProgress', {
        stage: stageName(stageConfig.stageId, stageConfig.stageName),
        route: routeName(stageConfig.routeName, stageConfig.id),
        pct,
      });
    }
  }

  updateFlightAttitude(bankAngle, phase) {
    this.flightAttitudeArgs = [bankAngle, phase];
    if (this.flightStatus) {
      const labelPhase = FLIGHT_PHASES.includes(phase) ? phase : 'straight';
      this.flightStatus.textContent = t(`gameplay.flight.${labelPhase}`);
      this.flightStatus.dataset.phase = phase;
    }
    if (this.bankReadout) {
      this.bankReadout.textContent = t('gameplay.flight.bank', { degrees: Math.round(Math.abs(bankAngle) * 180 / Math.PI) });
    }
  }

  showStartScreen(show) {
    if (this.startScreen) {
      this.startScreen.style.display = show && !this.configOpen ? 'flex' : 'none';
    }
  }

  showConfigScreen(show) {
    this.configOpen = show;
    if (this.configScreen) this.configScreen.style.display = show ? 'flex' : 'none';
    if (this.startScreen) this.startScreen.style.display = show ? 'none' : 'flex';
    if (show) this.configScreen?.querySelector('[data-close-config]')?.focus();
    else this.startScreen?.querySelector('[data-open-config]')?.focus();
  }

  showPauseScreen(show) {
    if (!this.pauseScreen) return;
    this.pauseScreen.style.display = show ? 'flex' : 'none';
    if (show) this.pauseScreen.querySelector('[data-pause-resume]')?.focus();
    else this.pauseScreen.querySelector(':focus')?.blur();
  }

  setUnlockedDifficulties(unlockedDifficulties) {
    const unlocked = new Set(unlockedDifficulties);
    for (const button of this.difficultyButtons) {
      const isUnlocked = button.dataset.difficulty === 'tutorial' ||
        isSpecialEasyMode(button.dataset.difficulty) ||
        unlocked.has(button.dataset.difficulty);
      button.hidden = !isUnlocked;
      button.disabled = !isUnlocked;
    }
  }

  showGameOverScreen(show, results = {}) {
    if (!this.gameOverScreen) return;
    this.gameOverScreen.style.display = show ? 'flex' : 'none';
    this.results = show ? results : null;
    if (show) this._renderResults(results);
  }

  _renderResults(results) {
    const title = this.gameOverScreen.querySelector('h1');
    if (title) {
      title.textContent = t(results.won ? 'gameplay.result.won' : 'gameplay.result.lost');
      title.style.color = results.won ? '#ff0' : '#f00';
    }
    const pct = Math.floor((results.progress || 0) * 100);
    if (this.finalScoreEl) this.finalScoreEl.textContent = results.score ?? 0;
    const value = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
    value('result-difficulty', localizedGameMode(results.mode, results.difficulty || 'hard'));
    value('result-stage', stageName(results.stageId, results.stage));
    value('result-route', routeName(results.route, results.routeId));
    value('result-progress', `${pct}%`);
    value('result-lives', results.lives ?? 0);
    const enemies = results.enemies || {};
    value('result-enemy-total', enemies.total ?? 0);
    value('result-heli', enemies.heli ?? 0);
    value('result-ground', enemies.ground ?? 0);
    value('result-tank', enemies.tank ?? 0);
    value('result-boss-a', enemies.bossA ?? 0);
    value('result-boss-b', enemies.bossB ?? 0);
    value('result-boss-c', enemies.bossC ?? 0);
    value('result-boss-d', enemies.bossD ?? 0);
    value('result-boss-f', enemies.bossF ?? 0);
    value('result-boss-e', enemies.bossE ?? 0);
    const objects = results.objects || {};
    value('result-car', objects.car ?? 0);
    value('result-tree', objects.tree ?? 0);
    value('result-streetlight', objects.streetlight ?? 0);
    value('result-traffic-light', objects.trafficLight ?? 0);
  }

  // Crosshair pulse on hit
  pulseCrosshair() {
    if (!this.crosshair) return;
    this.crosshair.style.transform = 'translate(-50%, -50%) scale(1.5)';
    this.crosshair.style.filter = 'brightness(2)';
    setTimeout(() => {
      this.crosshair.style.transform = 'translate(-50%, -50%) scale(1)';
      this.crosshair.style.filter = 'none';
    }, 80);
  }

  // Crosshair recoil
  recoilCrosshair() {
    if (!this.crosshair) return;
    this.crosshair.style.transform = 'translate(-50%, -50%) scale(1.2)';
    setTimeout(() => {
      this.crosshair.style.transform = 'translate(-50%, -50%) scale(1)';
    }, 50);
  }
}
