import { turnBossChase } from './bossChaseTurn.js';
import * as THREE from 'three';
import { Game } from './Game.js';
import { Player } from './Player.js';
import { Enemy } from './Enemy.js';
import { EnemyManager } from './EnemyManager.js';
import { UI } from './UI.js';
import { CONFIG } from './config.js';
import { registerBossChaseExtension } from './Patch2.js';
import { SpiderTank2 } from '../make_tank_glb/spider_tank2.js';
import { localizeElement, onLanguageChange, t } from './patchText.js';

// Rollback: remove only the Patch13 import in main.js, then reload/rebuild.
// Load after Patch10/12. This replaces the chase extension while retaining
// Patch2's encounter lifecycle and the other patches' weapons, wrecks and bursts.
const CHASE_GAP = 36;
const REAR_GAP = 18;
const BOSS_SPEED_RATIO = 0.8;
const AIR_HEIGHT = 26;
const UP = new THREE.Vector3(0, 1, 0);
const clamp = value => THREE.MathUtils.clamp(value, 0, 1);
const selections = new WeakMap();
const players = new WeakMap();
const managers = new WeakMap();
const variants = {
  'single-a': ['bossA'], 'single-b': ['bossB'], 'single-c': ['bossC'],
  'single-f': ['bossF'], 'double-f': ['bossF', 'bossF'], 'pair-af': ['bossA', 'bossF'],
  'single-e': ['bossE'], 'double-e': ['bossE', 'bossE'], 'pair-ae': ['bossA', 'bossE'],
  'double-a': ['bossA', 'bossA'], 'double-b': ['bossB', 'bossB'], 'double-c': ['bossC', 'bossC'],
  'pair-ab': ['bossA', 'bossB'], 'pair-ac': ['bossA', 'bossC'],
  'single-d': ['bossD'], 'double-d': ['bossD', 'bossD'], 'pair-ad': ['bossA', 'bossD'],
};
const randomBattleChoices = Object.keys(variants).filter(mode =>
  mode.startsWith('double-') || mode.startsWith('pair-'));

function reverseCurve(curve) {
  return {
    points: [...curve.points].reverse(),
    getPointAt: t => curve.getPointAt(1 - clamp(t)),
    getTangentAt: t => curve.getTangentAt(1 - clamp(t)).negate(),
    getUtoTmapping: t => 1 - curve.getUtoTmapping(1 - clamp(t)),
  };
}

function makeBoss(game, type, position) {
  const boss = new Enemy(game.scene, type === 'bossC' ? 'bossB' : type,
    position, game.difficulty, game.stageConfig);
  if (type !== 'bossC') return boss;
  boss.dispose();
  const spider = new SpiderTank2({ walkStrideLength: 8, gaitStrength: 1.6 });
  boss.type = 'bossC';
  boss.spiderTank = spider;
  boss.mesh = spider.group;
  boss.size = CONFIG.enemy.bossC.size;
  boss.mesh.scale.setScalar(boss.size / 6);
  boss.mesh.position.copy(position);
  boss.mesh.userData.displayName = 'Boss C';
  boss.mesh.userData.turret = spider.turret;
  boss.mesh.userData.muzzles = [spider.muzzle];
  boss.originalMaterials = [];
  boss.mesh.traverse(mesh => {
    if (!mesh.isMesh) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    boss.originalMaterials.push({ mesh, color: materials.map(material => material.color?.getHex()),
      emissive: materials.map(material => material.emissive?.getHex()) });
  });
  game.scene.add(boss.mesh);
  return boss;
}

