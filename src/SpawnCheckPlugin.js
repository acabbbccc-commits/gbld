import * as THREE from 'three';
import { routeName, stageName } from './gameplayText.js';
import { localizeElement, onLanguageChange, registerMessages, t } from './i18n.js';
import spawnMessages from './locales/spawnCheck.json' with { type: 'json' };

registerMessages(spawnMessages);

/**
 * Independent inspector for enemy and destructible spawns in map and route data.
 * Enable with attachSpawnChecker(game). To remove, delete the call and this file;
 * the game implementation does not depend on this plugin.
 */

let activePluginInstance = null;

export class SpawnCheckPlugin {
  constructor(game) {
    this.game = game;
    this.markersGroup = null;
    this.markersVisible = false;
    this._keydownHandler = null;
    this._timerId = null;
    this._lastAudit = null;

    this.setupUI();
    this._stopLanguageUpdates = onLanguageChange(() => this.updatePanel());
    this.startLiveUpdate();

    console.log(
      '%c[SpawnCheckPlugin] Attached. Press "C" or click "SPAWN CHECK" to open inspector. Run window.checkSpawns() for console report.',
      'color: #29cfff; font-weight: bold;'
    );
  }

  setupUI() {
    // 1. Diagnostic floating panel
    let panel = document.getElementById('spawn-check-panel');
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'spawn-check-panel';
      panel.style.cssText = `
        position: fixed;
        top: 20px;
        left: 20px;
        width: 320px;
        max-height: 85vh;
        overflow-y: auto;
        background: rgba(4, 18, 28, 0.94);
        border: 2px solid #29cfff;
        border-radius: 6px;
        padding: 12px;
        color: #b9f4ff;
        font-family: 'Courier New', monospace;
        font-size: 12px;
        z-index: 1000;
        box-shadow: 0 0 15px rgba(41, 207, 255, 0.4);
        display: none;
        pointer-events: auto;
      `;
      document.body.appendChild(panel);
    }
    this.panel = panel;

    // 2. Toggle button
    let toggleBtn = document.getElementById('spawn-check-toggle-btn');
    if (!toggleBtn) {
      toggleBtn = document.createElement('button');
      toggleBtn.id = 'spawn-check-toggle-btn';
      toggleBtn.dataset.i18n = 'spawn.open';
      localizeElement(toggleBtn);
      toggleBtn.style.cssText = `
        position: fixed;
        bottom: 20px;
        right: 20px;
        background: rgba(0, 30, 45, 0.88);
        color: #29cfff;
        border: 2px solid #29cfff;
        padding: 8px 14px;
        font-family: 'Courier New', monospace;
        font-weight: bold;
        font-size: 13px;
        cursor: pointer;
        z-index: 1001;
        box-shadow: 0 0 10px rgba(41, 207, 255, 0.3);
      `;
      toggleBtn.onclick = () => this.togglePanel();
      document.body.appendChild(toggleBtn);
    }
    this.toggleBtn = toggleBtn;

