import assert from 'node:assert/strict';
import * as THREE from 'three';
import { turnBossChase, reverseChaseCurve } from '../src/bossChaseTurn.js';
import { BossFDragonflyFlight } from '../src/BossFModel.js';

const curve = new THREE.CatmullRomCurve3([
  new THREE.Vector3(0, 4, 0), new THREE.Vector3(0, 4, 100), new THREE.Vector3(80, 4, 160),
]);
const flight = new BossFDragonflyFlight();
flight.progress = 1;
flight.phase = 'endpoint';
const boss = { alive: true, hp: 123, attackInterval: 2, bossFModel: { flight } };
const session = { forwardStage: { curve }, chaseStage: { curve: reverseChaseCurve(curve) },
  bossProgress: 0, playerChaseProgress: 1, boss, bosses: [boss], phase: 'chase' };
assert.equal(turnBossChase(session, 0), false);
session.playerChaseProgress = .99;
assert.equal(turnBossChase(session, .05), false);
session.playerChaseProgress = 1;
assert.equal(turnBossChase(session, .05), true);
assert(session.forwardStage.curve.getPointAt(0).distanceTo(curve.getPointAt(1)) < 1e-9);
assert(session.forwardStage.curve.getPointAt(1).distanceTo(curve.getPointAt(0)) < 1e-9);
assert(session.forwardStage.curve.getTangentAt(.3).dot(curve.getTangentAt(.7)) < -.999);
assert.equal(session.playerChaseProgress, 0);
assert.equal(session.bossProgress, 1);
assert.equal(flight.progress, 0);
assert(flight.advance(.05, { progress: 0, length: curve.getLength(), baseSpeed: 20 }) > 0);
assert.equal(boss.hp, 123);
assert.equal(boss.attackInterval, 1.6);
session.bossProgress = 0;
session.playerChaseProgress = 1;
assert.equal(turnBossChase(session, .05), true);
assert(Math.abs(boss.attackInterval - 1.28) < 1e-12);
assert(session.forwardStage.curve.getPointAt(.4).distanceTo(curve.getPointAt(.4)) < 1e-9);
boss.alive = false;
session.bossProgress = 0;
session.playerChaseProgress = 1;
assert.equal(turnBossChase(session, .05), false);
console.log('Boss chase turnaround checks passed');