function findEndpointOffset(game, session, footprints) {
  const curve = session.forwardStage.curve;
  const endpoint = curve.getPointAt(1);
  const tangent = curve.getTangentAt(1).setY(0).normalize();
  const side = new THREE.Vector3(tangent.z, 0, -tangent.x);
  const origin = curve.getPointAt(Math.max(0, 1 - session.chaseGap));
  const view = endpoint.clone().sub(origin).setY(0).normalize();
  const keepAhead = Math.min(18, session.chaseGap * session.chaseLength / 2);
  const candidates = [];
  for (const along of [0, -6, 6, -12, 12, -24, 24, -36, 36]) {
    for (const across of [0, -.5, .5, -1, 1, -1.5, 1.5, -2, 2]) {
      const offset = tangent.clone().multiplyScalar(along).addScaledVector(side, across * session.spacing);
      if (endpoint.clone().add(offset).sub(origin).dot(view) >= keepAhead) candidates.push(offset);
    }
  }
  candidates.sort((a, b) => a.lengthSq() - b.lengthSq());
  // Prefer room for entire models. Narrow streets may only accommodate their
  // central bodies; even then neither boss may stand inside a building.
  for (const clearance of [1, .6, 0]) {
    for (const offset of candidates) {
      const points = session.bosses.map((boss, index) => endpoint.clone().add(offset)
        .addScaledVector(side, (index === 0 ? 1 : -1) * session.spacing / 2)
        .setY((game.stageConfig.groundLevel || 0) + (boss.type === 'bossF' ? CONFIG.enemy.bossF.flightHeight : ['bossA','bossE'].includes(boss.type) ? AIR_HEIGHT : 2)));
      if (points.every((point, index) =>
        !game.stage.isInsideBuilding?.(point.x, point.z, Math.max(1, footprints[index] * clearance)) &&
        (!game.stage.hasClearSpawnLine || game.stage.hasClearSpawnLine(origin, point)))) return offset;
    }
  }
  // A bend can block the endpoint sight line even with both slots in the open.
  return candidates.find(offset => session.bosses.every((boss, index) => {
    const point = endpoint.clone().add(offset).addScaledVector(side, (index === 0 ? 1 : -1) * session.spacing / 2);
    return !game.stage.isInsideBuilding?.(point.x, point.z, 1);
  })) || new THREE.Vector3();
}

function slotPositions(session, progressOverride = null) {
  const curve = session.forwardStage.curve;
  const progress = progressOverride ?? 1 - session.bossProgress;
  const front = curve.getPointAt(clamp(progress));
  if (session.bosses.length === 1) return [front];

  // Rotate the separation from fore/aft to left/right without shrinking it
  // halfway through the transition. Both slots reach the same endpoint row.
  const angle = clamp((progress - 1) * session.chaseLength / CHASE_GAP + 1) * Math.PI / 2;
  const rearProgress = progress - session.spacing * Math.cos(angle) / session.chaseLength;
  const rear = curve.getPointAt(clamp(rearProgress));
  if (rearProgress < 0) rear.addScaledVector(curve.getTangentAt(0), rearProgress * session.chaseLength);
  const tangent = curve.getTangentAt(clamp(progress));
  const side = new THREE.Vector3(tangent.z, 0, -tangent.x).normalize();
  const lateral = session.spacing * Math.sin(angle) / 2;
  front.addScaledVector(side, lateral);
  rear.addScaledVector(side, -lateral);

  // Arc-length spacing alone can contract on a sharp bend. Reserve enough
  // horizontal space for both complete models, including rotors/legs/cannons.
  const separation = new THREE.Vector3().subVectors(rear, front).setY(0);
  const distance = separation.length();
  if (distance < session.spacing) {
    if (distance < 1e-6) separation.copy(tangent).setY(0).negate();
    rear.addScaledVector(separation.normalize(), session.spacing - distance);
  }
  const arrival = Math.sin(angle) ** 2;
  front.addScaledVector(session.endpointOffset, arrival);
  rear.addScaledVector(session.endpointOffset, arrival);
  return [front, rear];
}

