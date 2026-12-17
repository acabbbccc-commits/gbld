import * as THREE from 'three';
import { CONFIG } from './config.js';
import { Input } from './Input.js';
import { Player } from './Player.js';
import { EnemyManager } from './EnemyManager.js';
import { Effects } from './Effects.js';
import { Stage } from './Stage.js';
import { UI } from './UI.js';
import { Help } from './Help.js';
import { SoundSystem } from './Audio.js';
import { Ending } from './Ending.js';
import { onLanguageChange, t } from './i18n.js';
import {
  DEFAULT_STAGE_ID,
  STAGE_DEFINITIONS,
  createStageConfig,
  getRouteDefinition,
  getStageDefinition,
  loadStageData,
} from './stageData.js';
import {
  baseDifficultyForMode,
  isSpecialEasyMode,
  normalizeGameMode,
} from './gameModes.js';

const DIFFICULTY_ORDER = ['easy', 'hard', 'hell'];
const UNLOCKED_DIFFICULTIES_KEY = 'aerial-assault-unlocked-difficulties';
const IS_TEST_ENVIRONMENT = Boolean(import.meta.env?.DEV) || new URLSearchParams(window.location.search).has('test');
let daibaPatchPromise;

async function ensureDaibaPatch() {
  if (!daibaPatchPromise) {
    daibaPatchPromise = import('../daiba/patch.js').then(({ installDaibaPatch }) => installDaibaPatch());
  }
  return daibaPatchPromise;
}

function loadUnlockedDifficulties() {
  try {
    const stored = JSON.parse(localStorage.getItem(UNLOCKED_DIFFICULTIES_KEY) || 'null');
    const completed = Array.isArray(stored) ? stored.filter(level => DIFFICULTY_ORDER.includes(level)) : [];
    const furthestUnlocked = completed.reduce((furthest, level) => Math.max(furthest, DIFFICULTY_ORDER.indexOf(level) + 1), 0);
    return DIFFICULTY_ORDER.slice(0, Math.min(DIFFICULTY_ORDER.length, furthestUnlocked + 1));
  } catch {
    return ['easy'];
  }
}