    // 3. 'C' key shortcut
    this._keydownHandler = (e) => {
      if (e.key === 'c' || e.key === 'C') {
        this.togglePanel();
      }
    };
    window.addEventListener('keydown', this._keydownHandler);
  }

  togglePanel() {
    if (!this.panel) return;
    const isVisible = this.panel.style.display !== 'none';
    this.panel.style.display = isVisible ? 'none' : 'block';
    if (!isVisible) this.updatePanel();
  }

  startLiveUpdate() {
    this._timerId = setInterval(() => {
      if (this.panel && this.panel.style.display !== 'none') {
        this.updatePanel();
      }
    }, 250);
  }

  updatePanel() {
    if (!this.panel || this.panel.style.display === 'none') return;
    const stage = this.game.stage;
    const enemyMgr = this.game.enemyManager;
    const config = this.game.stageConfig;
    const player = this.game.player;

    const destructiblesCount = stage?.destructibles?.length || 0;
    const destroyedStats = stage?.destroyedCounts || {};
    const totalDestroyed = Object.values(destroyedStats).reduce((a, b) => a + b, 0);

    const encounters = config?.engagements || [];
    const activeEnemies = enemyMgr?.enemies?.filter(e => e.alive)?.length || 0;
    const progressPercent = ((player?.railProgress || 0) * 100).toFixed(1);
    const buildingCount = config?.buildings?.length || stage?.buildings?.length || 0;
    const speed = (player?.currentSpeed || config?.railSpeed || 0).toFixed(1);
    const auditScrollTop = this.panel.querySelector('#diag-output')?.scrollTop || 0;

    this.panel.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #29cfff; padding-bottom:6px; margin-bottom:8px;">
        <span style="font-weight:bold; color:#fff; font-size:14px;">${t('spawn.heading')}</span>
        <button id="close-spawn-panel" aria-label="${t('spawn.close')}" style="background:none; border:none; color:#ff6b6b; cursor:pointer; font-weight:bold; font-size:16px;">×</button>
      </div>

      <div style="margin-bottom:8px;">
        <div style="color:#ffd43b; font-weight:bold;">${t('spawn.mapHeading')}</div>
        <div>${t('spawn.stage', { stage: '<b data-spawn-stage></b>', count: buildingCount })}</div>
        <div>${t('spawn.route', { route: '<b data-spawn-route></b>', length: Number(config?.totalLength) || 0 })}</div>
        <div>${t('spawn.progress', { progress: `<b>${progressPercent}%</b>`, speed })}</div>
      </div>

      <div style="margin-bottom:8px; border-top:1px dashed #29cfff55; padding-top:6px;">
        <div style="color:#69db7c; font-weight:bold;">${t('spawn.objectsHeading')}</div>
        <div>${t('spawn.objects', { alive: `<b>${destructiblesCount}</b>`, destroyed: `<b>${totalDestroyed}</b>` })}</div>
        <div>${t('spawn.cars', { count: destroyedStats.car || 0 })}</div>
        <div>${t('spawn.trees', { count: destroyedStats.tree || 0 })}</div>
        <div>${t('spawn.streetlights', { count: destroyedStats.streetlight || 0 })}</div>
        <div>${t('spawn.trafficLights', { count: destroyedStats.trafficLight || 0 })}</div>
      </div>

      <div style="margin-bottom:8px; border-top:1px dashed #29cfff55; padding-top:6px;">
        <div style="color:#ff8787; font-weight:bold;">${t('spawn.enemiesHeading')}</div>
        <div>${t('spawn.activeEnemies', { count: `<b>${activeEnemies}</b>` })}</div>
        <div>${t('spawn.waves', { count: `<b>${encounters.length}</b>` })}</div>
        <div>${t('spawn.history', { count: `<b>${enemyMgr?.spawnHistory?.length || 0}</b>` })}</div>
      </div>

      <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px; margin-top:10px;">
        <button id="btn-run-diag" style="background:#0b3a4a; border:1px solid #29cfff; color:#fff; padding:6px; cursor:pointer; font-family:monospace; font-size:11px;">${t('spawn.audit')}</button>
        <button id="btn-toggle-markers" style="background:#0b3a4a; border:1px solid #29cfff; color:#fff; padding:6px; cursor:pointer; font-family:monospace; font-size:11px;">${t(this.markersVisible ? 'spawn.hideMarks' : 'spawn.showMarks')}</button>
        <button id="btn-spawn-wave" style="background:#0b3a4a; border:1px solid #29cfff; color:#fff; padding:6px; cursor:pointer; font-family:monospace; font-size:11px;">${t('spawn.nextWave')}</button>
        <button id="btn-teleport-next" style="background:#0b3a4a; border:1px solid #29cfff; color:#fff; padding:6px; cursor:pointer; font-family:monospace; font-size:11px;">${t('spawn.teleport')}</button>
      </div>

      <div id="diag-output" style="margin-top:10px; max-height:160px; overflow-y:auto; background:rgba(0,0,0,0.5); padding:6px; border:1px solid #1a5b6b; font-size:11px; white-space:pre-wrap;"></div>
    `;

    this.panel.querySelector('[data-spawn-stage]').textContent = config?.stageName
      ? stageName(config.stageId, config.stageName) : t('spawn.unavailable');
    this.panel.querySelector('[data-spawn-route]').textContent = config?.routeName
      ? routeName(config.routeName, this.game.routeDefinition?.id) : t('spawn.unavailable');
    const auditOutput = this.panel.querySelector('#diag-output');
    const audit = this._lastAudit;
    auditOutput.textContent = audit && audit.config === config
      ? this._formatAudit(audit) : t('spawn.auditHint');
    auditOutput.scrollTop = auditScrollTop;

    const closeBtn = document.getElementById('close-spawn-panel');
    if (closeBtn) closeBtn.onclick = () => this.togglePanel();

    const diagBtn = document.getElementById('btn-run-diag');
    if (diagBtn) diagBtn.onclick = () => {
      const res = this.runFullDiagnostic();
      auditOutput.textContent = res.summary;
    };

    const markersBtn = document.getElementById('btn-toggle-markers');
    if (markersBtn) markersBtn.onclick = () => {
      this.toggleVisualMarkers();
      this.updatePanel();
    };

    const spawnBtn = document.getElementById('btn-spawn-wave');
    if (spawnBtn) spawnBtn.onclick = () => {
      this.triggerNextWave();
      this.updatePanel();
    };

    const teleBtn = document.getElementById('btn-teleport-next');
    if (teleBtn) teleBtn.onclick = () => {
      this.teleportToNextEncounter();
      this.updatePanel();
    };
  }

  runFullDiagnostic() {
    const stage = this.game.stage;
    const enemyMgr = this.game.enemyManager;
    const config = this.game.stageConfig;

    console.log('%c=== AERIAL ASSAULT SPAWN & MAP AUDIT ===', 'color:#29cfff; font-weight:bold; font-size:14px;');

    // 1. Map Data Audit
    const buildingCount = config.buildings ? config.buildings.length : stage.buildings.length;
    const meshCount = stage.buildings.length;
    console.log(`[MAP] Name: ${config.stageName}, Buildings Data: ${buildingCount}, 3D Meshes: ${meshCount}`);

    // 2. Destructible Objects Audit
    const destructibles = stage.destructibles || [];
    let insideBuildingsCount = 0;
    let distSum = 0;
    destructibles.forEach(d => {
      const pos = d.group.position;
      if (stage.isInsideBuilding && stage.isInsideBuilding(pos.x, pos.z, 0.5)) {
        insideBuildingsCount++;
      }
      const nearestCurvePt = stage.curve.getPointAt(THREE.MathUtils.clamp(-pos.z / config.totalLength, 0, 1));
      distSum += Math.hypot(pos.x - nearestCurvePt.x, pos.z - nearestCurvePt.z);
    });

    const avgDist = destructibles.length > 0 ? (distSum / destructibles.length).toFixed(1) : 0;
    const destructiblePass = destructibles.length > 0 && insideBuildingsCount === 0;

    console.log(`[DESTRUCTIBLES] Total: ${destructibles.length}, Inside Buildings: ${insideBuildingsCount}, Avg Dist to Path: ${avgDist}m`);
    console.log(`[DESTRUCTIBLES VERDICT] ${destructiblePass ? 'PASS' : 'CHECK NEEDED'}`);

    // 3. Enemy Spawns Audit
    let simulationResults = [];
    if (typeof enemyMgr.simulateSpawns === 'function') {
      simulationResults = enemyMgr.simulateSpawns(stage);
    }
    const totalEncounterSpawns = simulationResults.reduce((sum, r) => sum + r.requestedCount, 0);
    const validEncounterSpawns = simulationResults.reduce((sum, r) => sum + r.validSpawnCount, 0);
    const enemyPass = validEncounterSpawns > 0;

    console.log(`[ENEMIES] Planned Encounters: ${config.engagements?.length || 0}`);
    simulationResults.forEach(r => {
      console.log(`  Encounter ${r.encounterIndex} (t=${r.t.toFixed(2)}, ${r.type}): ${r.validSpawnCount}/${r.requestedCount} slots clear`);
    });
    console.log(`[ENEMIES VERDICT] ${enemyPass ? 'PASS' : 'CHECK NEEDED'}`);

    const report = {
      pass: destructiblePass && enemyPass,
      map: { name: config.stageName, buildings: buildingCount, meshes: meshCount },
      destructibles: { total: destructibles.length, buildingOverlaps: insideBuildingsCount, avgDist },
      enemies: { plannedEncounters: config.engagements?.length, validSpawns: validEncounterSpawns, totalSpawns: totalEncounterSpawns },
    };
    this._lastAudit = { config, routeId: this.game.routeDefinition?.id, report };
    return { ...report, summary: this._formatAudit(this._lastAudit) };
  }

  _formatAudit({ config, routeId, report }) {
    return t('spawn.auditReport', {
      stage: stageName(config.stageId, config.stageName),
      buildings: report.map.buildings,
      route: routeName(config.routeName, routeId),
      length: config.totalLength,
      objects: report.destructibles.total,
      overlaps: report.destructibles.buildingOverlaps,
      objectsResult: t(report.destructibles.total > 0 && report.destructibles.buildingOverlaps === 0
        ? 'spawn.auditObjectsPass' : 'spawn.auditFail'),
      waves: report.enemies.plannedEncounters || 0,
      valid: report.enemies.validSpawns,
      slots: report.enemies.totalSpawns,
      enemiesResult: t(report.enemies.validSpawns > 0 ? 'spawn.auditEnemiesPass' : 'spawn.auditFail'),
    });
  }

  toggleVisualMarkers() {
    const scene = this.game.scene;
    const stage = this.game.stage;
    const config = this.game.stageConfig;

    if (this.markersVisible) {
      if (this.markersGroup) {
        scene.remove(this.markersGroup);
        this.markersGroup = null;
      }
      this.markersVisible = false;
      return;
    }

    this.markersGroup = new THREE.Group();

    // 1. Destructibles markers (Green rings at base)
    const ringGeo = new THREE.RingGeometry(1.2, 1.8, 16);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x00ff88, side: THREE.DoubleSide });

    (stage.destructibles || []).forEach(d => {
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.copy(d.group.position);
      ring.position.y += 0.15;
      this.markersGroup.add(ring);
    });

    // 2. Encounter Trigger Beacons (Red vertical beacons)
    const beaconGeo = new THREE.CylinderGeometry(0.8, 0.8, 40, 12);
    const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff3333, transparent: true, opacity: 0.65 });

    (config.engagements || []).forEach((enc) => {
      const pt = stage.curve.getPointAt(enc.t);
      const beacon = new THREE.Mesh(beaconGeo, beaconMat);
      beacon.position.set(pt.x, 20, pt.z);
      this.markersGroup.add(beacon);
    });

    scene.add(this.markersGroup);
    this.markersVisible = true;
  }

  triggerNextWave() {
    const enemyMgr = this.game.enemyManager;
    const stage = this.game.stage;
    const player = this.game.player;
    const encounters = this.game.stageConfig.engagements || [];

    const nextIdx = encounters.findIndex((enc, idx) => !enemyMgr.spawnedEncounters.has(idx));
    if (nextIdx !== -1) {
      const enc = encounters[nextIdx];
      enemyMgr.spawnedEncounters.add(nextIdx);
      enemyMgr.encounterIndex = nextIdx;
      enemyMgr._spawnEncounter(enc, player.railProgress, stage, nextIdx, enemyMgr.engagementEnemies, false, player.mesh.position);
      console.log(`[SpawnCheckPlugin] Manually triggered encounter ${nextIdx} (${enc.type})`);
    } else {
      console.log('[SpawnCheckPlugin] All scheduled encounters have already spawned.');
    }
  }

  teleportToNextEncounter() {
    const enemyMgr = this.game.enemyManager;
    const player = this.game.player;
    const encounters = this.game.stageConfig.engagements || [];

    const nextIdx = encounters.findIndex((enc, idx) => !enemyMgr.spawnedEncounters.has(idx));
    if (nextIdx !== -1) {
      const enc = encounters[nextIdx];
      player.railProgress = Math.max(0, enc.t - 0.03);
      console.log(`[SpawnCheckPlugin] Teleported player to progress ${player.railProgress.toFixed(2)} (before encounter ${nextIdx})`);
    }
  }

  destroy() {
    this._stopLanguageUpdates?.();
    if (this._timerId) {
      clearInterval(this._timerId);
      this._timerId = null;
    }
    if (this._keydownHandler) {
      window.removeEventListener('keydown', this._keydownHandler);
      this._keydownHandler = null;
    }
    if (this.markersGroup && this.game?.scene) {
      this.game.scene.remove(this.markersGroup);
      this.markersGroup = null;
    }
    if (this.panel && this.panel.parentNode) {
      this.panel.parentNode.removeChild(this.panel);
      this.panel = null;
    }
    if (this.toggleBtn && this.toggleBtn.parentNode) {
      this.toggleBtn.parentNode.removeChild(this.toggleBtn);
      this.toggleBtn = null;
    }
    if (window.spawnChecker === this) {
      delete window.spawnChecker;
    }
    if (window.checkSpawns) {
      delete window.checkSpawns;
    }
    console.log('[SpawnCheckPlugin] Detached and cleaned up completely.');
  }
}

/** Attach the spawn checker to a game instance. */
export function attachSpawnChecker(game) {
  if (activePluginInstance) {
    activePluginInstance.destroy();
  }
  activePluginInstance = new SpawnCheckPlugin(game);
  window.spawnChecker = activePluginInstance;
  window.checkSpawns = () => activePluginInstance.runFullDiagnostic();
  return activePluginInstance;
}

/** Detach the checker and remove its UI and event handlers. */
export function detachSpawnChecker() {
  if (activePluginInstance) {
    activePluginInstance.destroy();
    activePluginInstance = null;
  }
}