function installMovement(game, session, boss, slot) {
  boss.bossFModel?.flight.setPhaseOffset(slot * 1.45);
  boss.routeControlled = true;
  boss.moveAmplitude = 0;
  boss.speed = 0;
  boss.stage = game.stage;
  boss.encounterIndex = session.encounterIndex;
  boss.isRouteEnemy = false;
  boss.onDestroyed = enemy => {
    game.enemyManager.recordDestroyed(enemy.type);
    game.enemyManager.bossController.enemy = session.bosses.find(candidate => candidate.alive) || enemy;
    game.effects.createBossDeathExplosions(enemy);
  };

  // Bounds in the unrotated model's coordinates retain the spider's raised
  // hit center. Never share a Sphere/center vector between the two bosses.
  boss.mesh.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(boss.mesh);
  const centerOffset = bounds.getCenter(new THREE.Vector3()).sub(boss.mesh.position);
  const extent = bounds.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  boss.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());
  const footprint = Math.hypot(Math.abs(centerOffset.x) + extent.x, Math.abs(centerOffset.z) + extent.z);
  const attackInterval = boss.getConfiguredAttackInterval?.() ?? boss.attackInterval;
  boss.update = function (dt, playerPosition, camera) {
    // Patch8 owns dead models; touching a dead spider's removed rig here
    // would stop the surviving boss's battle with an exception.
    if (!this.alive) return Enemy.prototype.update.call(this, dt, playerPosition, camera);
    if(this.type==='bossF'&&!(dt>0)&&this.bossFModel.flight.active)return null;
    const point = (session.bossFPoints?.get(this) || slotPositions(session)[slot]).clone();
    point.y = (game.stageConfig.groundLevel || 0) + (this.type === 'bossF' ? CONFIG.enemy.bossF.flightHeight : ['bossA','bossE'].includes(this.type) ? AIR_HEIGHT : 0);
    if(this.type==='bossF')point.y=Math.max((game.stageConfig.groundLevel||0)+6,point.y+this.bossFModel.flight.heightOffset);
    const travel = dt > 0 ? Math.hypot(point.x - this.mesh.position.x, point.z - this.mesh.position.z) : 0;
    const tangent = session.forwardStage.curve.getTangentAt(this.type==='bossF' ? this.bossFModel.flight.progress ?? 1-session.bossProgress : 1-session.bossProgress);
    if (this.type !== 'bossD') this.mesh.rotation.y = Math.atan2(tangent.x, tangent.z);
    this.basePosition.copy(point);
    this.mesh.position.copy(point);
    this.groundLevel = point.y;
    if (dt === 0) this.walker?.primePosition();
    this.mesh.updateMatrixWorld(true);
    const spider = this.spiderTank;
    if (dt > 0 && spider) {
      spider.isMoving = travel > 1e-6;
      if (playerPosition) {
        spider.aimAt(playerPosition);
        const difference = spider.turretTargetAngle - spider.turret.rotation.y;
        spider.turretTargetAngle = spider.turret.rotation.y + Math.atan2(Math.sin(difference), Math.cos(difference));
      }
      spider.update(dt, travel);
    }
    // Suppress the tank's free roaming (and its expensive visibility search),
    // while still letting Enemy update its turret, hit flash and attack timer.
    if (this.type === 'bossB') {
      this.bossRoamTarget ??= new THREE.Vector3();
      this.bossRoamTarget.copy(point).addScaledVector(tangent, 10);
      this.bossRoamTimer = Infinity;
      for (const wheel of this.mesh.userData.roadWheels || []) wheel.rotation.y += travel * 0.65;
    }
    const attack = dt > 0 ? Enemy.prototype.update.call(this, dt, playerPosition, camera) : null;
    this.mesh.position.copy(point);
    this.mesh.updateMatrixWorld(true);
    this.boundingSphere.center.copy(centerOffset).applyAxisAngle(UP, this.mesh.rotation.y).add(point);
    if (attack && spider) {
      spider.fireMainCannon();
      const muzzles = this.mesh.userData.muzzles || [];
      const muzzle = muzzles[this.bossShotIndex % muzzles.length];
      this.bossShotIndex += 1;
      attack.origin = muzzle ? muzzle.getWorldPosition(new THREE.Vector3()) : point.clone();
      attack.target = playerPosition.clone();
    }
    return attack;
  };
  return { footprint, attackInterval };
}