export class Game {
  constructor() {
    this.difficulty = 'easy';
    this.mode = 'easy';
    this.stageDefinition = getStageDefinition(DEFAULT_STAGE_ID);
    this.routeDefinition = getRouteDefinition(this.stageDefinition, this.stageDefinition.routes.at(-1)?.id);
    this.mapType = 'glb';
    this.stageConfig = createStageConfig(this.stageDefinition, this.routeDefinition, this.mapType);
    this.mapType = this.stageConfig.mapType;

    // Renderer
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = false;
    document.body.prepend(this.renderer.domElement);

    // Scene
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(this.stageConfig.rendering.skyColor);
    this.scene.fog = new THREE.Fog(
      this.stageConfig.rendering.fogColor,
      this.stageConfig.rendering.fogNear,
      this.stageConfig.rendering.fogFar
    );

    // Camera
    this.camera = new THREE.PerspectiveCamera(
      60, window.innerWidth / window.innerHeight, 0.1, 500
    );

    // Lighting
    // The PLATEAU GLB uses photo textures and needs neutral fill light to keep
    // its unlit-facing facades from rendering nearly black in the game scene.
    const ambient = new THREE.AmbientLight(0xffffff, 1.2);
    this.scene.add(ambient);

    const dirLight = new THREE.DirectionalLight(0xffffff, 1.5);
    dirLight.position.set(200, 500, 300);
    this.scene.add(dirLight);

    // Modules
    this.input = new Input();
    this.effects = new Effects(this.scene);
    this.stage = new Stage(this.scene, this.difficulty, this.stageConfig, this.mode);
    this.player = new Player(this.scene, this.camera, this.stageConfig);
    this.enemyManager = new EnemyManager(this.scene, this.stageConfig);
    this.ui = new UI();
    this.help = new Help(() => this._fireMissile());
    this.ending = new Ending();
    this.audio = new SoundSystem();

    // Game state
    this.state = 'start'; // 'start', 'playing', 'paused', 'gameover', 'victory'
    this.unlockedDifficulties = IS_TEST_ENVIRONMENT ? [...DIFFICULTY_ORDER] : loadUnlockedDifficulties();
    this.ui.setUnlockedDifficulties(this.unlockedDifficulties);
    this.ui.setStageOptions(
      STAGE_DEFINITIONS,
      this.stageDefinition.id,
      this.routeDefinition.id,
      (stageId, routeId, mapType) => this._selectStageRoute(stageId, routeId, false, mapType),
      this.mapType
    );
    this._waitForStage(this.stage);
    this.ui.updateStageProgress(0, this.stageConfig);
    this.clock = new THREE.Clock();
    this.lastTime = 0;
    this.missileAmmo = 0;
    this.destroyedObjectProgress = 0;
    this.killStreak = 0;
    this.killStreakTimer = 0;
    this.nextKillStreakLifeReward = CONFIG.killStreak.lifeRewards[this.difficulty].firstAt;
    this.ui.updateKillStreak(this.killStreak, this.nextKillStreakLifeReward, 0, CONFIG.killStreak.windowSeconds[this.difficulty]);
    this.ui.updateMissileAmmo(this.missileAmmo);
    this.ui.updateFlightAttitude(this.player.bankAngle, this.player.turnPhase);
    this.missiles = [];
    this.titleFlightTime = 0;
    this.titleFlightProgress = 0;
    this.player.mesh.visible = true;
    this.player.mesh.scale.setScalar(1.8);
    this.player.mesh.position.copy(this.stage.curve.getPointAt(0.08));


    // Event listeners
    onLanguageChange(() => this._localizeMapLoadNotice());
    window.addEventListener('resize', () => this._onResize());
    window.addEventListener('click', (event) => this._onClick(event));
    window.addEventListener('keydown', (event) => this._onKeyDown(event));
    window.addEventListener('focus', () => this._refreshRoutes());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this._refreshRoutes();
    });
    window.addEventListener('storage', event => {
      if (event.key === 'aerial-assault-routes-saved') this._refreshRoutes();
    });

    // Start render loop
    this._animate();
  }

  async _refreshRoutes() {
    if (this.state !== 'start' || this.refreshingRoutes) return;
    this.refreshingRoutes = true;
    try {
      const previous = JSON.stringify(STAGE_DEFINITIONS);
      const stages = await loadStageData();
      if (this.state !== 'start' || previous === JSON.stringify(stages)) return;
      this.ui.setStageOptions(
        stages, this.stageDefinition.id, this.routeDefinition.id,
        (stageId, routeId, mapType) => this._selectStageRoute(stageId, routeId, false, mapType),
        this.mapType
      );
      this._selectStageRoute(this.ui.stageSelect.value, this.ui.routeSelect.value, true);
    } catch (error) {
      console.warn('[StageData] Unable to refresh routes:', error);
    } finally {
      this.refreshingRoutes = false;
    }
  }

  async _selectStageRoute(stageId, routeId, force = false, mapType = this.mapType) {
    if (this.state !== 'start') return;
    const selectionToken = (this._stageSelectionToken || 0) + 1;
    this._stageSelectionToken = selectionToken;
    if (stageId === 'daiba') {
      await ensureDaibaPatch();
      if (selectionToken !== this._stageSelectionToken || this.state !== 'start') return;
    }
    const stageDefinition = getStageDefinition(stageId);
    const routeDefinition = getRouteDefinition(stageDefinition, routeId);
    const stageConfig = createStageConfig(stageDefinition, routeDefinition, mapType);
    if (!force && stageDefinition.id === this.stageDefinition.id &&
        routeDefinition.id === this.routeDefinition.id && stageConfig.mapType === this.mapType) return;

    this.stageDefinition = stageDefinition;
    this.routeDefinition = routeDefinition;
    this.mapType = stageConfig.mapType;
    this.stageConfig = stageConfig;
    this.ui.setMapType(this.mapType);
    this.enemyManager.setStageConfig(this.stageConfig);
    this.player.stageConfig = this.stageConfig;

    this.stage.dispose();
    this.stage = new Stage(this.scene, this.difficulty, this.stageConfig, this.mode);
    this._waitForStage(this.stage);
    this.scene.background = new THREE.Color(this.stageConfig.rendering.skyColor);
    this.scene.fog.color.setHex(this.stageConfig.rendering.fogColor);
    this.scene.fog.near = this.stageConfig.rendering.fogNear;
    this.scene.fog.far = this.stageConfig.rendering.fogFar;
    const titlePosition = this.stage.curve.getPointAt(0.08);
    this.player.mesh.position.copy(titlePosition);
    this.player.railPosition.copy(titlePosition);
    this.titleFlightTime = 0;
    this.titleFlightProgress = 0;
    this.ui.updateStageProgress(0, this.stageConfig);
  }

  _waitForStage(stage) {
    this._mapLoadNotice?.remove();
    this._mapLoadNotice = null;
    for (const button of this.ui.difficultyButtons) button.disabled = true;
    stage.ready.then(() => {
      if (this.stage === stage) this.ui.setUnlockedDifficulties(this.unlockedDifficulties);
    }).catch(error => {
      if (this.stage !== stage) return;
      const notice = document.createElement('div');
      notice.setAttribute('role', 'alert');
      notice.style.cssText = 'position:fixed;left:50%;top:18%;transform:translateX(-50%);max-width:min(720px,90vw);padding:14px 18px;background:#401d25;color:#fff;border:1px solid #ff667a;border-radius:8px;font:14px sans-serif;z-index:1000';
      this._mapLoadNotice = notice;
      this._mapLoadError = error.message;
      this._localizeMapLoadNotice();
      document.body.appendChild(notice);
    });
  }

  _localizeMapLoadNotice() {
    if (this._mapLoadNotice) {
      this._mapLoadNotice.textContent = t('gameplay.error.map', { reason: this._mapLoadError });
    }
  }

  _onClick(event) {
    if (this.state === 'start') {
      if (event.target.closest?.('[data-open-config]')) {
        this.ui.showConfigScreen(true);
        return;
      }
      if (event.target.closest?.('[data-close-config]')) {
        this.ui.showConfigScreen(false);
        return;
      }
      if (event.target.closest?.('[data-start-boss]')) {
        this.audio.init(); // Initialize audio context on the first mode selection.
        this._startGame('easy', { startAtBoss: 'mid' });
        return;
      }
      if (event.target.closest?.('[data-start-last-boss]')) {
        this.audio.init();
        this._startGame('easy', { startAtBoss: 'final' });
        return;
      }
      const button = event.target.closest?.('[data-difficulty]');
      if (button) {
        this.audio.init();
        this._startGame(button.dataset.difficulty);
      }
      return;
    } else if (this.state === 'victory') {
      this.audio.init();
      if (this.endingEligible) this._startEnding();
      else this._restartGame();
    } else if (this.state === 'ending') {
      // The ending screen handles clicks while the credits are moving.
    } else if (this.state === 'paused') {
      this.audio.init();
      if (event.target.closest('[data-pause-resume]')) this._resumeGame();
      else if (event.target.closest('[data-pause-exit]')) this._restartGame();
    } else if (this.state === 'gameover') {
      this.audio.init();
      this._restartGame();
    }
  }

  _onKeyDown(event) {
    if (event.code !== 'Escape') return;
    event.preventDefault();
    if (event.repeat) return;

    if (this.state === 'playing') this._pauseGame();
    else if (this.state === 'paused') this._resumeGame();
  }

  _pauseGame() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.clock.stop();
    this.input.setPaused(true);
    this.ui.showPauseScreen(true);
    document.body.style.cursor = 'default';
  }

  _resumeGame() {
    if (this.state !== 'paused') return;
    this.ui.showPauseScreen(false);
    this.input.setPaused(false);
    this.input.stopShooting();
    this.input.startShooting();
    this.state = 'playing';
    this.clock.start();
    document.body.style.cursor = 'none';
  }

  _switchStageMode(mode, difficulty, options) {
    if (this._pendingModeStart) return;
    this._pendingModeStart = { mode, difficulty, options };
    this.mode = mode;
    this.stage.dispose();
    const stage = new Stage(this.scene, baseDifficultyForMode(mode), this.stageConfig, mode);
    this.stage = stage;
    this._waitForStage(stage);
    stage.ready.then(() => {
      if (this.stage !== stage || !this._pendingModeStart) return;
      const pending = this._pendingModeStart;
      this._pendingModeStart = null;
      this._startGame(pending.difficulty, pending.options);
    }).catch(() => {
      if (this.stage === stage) this._pendingModeStart = null;
    });
  }

  _startGame(difficulty = 'hard', { startAtBoss = false } = {}) {
    const requestedMode = normalizeGameMode(difficulty);
    const selectedMode = requestedMode === 'tutorial' || isSpecialEasyMode(requestedMode) ||
      (DIFFICULTY_ORDER.includes(requestedMode) && this.unlockedDifficulties.includes(requestedMode))
      ? requestedMode : 'easy';
    if (this.stage.mode !== selectedMode) {
      this._switchStageMode(selectedMode, difficulty, { startAtBoss });
      return;
    }

    // Discard the title-screen click/key press so it cannot fire a missile on frame one.
    this.input.setPaused(false);
    this.input.stopShooting();
    const selectedDifficulty = baseDifficultyForMode(selectedMode);
    this.mode = selectedMode;
    this.difficulty = selectedDifficulty;
    this.help.setSettingsDifficulty(selectedDifficulty);
    CONFIG.player.maxLives = CONFIG.player.startingLives[selectedDifficulty];
    this.missileAmmo = CONFIG.missile.initialAmmo[selectedDifficulty];
    this.destroyedObjectProgress = 0;
    this.help.resetMissileReward();
    this.ui.updateMissileAmmo(this.missileAmmo);
    this.enemyManager.setDifficulty(selectedDifficulty);
    this.enemyManager.setMode(selectedMode);
    this.state = 'playing';
    document.body.style.cursor = 'none';
    this.player.mesh.scale.setScalar(1);
    this.input.startShooting();
    this.ui.showStartScreen(false);
    this.ui.showPauseScreen(false);
    this.ui.showGameOverScreen(false);
    this.player.reset(this.stage);
    this.player.mesh.scale.setScalar(1.8);
    this.killStreak = 0;
    this.killStreakTimer = 0;
    this.nextKillStreakLifeReward = CONFIG.killStreak.lifeRewards[this.difficulty].firstAt;
    this.ui.updateKillStreak(this.killStreak, this.nextKillStreakLifeReward, 0, CONFIG.killStreak.windowSeconds[this.difficulty]);
    this.player.showEntrance();
    this.enemyManager.reset();
    if (startAtBoss) {
      const bossEncounter = startAtBoss === 'mid'
        ? this.stageConfig.engagements.find(encounter => encounter.bossShortcut === 'mid')
        : this.stageConfig.engagements.find(encounter =>
          this.enemyManager.bossController.isBossEncounter(encounter) && !encounter.difficulties
        );
      if (bossEncounter) {
        this.player.railProgress = bossEncounter.t;
        this.player.railPosition.copy(this.stage.curve.getPointAt(bossEncounter.t));
        this.player.mesh.position.copy(this.player.railPosition);
        this.enemyManager.bossController.startEncounter(this.stage, encounter => encounter === bossEncounter);
        this.ui.updateStageProgress(bossEncounter.t, this.stageConfig);
      }
    }
    this.effects.dispose();
    this._clearMissiles();
    this.clock.start();
  }

  _restartGame() {
    this.ending.hide();
    this.help.resetMissileReward();
    this.endingEligible = false;
    document.body.style.cursor = 'default';
    this.state = 'start';
    this.input.setPaused(false);
    this.input.stopShooting();
    this.ui.showPauseScreen(false);
    this.ui.showGameOverScreen(false);
    this.ui.showStartScreen(true);
    this.ui.setTargeting(false);
    this.ui.updateMarkers([], this.camera);
    this.player.reset();
    this.enemyManager.reset();
    this.effects.dispose();
    this._clearMissiles();
    this.missileAmmo = 0;
    this.destroyedObjectProgress = 0;
    this.ui.updateMissileAmmo(0);
    this.killStreak = 0;
    this.killStreakTimer = 0;
    this.nextKillStreakLifeReward = CONFIG.killStreak.lifeRewards[this.difficulty].firstAt;
    this.ui.updateKillStreak(this.killStreak, this.nextKillStreakLifeReward, 0, CONFIG.killStreak.windowSeconds[this.difficulty]);

    // Rebuild stage
    this.stage.dispose();
    this.stage = new Stage(this.scene, this.difficulty, this.stageConfig, this.mode);
    this._waitForStage(this.stage);
    this.player.stageConfig = this.stageConfig;
    this.enemyManager.setStageConfig(this.stageConfig);
    this.scene.background = new THREE.Color(this.stageConfig.rendering.skyColor);
    this.scene.fog.color.setHex(this.stageConfig.rendering.fogColor);
    this.scene.fog.near = this.stageConfig.rendering.fogNear;
    this.scene.fog.far = this.stageConfig.rendering.fogFar;
    this.ui.updateLives(this.player.lives);
    this.ui.updateScore(0);
    this.ui.updateStageProgress(0, this.stageConfig);
    this._nextMarkerUpdate = 0;
    this.clock.start();
  }

  _onResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  _animate() {
    requestAnimationFrame(() => this._animate());

    this.help.update({
      difficulty: this.difficulty,
      mode: this.mode,
      state: this.state,
      missileAmmo: this.missileAmmo,
      streetObjects: this.stage.destructibles,
      enemies: this.enemyManager.enemies,
      camera: this.camera,
    });
    const activeEncounterEnemies = this.enemyManager.engagementEnemies.filter(
      enemy => enemy.encounterIndex === this.enemyManager.encounterIndex
    );
    this.ui.updateOffscreenEngagementIndicators(
      activeEncounterEnemies,
      this.camera,
      this.state === 'playing'
        && this.enemyManager.hasActiveEnemies()
        && this.help.isEnabled(this.difficulty, 'offscreenEngagementEnemyIndicators')
    );

    const dt = this.state === 'paused' ? 0 : Math.min(this.clock.getDelta(), 0.05); // cap delta time

    if (this.state === 'playing') {
      this._update(dt);
    } else if (this.state === 'start') {
      this._updateTitleFlight(dt);
    }

    this.renderer.render(this.scene, this.camera);
  }

  _updateTitleFlight(dt) {
    this.titleFlightTime += dt;
    this.titleFlightProgress = (this.titleFlightProgress + dt * 0.012) % 0.68;
    const progress = this.titleFlightProgress + 0.08;
    const position = this.stage.curve.getPointAt(progress);
    const tangent = this.stage.curve.getTangentAt(progress);
    const yaw = Math.atan2(tangent.x, tangent.z);

    this.player.mesh.visible = true;
    this.player.mesh.position.copy(position);
    this.player.mesh.position.y += Math.sin(this.titleFlightTime * 1.8) * 0.35;
    this.player.mesh.rotation.set(
      tangent.y * 0.45 + 0.12 + Math.sin(this.titleFlightTime * 1.2) * 0.025,
      yaw,
      THREE.MathUtils.clamp(-tangent.x * 0.65, -0.28, 0.28)
    );
    this.player.mesh.traverse(child => {
      if (child.name === 'mainRotor' || child.name === 'mainRotor2') child.rotation.y += dt * 30;
    });

    const orbit = this.titleFlightTime * 0.16;
    const offset = new THREE.Vector3(Math.sin(orbit) * 26, 9 + Math.sin(this.titleFlightTime * 0.45) * 2, 30);
    offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const cameraPosition = position.clone().add(offset);
    if (this.stageConfig.lowFlight === true || this.stage.isInsideBuilding(cameraPosition.x, cameraPosition.z, 1)) {
      cameraPosition.copy(this.stage.curve.getPointAt(Math.max(0, progress - 3 / this.stageConfig.totalLength)));
      cameraPosition.y += 0.6;
    }
    this.camera.position.copy(cameraPosition);
    const lookAhead = this.stage.curve.getPointAt(Math.min(0.99, progress + 0.035));
    this.camera.lookAt(position.clone().lerp(lookAhead, 0.35).add(new THREE.Vector3(0, 1, 0)));
  }

  _update(dt) {
    if (this.killStreakTimer > 0) {
      this.killStreakTimer = Math.max(0, this.killStreakTimer - dt);
      if (this.killStreakTimer === 0) this.killStreak = 0;
    }
    // Hit stop freeze
    if (this.effects.isHitStopped()) {
      this.effects.update(dt);
      return;
    }

    // Update input
    this.input.update(dt);

    // Hover logic: Stop moving forward if there are active enemies that require clearing
    const hoveringForEncounter = this.enemyManager.hasActiveEnemies();
    const targetSpeed = hoveringForEncounter ? 0 : this.stageConfig.railSpeed;
    const nextEncounterProgress = this.enemyManager.getNextEncounterProgress(this.player.railProgress);
    const wasMoving = this.player.currentSpeed > 1;

    // Update player
    // Hold the rail position during mandatory encounters. Braking alone still
    // lets the player drift through nearby spline curvature, which can cause
    // a sharp camera-bank reversal at the final boss near the route endpoint.
    this.player.update(dt, this.input, this.effects, this.stage, targetSpeed, {
      fixedHover: hoveringForEncounter,
      maxProgress: nextEncounterProgress,
    });
    // Reflect the current aim ray immediately, rather than waiting on the
    // slower world-space attack marker refresh below.
    this.ui.setTargeting(Boolean(this.enemyManager.raycastEnemy(this.player.raycaster)));
    if (!wasMoving && targetSpeed >= 1) this.player.showEntrance();
    this.ui.updateFlightAttitude(this.player.bankAngle, this.player.turnPhase);

    // Check stage progress and spawn enemies
    this.enemyManager.checkSpawns(this.player.railProgress, this.stage, this.player.mesh.position);

    // Update enemies
    this.enemyManager.update(dt, this.player.mesh.position, this.camera);
    this.enemyManager.clearPreviousEncounters(this.player.railProgress);
    this._updateMissiles(dt);

    // Refresh living enemies each frame; UI applies weapon range and viewport
    // limits, including markers enabled by weapon patches.
    const markedEnemies = this.enemyManager.enemies
      .filter(enemy => enemy.alive)
      .map(enemy => ({ enemy, pos: enemy.mesh.position }));
    this.ui.updateMarkers(markedEnemies, this.camera, enemy => this.help.isEnemyMarkerEnabled(enemy.type));

    // Handle shooting
    if (this.input.consumeMissileRequest()) this._fireMissile();
    if (this.input.isShooting && this.player.canFire()) {
      this._handleShoot();
    }

    // Check if player is hit by enemy projectiles
    const damage = this.enemyManager.checkPlayerHit(this.player.mesh.position);
    if (damage > 0) {
      const wasHit = this.player.takeDamage(damage);
      if (wasHit) {
        this.effects.flashDamageScreen();
        this.effects.triggerShake(CONFIG.effects.hitShakeIntensity);
        this.ui.updateLives(this.player.lives);

        if (!this.player.isAlive()) {
          this.state = 'gameover';
          this._showResults(false);
          return;
        }
      }
    }

    // Check victory
    if (this.player.isFinished() && this.effects.bossDeathExplosionTimer <= 0) {
      this.ui.updateStageProgress(this.player.railProgress, this.stageConfig);
      this.state = 'victory';
      this._showResults(true);
      return;
    }

    // Update effects
    this.effects.update(dt);

    // Update UI
    this.ui.updateScore(this.player.score);
    this.ui.updateLives(this.player.lives);
    this.ui.updateKillStreak(this.killStreak, this.nextKillStreakLifeReward, this.killStreakTimer, CONFIG.killStreak.windowSeconds[this.difficulty]);
    this.ui.updateStageProgress(this.player.railProgress, this.stageConfig);
  }

  _showResults(won) {
    this.input.stopShooting();
    if (won) this._recordDifficultyClear();
    this.endingEligible = won && (this.difficulty === 'hard' || this.difficulty === 'hell');
    this.ui.showGameOverScreen(true, {
      score: this.player.score,
      won,
      difficulty: this.difficulty,
      mode: this.mode,
      stage: this.stageDefinition.name,
      stageId: this.stageDefinition.id,
      route: this.routeDefinition.name,
      routeId: this.routeDefinition.id,
      progress: this.player.railProgress,
      lives: this.player.lives,
      enemies: this.enemyManager.getDestroyedStats(),
      objects: this.stage.getDestroyedStats(),
    });
  }

  _startEnding() {
    this.state = 'ending';
    this.ui.showGameOverScreen(false);
    this.ending.start(this.difficulty, () => {
      this._restartGame();
    });
  }

  _recordDifficultyClear() {
    const clearedIndex = DIFFICULTY_ORDER.indexOf(this.difficulty);
    if (clearedIndex < 0) return;
    const nextDifficulty = DIFFICULTY_ORDER[clearedIndex + 1];
    if (!nextDifficulty || this.unlockedDifficulties.includes(nextDifficulty)) return;

    this.unlockedDifficulties = DIFFICULTY_ORDER.slice(0, clearedIndex + 2);
    try {
      localStorage.setItem(UNLOCKED_DIFFICULTIES_KEY, JSON.stringify(this.unlockedDifficulties));
    } catch (error) {
      console.warn('Could not save unlocked difficulties.', error);
    }
    this.ui.setUnlockedDifficulties(this.unlockedDifficulties);
  }

  _fireMissile() {
    if (this.state !== 'playing' || this.missileAmmo <= 0) return;
    this.missileAmmo -= 1;
    this.ui.updateMissileAmmo(this.missileAmmo);
    const origin = this.player.getMissileLaunchPosition();
    const target = new THREE.Vector3();
    this.player.raycaster.ray.at(CONFIG.missile.maxRange, target);
    // Aim at the first visible surface, rather than a point beyond the ground
    // or a wall. This matters when the launcher and camera have different origins.
    const aimRay = new THREE.Raycaster(
      this.player.raycaster.ray.origin,
      this.player.raycaster.ray.direction, 0, CONFIG.missile.maxRange
    );
    const aimHits = [
      this.enemyManager.raycastEnemy(aimRay),
      aimRay.intersectObjects(this.stage.buildings, false)[0],
    ].filter(Boolean);
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.stageConfig.groundLevel);
    const groundTarget = aimRay.ray.intersectPlane(groundPlane, new THREE.Vector3());
    if (groundTarget) {
      const distance = groundTarget.distanceTo(aimRay.ray.origin);
      if (distance <= CONFIG.missile.maxRange) aimHits.push({ point: groundTarget, distance });
    }
    aimHits.sort((a, b) => a.distance - b.distance);
    if (aimHits.length) target.copy(aimHits[0].point);
    const direction = target.clone().sub(origin).normalize();
    const missile = new THREE.Group();
    const bodyMat = new THREE.MeshPhongMaterial({ color: 0xd7d9d5, shininess: 70 });
    const finMat = new THREE.MeshPhongMaterial({ color: 0x31533b });
    const noseMat = new THREE.MeshPhongMaterial({ color: 0xb93024, emissive: 0x4a0800 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.3, 4.2, 12), bodyMat);
    body.rotation.x = Math.PI / 2;
    missile.add(body);
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.25, 0.9, 12), noseMat);
    nose.rotation.x = -Math.PI / 2;
    nose.position.z = -2.45;
    missile.add(nose);
    const tailBand = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.22, 12), finMat);
    tailBand.rotation.x = Math.PI / 2;
    tailBand.position.z = 1.8;
    missile.add(tailBand);
    for (const side of [-1, 1]) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.1, 0.8), finMat);
      fin.position.set(side * 0.48, 0, 1.72);
      missile.add(fin);
      const tailFin = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.82, 0.7), finMat);
      tailFin.position.set(0, side * 0.4, 1.72);
      missile.add(tailFin);
    }
    missile.position.copy(origin);
    missile.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), direction);
    this.scene.add(missile);
    const exhaust = new THREE.Mesh(
      new THREE.ConeGeometry(0.42, 2.2, 10, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xff8a24, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false })
    );
    exhaust.rotation.x = Math.PI / 2;
    exhaust.position.z = 1.55;
    missile.add(exhaust);
    this.missiles.push({
      mesh: missile,
      velocity: direction.multiplyScalar(CONFIG.missile.speed),
      remainingRange: CONFIG.missile.maxRange,
      exhaust,
      exhaustElapsed: 0,
    });
    this.audio.playShoot();
    this.effects.triggerShake(0.55);
  }

  _updateMissiles(dt) {
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const missile = this.missiles[i];
      const previous = missile.mesh.position.clone();
      const travel = Math.min(missile.velocity.length() * dt, missile.remainingRange);
      missile.mesh.position.addScaledVector(missile.velocity.clone().normalize(), travel);
      missile.remainingRange = Math.max(0, missile.remainingRange - travel);
      missile.exhaustElapsed += dt;
      const exhaustFade = Math.max(0, 1 - missile.exhaustElapsed / CONFIG.missile.exhaustDuration);
      missile.exhaust.material.opacity = 0.85 * exhaustFade;
      missile.exhaust.scale.setScalar(0.7 + Math.random() * 0.45);
      missile.exhaust.visible = exhaustFade > 0.01;
      const direction = missile.mesh.position.clone().sub(previous).normalize();
      const ray = new THREE.Raycaster(previous, direction, 0, travel);
      const enemyHit = this.enemyManager.enemies
        .filter(enemy => enemy.alive)
        .map(enemy => {
          const point = ray.ray.intersectSphere(enemy.boundingSphere, new THREE.Vector3());
          return point && point.distanceTo(previous) <= travel
            ? { enemy, point, distance: point.distanceTo(previous) }
            : null;
        })
        .filter(Boolean)
        .sort((a, b) => a.distance - b.distance)[0] || null;
      const obstacleHit = ray.intersectObjects(this.stage.buildings, false)[0];
      const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.stageConfig.groundLevel);
      const groundPoint = direction.y < 0
        ? ray.ray.intersectPlane(groundPlane, new THREE.Vector3()) : null;
      const groundHit = groundPoint && groundPoint.distanceTo(previous) <= travel
        ? { point: groundPoint, distance: groundPoint.distanceTo(previous) } : null;
      const hits = [enemyHit, obstacleHit, groundHit].filter(Boolean);
      hits.sort((a, b) => a.distance - b.distance);
      const impact = hits[0]?.point || (missile.remainingRange <= 0 ? missile.mesh.position.clone() : null);
      if (!impact) continue;
      this._detonateMissile(missile, impact);
      this.missiles.splice(i, 1);
    }
  }

  _detonateMissile(missile, position) {
    this.scene.remove(missile.mesh);
    missile.mesh.traverse(part => { if (part.isMesh) { part.geometry.dispose(); part.material.dispose(); } });
    // Match gameplay range to the visible core sphere's maximum radius.
    const radius = Effects.getExplosionMaxRadius(CONFIG.missile.blastEffectSize);
    const destroyedObjects = this.stage.damageInRadius(position, radius, 999);
    for (const item of destroyedObjects) this._recordObjectDestroyed(item.point);
    this.stage.damageBuildingsInRadius(position, radius);
    for (const enemy of this.enemyManager.enemies) {
      if (!enemy.alive || enemy.mesh.position.distanceTo(position) > radius) continue;
      const distance = enemy.mesh.position.distanceTo(position);
      const damage = Math.round(CONFIG.missile.damage * (1 - 0.45 * distance / radius));
      const score = enemy.takeDamage(damage, { destructionEffects: false });
      if (!enemy.alive) {
        this.player.addScore(score);
        this.effects.createBossDeathExplosions(enemy);
        this._recordKillStreakKill(enemy.mesh.position);
      }
    }
    const projectileHits = this.enemyManager.enemyProjectiles.filter(projectile => projectile.mesh.position.distanceTo(position) <= radius);
    for (const projectile of projectileHits) {
      this.scene.remove(projectile.mesh);
      projectile.mesh.material.dispose();
      this.enemyManager.enemyProjectiles.splice(this.enemyManager.enemyProjectiles.indexOf(projectile), 1);
    }
    // One full-radius sphere represents the rocket impact itself.
    this.effects.createExplosion(position, CONFIG.missile.blastEffectSize, { simple: true });
    this.effects.triggerShake(1.5);
    this.audio.playExplosion();
  }

  _recordObjectDestroyed(position) {
    this.destroyedObjectProgress += 1;
    this.player.addScore(this.stageConfig.streetObjectScoreValue);
    this.help.recordStreetObjectDestroyed(position, this.difficulty);
    const every = CONFIG.missile.objectRewardEvery[this.difficulty];
    if (this.destroyedObjectProgress >= every) {
      const gained = Math.floor(this.destroyedObjectProgress / every);
      this.destroyedObjectProgress %= every;
      this.missileAmmo += gained;
      this.ui.updateMissileAmmo(this.missileAmmo, gained);
      this.help.notifyMissileReward(this.difficulty, gained);
      this.help.playMissileReward(gained, every, this.difficulty);
      this.help.flashMissileAmmo(gained, this.difficulty);
    }
  }

  _recordKillStreakKill(position) {
    if (this.killStreakTimer <= 0) this.killStreak = 0;
    this.killStreak += 1;
    this.killStreakTimer = CONFIG.killStreak.windowSeconds[this.difficulty];
    const lifeReward = CONFIG.killStreak.lifeRewards[this.difficulty];

    let gainedLives = 0;
    while (this.killStreak >= this.nextKillStreakLifeReward) {
      const gained = CONFIG.killStreak.livesPerReward;
      this.player.lives += gained;
      gainedLives += gained;
      this.audio.playCoin();
      this.ui.showExtraLife(gained);
      this.nextKillStreakLifeReward += lifeReward.step
        + (Math.floor((this.nextKillStreakLifeReward - lifeReward.firstAt) / lifeReward.step)
          * lifeReward.stepGrowth);
      this.effects.flashDamageScreen();
    }
    this.ui.updateLives(this.player.lives);
    this.ui.updateKillStreak(this.killStreak, this.nextKillStreakLifeReward, this.killStreakTimer, CONFIG.killStreak.windowSeconds[this.difficulty]);
    this.help.notifyKillStreak(this.difficulty, this.killStreak, gainedLives);
    this.help.animateKillStreak(position, gainedLives, this.difficulty, this.killStreak);
  }

  _clearMissiles() {
    for (const missile of this.missiles) {
      this.scene.remove(missile.mesh);
      missile.mesh.traverse(part => { if (part.isMesh) { part.geometry.dispose(); part.material.dispose(); } });
    }
    this.missiles = [];
  }

  _handleShoot() {
    this.player.fire();
    this.audio.playShoot();

    // Muzzle flash
    const muzzlePos = this.player.getMuzzleWorldPosition();
    this.effects.createMuzzleFlash(muzzlePos);

    // Camera shake on shoot
    this.effects.triggerShake(CONFIG.effects.cameraShakeIntensity);

    // UI recoil
    this.ui.recoilCrosshair();

    // Use the current mouse aim ray for normal fire and missiles.
    const raycaster = this.player.raycaster;

    // Check enemy hit
    const hit = this.enemyManager.raycastEnemy(raycaster);
    const buildingBlocker = this.stage.raycastBuilding(raycaster);

    if (hit && (!buildingBlocker || hit.distance < buildingBlocker.distance)) {
      const damage = CONFIG.weapon.damage;
      const scoreGained = hit.enemy.takeDamage(damage);

      // Tracer to hit point
      this.effects.createTracer(muzzlePos, hit.point);

      // Hit sound and feedback
      this.effects.triggerHitStop();
      this.audio.playHit();

      // Hit marker in screen space
      const screenPos = hit.point.clone().project(this.camera);
      const sx = (screenPos.x * 0.5 + 0.5) * window.innerWidth;
      const sy = (-screenPos.y * 0.5 + 0.5) * window.innerHeight;
      this.effects.showHitMarker(sx, sy, damage);

      // Crosshair pulse
      this.ui.pulseCrosshair();

      if (scoreGained > 0) {
        this.player.addScore(scoreGained);
        const enemy = hit.enemy;
        const deathPosition = enemy.mesh.position.clone();
        this._recordKillStreakKill(deathPosition);
        // Create explosion at enemy position
        if (/^boss(?:[A-G])?$/.test(enemy.type)) {
          this.effects.createBossDeathExplosions(enemy);
        } else if (enemy.type === 'ground') {
          this.effects.createExplosion(deathPosition, .65, { destruction: true });
        } else if (enemy.type === 'tank') {
          this.effects.createExplosion(deathPosition, 1.8, { destruction: true, simple: true });
          this.effects.triggerShake(1.1);
        } else if (enemy.type === 'heli') {
          this.effects.createExplosion(deathPosition, .9, { destruction: true });
          this.effects.triggerShake(.9);
        }
        this.audio.playExplosion();
      }
    } else {
      const propHit = this.stage.damageAt(raycaster, 1);
      const nearestPropDistance = propHit ? raycaster.ray.origin.distanceTo(propHit.point) : Infinity;
      if (propHit && (!buildingBlocker || nearestPropDistance < buildingBlocker.distance)) {
        if (propHit.destroyed) this._recordObjectDestroyed(propHit.point);
        this.effects.createTracer(muzzlePos, propHit.point);
        if (propHit.destroyed) this.effects.createExplosion(propHit.point, 0.7, { destruction: true });
        return;
      }
      const buildingHit = buildingBlocker ? this.stage.damageBuildingAt(raycaster, buildingBlocker) : null;
      if (buildingHit) {
        this.effects.createTracer(muzzlePos, buildingHit.point);
        if (buildingHit.destroyed) this.effects.createExplosion(buildingHit.point, 0.9, { destruction: true });
        return;
      }
      // Check if we shot down an enemy projectile
      const projHit = this.enemyManager.raycastProjectile(raycaster);
      if (projHit) {
        this.effects.createTracer(muzzlePos, projHit.point);
        this.player.addScore(10);
        this.audio.playExplosion(); // Small explosion for projectile
      } else {
        // Miss - tracer goes into distance
        const farPoint = new THREE.Vector3();
        raycaster.ray.at(CONFIG.weapon.maxRange, farPoint);
        this.effects.createTracer(muzzlePos, farPoint);
      }
    }
  }
}