function ensureBosses(game, session) {
  if (!session.boss || session.bosses) return;
  const manager = game.enemyManager;
  const types = variants[selections.get(game)] || variants['single-c'];
  const original = session.boss;
  session.encounterIndex = original.encounterIndex;
  session.bosses = types.map(type => type === 'bossC' && !session.reusedSpider
    ? (session.reusedSpider = true, original)
    : makeBoss(game, type, original.mesh.position.clone()));
  if (!session.bosses.includes(original)) {
    original.dispose();
    manager.engagementEnemies = manager.engagementEnemies.filter(enemy => enemy !== original);
    manager.enemies = manager.enemies.filter(enemy => enemy !== original);
  }
  // Replace the temporary Patch2 spawn log with one entry for each actual boss.
  manager.spawnHistory = manager.spawnHistory.filter(entry => entry.encounterIndex !== original.encounterIndex);
  session.boss = session.bosses[0];
  manager.bossController.enemy = session.boss;
  if (types.length === 1 && types[0] === 'bossC') {
    session.attackIntervals = [session.attackInterval];
  } else {
    const properties = session.bosses.map((boss, index) => installMovement(game, session, boss, index));
    session.spacing = Math.max(REAR_GAP, properties.reduce((sum, value) => sum + value.footprint, 0) + 2);
    session.minBossSeparation=session.spacing;
    if(types.length===2&&session.bosses.some(boss=>boss.type==='bossF')) {
      const flight=CONFIG.enemy.bossF.dragonflyFlight;
      session.spacing+=2*flight.railBufferDistance;
      session.chaseGap=Math.min(.9,(session.spacing+flight.playerKeepOutDistance+flight.railBufferDistance)/session.chaseLength);
      session.bossProgress=Math.min(session.bossProgress,1-session.chaseGap);
    }
    session.attackIntervals = properties.map(value => value.attackInterval);
    if (types.length === 2) session.endpointOffset = findEndpointOffset(game, session, properties.map(value => value.footprint));
  }
  manager.engagementEnemies = manager.engagementEnemies.filter(enemy => !session.bosses.includes(enemy)).concat(session.bosses);
  manager.enemies = manager.enemies.filter(enemy => !session.bosses.includes(enemy)).concat(session.bosses);
  for (const boss of session.bosses) {
    boss.update(0, game.player.mesh.position, game.camera);
    manager.spawnHistory.push({ type: boss.type, position: boss.mesh.position.clone(), spawnProgress: 1,
      encounterIndex: boss.encounterIndex, isRouteEnemy: false, timestamp: Date.now() });
  }
}

registerBossChaseExtension({
  prepare(game, session) {
    const points = game.stageConfig.bossRoute?.pathPoints;
    const curve = points
      ? new THREE.CatmullRomCurve3(points.map(point => new THREE.Vector3(...point)), false, 'catmullrom', 0.5)
      : reverseCurve(game.stage.curve);
    const totalLength = points ? curve.getLength() : game.stageConfig.totalLength;
    const forwardStage = Object.create(game.stage);
    forwardStage.curve = curve;
    forwardStage.config = { ...game.stageConfig, totalLength, finishProgress: 1 };
    session.forwardStage = forwardStage;
    session.chaseStage = { curve: reverseCurve(curve) };
    session.playerChaseProgress = 0;
    session.chaseLength = totalLength;
    const multipleBosses = variants[selections.get(game)]?.length === 2;
    session.chaseGap = Math.min(CHASE_GAP / totalLength, multipleBosses ? 0.9 : 0.15);
    session.bossProgress = points || selections.get(game) !== 'single-c' ? 1 - session.chaseGap : 1;
    players.set(game.player, { game, session });
    managers.set(game.enemyManager, { game, session });
  },

  updatePlayer(player, session, updateRail, dt, input, effects, stage) {
    const { game } = players.get(player);
    ensureBosses(game, session);
    turnBossChase(session, dt);
    const living=session.bosses.filter(boss=>boss.alive);
    const baseSpeed=stage.config.railSpeed*BOSS_SPEED_RATIO;
    const soloF=session.bosses.length===1&&living[0]?.type==='bossF';
    if(soloF) {
      session.bossProgress=1-living[0].bossFModel.flight.advance(dt,{progress:1-session.bossProgress,length:session.chaseLength,baseSpeed});
    } else {
      session.bossProgress=Math.max(0,session.bossProgress-baseSpeed*dt/session.chaseLength);
    }
    // F's bounded personal progress is planned once before player/enemy updates.
    // Non-F slots continue at their original constant chase speed.
    const nominal=1-session.bossProgress,nominalPoints=slotPositions(session),planned=nominalPoints.map(point=>point.clone());
    session.bossFPoints=new Map();
    session.bosses.forEach((boss,slot)=>{
      if(!boss.alive||boss.type!=='bossF')return;
      const flight=boss.bossFModel.flight;
      if(!soloF) {
        const buffer=flight.settings.railBufferDistance/session.chaseLength;
        if(flight.settings.enabled) {
          flight.advance(dt,{progress:nominal,length:session.chaseLength,baseSpeed,
            minProgress:Math.max(0,nominal-buffer),maxProgress:Math.min(1,nominal+buffer)});
        } else {
          flight.active=true;flight.progress=nominal;flight.heightOffset=0;flight.pitch=0;flight.bank=0;flight.phase='cruise';
        }
      }
      planned[slot]=slotPositions(session,flight.progress)[slot];
      session.bossFPoints.set(boss,planned[slot]);
    });
    if(session.bosses.length===2&&living.length===2&&
        Math.hypot(planned[0].x-planned[1].x,planned[0].z-planned[1].z)<session.minBossSeparation-1e-6) {
      session.bosses.forEach((boss,slot)=>{
        if(boss.type!=='bossF')return;
        boss.bossFModel.flight.progress=nominal;
        session.bossFPoints.set(boss,nominalPoints[slot]);
      });
    }
    const config = player.stageConfig;
    player.railProgress = session.playerChaseProgress;
    let followLimit=Math.max(0,nominal-session.chaseGap);
    session.bosses.forEach((boss,slot)=>{
      if(!boss.alive||boss.type!=='bossF')return;
      const flight=boss.bossFModel.flight;
      const angle=clamp((flight.progress-1)*session.chaseLength/CHASE_GAP+1)*Math.PI/2;
      const rearOffset=slot===1?session.spacing*Math.cos(angle)/session.chaseLength:0;
      followLimit=Math.min(followLimit,flight.progress-rearOffset-flight.settings.playerKeepOutDistance/session.chaseLength);
    });
    if (session.bossProgress === 0) followLimit = 1;
    try {
      updateRail.call(player, dt, input, effects, session.forwardStage, stage.config.railSpeed, {
        fixedHover: false,
        combatLookTarget: session.bosses.some(boss => boss.alive && ['bossE','bossF'].includes(boss.type))
          ? session.bosses.filter(boss => boss.alive).reduce((target, boss, _, alive) =>
              target.addScaledVector(boss.mesh.position, 1 / alive.length), new THREE.Vector3())
          : null,
        maxProgress: Math.max(session.playerChaseProgress,followLimit),
      });
      session.playerChaseProgress = player.railProgress;
    } finally {
      player.railProgress = 1;
      player.stageConfig = config;
    }
  },
});

function forgetBattle(game) {
  players.delete(game.player);
  managers.delete(game.enemyManager);
  selections.delete(game);
}

const startGame = Game.prototype._startGame;
Game.prototype._startGame = function (difficulty = 'hard', options = {}) {
  forgetBattle(this);
  const choice = Object.hasOwn(variants, options.bossBattle) ? options.bossBattle
    : ['easy', 'hard'].includes(difficulty)
      ? randomBattleChoices[Math.floor(Math.random() * randomBattleChoices.length)]
      : 'single-f';
  selections.set(this, choice);
  return startGame.call(this, difficulty, options);
};

const checkSpawns = EnemyManager.prototype.checkSpawns;
EnemyManager.prototype.checkSpawns = function (...args) {
  const result = checkSpawns.apply(this, args);
  const context = managers.get(this);
  if (context) ensureBosses(context.game, context.session);
  return result;
};

const isFinished = Player.prototype.isFinished;
Player.prototype.isFinished = function () {
  const context = players.get(this);
  if (context?.session.bosses) return context.session.bosses.every(boss => !boss.alive);
  return isFinished.call(this);
};

const restartGame = Game.prototype._restartGame;
Game.prototype._restartGame = function (...args) {
  forgetBattle(this);
  return restartGame.apply(this, args);
};

// Buttons/styles are installed at runtime, keeping index.html and UI.js intact.
function installButtons(ui) {
  if (ui.startScreen.querySelector('[data-patch13-battles]')) return;
  const original = ui.startScreen.querySelector('[data-start-last-boss]');
  if (!original) return;
  const panel = document.createElement('div');
  panel.dataset.patch13Battles = '';
  const buttons = [];
  for (const [mode, combinations] of [
    ['single', ['a', 'b', 'c', 'd', 'e', 'f']],
    ['double', ['a', 'b', 'c', 'd', 'e', 'f']],
    ['pair', ['ab', 'ac', 'ad', 'ae', 'af']],
  ]) {
    const row = document.createElement('section');
    const heading = document.createElement('div');
    heading.className = 'patch13-heading';
    heading.dataset.i18n = `patch.battle.heading.${mode}`;
    localizeElement(heading);
    row.appendChild(heading);
    for (const combination of combinations) {
      const button = mode === 'single' && combination === 'c' ? original : document.createElement('button');
      button.className = 'difficulty-button';
      button.type = 'button';
      button.dataset.patch13Boss = `${mode}-${combination}`;
      button.removeAttribute('data-i18n');
      button.removeAttribute('data-i18n-aria-label');
      buttons.push({ button, mode, combination });
      row.appendChild(button);
    }
    panel.appendChild(row);
  }
  const updateLabels = () => {
    for (const { button, mode, combination } of buttons) {
      const boss = t(`patch.battle.boss.${combination}`);
      button.textContent = t('patch.battle.button', { boss });
      button.setAttribute('aria-label', t('patch.battle.choice', { mode: t(`patch.battle.${mode}`), boss }));
    }
  };
  updateLabels();
  onLanguageChange(updateLabels);
  ui.startScreen.querySelector('#difficulty-options').after(panel);
  const style = document.createElement('style');
  style.textContent = `
    #start-screen { box-sizing: border-box; justify-content: flex-start; pointer-events: auto; }
    #start-screen > * { flex-shrink: 0; }
    #start-screen h1 { margin: 0 0 10px; font-size: clamp(28px, 5vw, 48px); }
    [data-patch13-battles] { width: min(820px, 92vw); margin-top: 14px; flex-shrink: 0; }
    [data-patch13-battles] section { display: flex; justify-content: center; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
    .patch13-heading { flex-basis: 100%; text-align: center; color: #b9f4ff; font: 13px sans-serif; }
    [data-patch13-battles] button { padding: 9px 12px; font-size: 14px; }
    [data-patch13-battles] button:disabled { opacity: .45; cursor: wait; }
  `;
  document.head.appendChild(style);
}

function syncButtons(ui) {
  const disabled = ui.difficultyButtons.find(button => button.dataset.difficulty === 'easy')?.disabled ?? true;
  ui.startScreen.querySelectorAll('[data-patch13-boss]').forEach(button => { button.disabled = disabled; });
}

const setUnlocked = UI.prototype.setUnlockedDifficulties;
UI.prototype.setUnlockedDifficulties = function (...args) {
  installButtons(this);
  const result = setUnlocked.apply(this, args);
  syncButtons(this);
  return result;
};

const waitForStage = Game.prototype._waitForStage;
Game.prototype._waitForStage = function (...args) {
  const result = waitForStage.apply(this, args);
  syncButtons(this.ui);
  return result;
};

const onClick = Game.prototype._onClick;
Game.prototype._onClick = function (event) {
  const button = this.state === 'start' && event.target.closest?.('[data-patch13-boss]');
  if (button) {
    if (!button.disabled) {
      this.audio.init();
      this._startGame('easy', { startAtBoss: 'final', bossBattle: button.dataset.patch13Boss });
    }
    return;
  }
  return onClick.call(this, event);
};
