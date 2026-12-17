import * as THREE from 'three';
import { CONFIG } from './config.js';
import { getRailTurnSpeedMultiplier } from './railTurn.js';
import { updateAltitudeMotion } from './altitudeMotion.js';

const PLAYER_HELI_SCALE = 4 / 7;

// Build player helicopter from primitives
function createPlayerHeliMesh() {
  const group = new THREE.Group();

  // Body
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(2, 1, 4),
    new THREE.MeshPhongMaterial({ color: 0x336633 })
  );
  group.add(body);

  // Cockpit
  const cockpit = new THREE.Mesh(
    new THREE.SphereGeometry(0.8, 8, 8),
    new THREE.MeshPhongMaterial({ color: 0x336699, transparent: true, opacity: 0.6 })
  );
  cockpit.position.set(0, 0.3, 1.5);
  group.add(cockpit);

  // Tail
  const tail = new THREE.Mesh(
    new THREE.BoxGeometry(0.4, 0.4, 3),
    new THREE.MeshPhongMaterial({ color: 0x336633 })
  );
  tail.position.set(0, 0.1, -3);
  group.add(tail);

  // Tail fin
  const fin = new THREE.Mesh(
    new THREE.BoxGeometry(0.1, 1.2, 0.6),
    new THREE.MeshPhongMaterial({ color: 0x336633 })
  );
  fin.position.set(0, 0.7, -4.2);
  group.add(fin);

  // Main rotor
  const rotor1 = new THREE.Mesh(
    new THREE.BoxGeometry(7, 0.05, 0.35),
    new THREE.MeshPhongMaterial({ color: 0x555555 })
  );
  rotor1.position.y = 1;
  rotor1.name = 'mainRotor';
  group.add(rotor1);

  const rotor2 = new THREE.Mesh(
    new THREE.BoxGeometry(0.35, 0.05, 7),
    new THREE.MeshPhongMaterial({ color: 0x555555 })
  );
  rotor2.position.y = 1;
  rotor2.name = 'mainRotor2';
  group.add(rotor2);

  // Skids
  const skidMat = new THREE.MeshPhongMaterial({ color: 0x222222 });
  const skidGeo = new THREE.BoxGeometry(0.1, 0.1, 2.5);
  const sL = new THREE.Mesh(skidGeo, skidMat);
  sL.position.set(-0.8, -0.7, 0);
  group.add(sL);
  const sR = new THREE.Mesh(skidGeo, skidMat);
  sR.position.set(0.8, -0.7, 0);
  group.add(sR);

  // Machine gun (mounted on the side)
  const gun = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08, 0.06, 2),
    new THREE.MeshPhongMaterial({ color: 0x222222 })
  );
  gun.rotation.x = Math.PI / 2;
  gun.position.set(0.8, -0.3, 1.5);
  gun.name = 'gun';
  group.add(gun);

  // Gun muzzle position marker (invisible, used for flash)
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0.8, -0.3, 2.6);
  muzzle.name = 'muzzle';
  group.add(muzzle);

  // Scale every part and the muzzle together to a 4 m main rotor span.
  group.scale.setScalar(PLAYER_HELI_SCALE);
  return group;
}

export class Player {
  constructor(scene, camera, stageConfig) {
    this.scene = scene;
    this.camera = camera;
    this.stageConfig = stageConfig;

    // Create helicopter mesh
    this.mesh = createPlayerHeliMesh();
    this.mesh.position.set(0, this.stageConfig.playerHeight, 0);
    this.mesh.visible = false;
    scene.add(this.mesh);
    this.entranceDisplayTimer = 0;
    this.entranceDisplayDuration = 1.8;

    // Rail position (automatic movement)
    this.railProgress = 0; // 0 to finishProgress
    this.railPosition = new THREE.Vector3(0, this.stageConfig.playerHeight, 0);
    this.snapCameraOnNextUpdate = false;
    this.hidePlayerMesh = false;
    this.appliedCameraShake = new THREE.Vector3();
    this.wasCombatView = false;
    this.cameraDeparture = null;

    // Aim state
    this.aimX = 0;
    this.aimY = 0;
    this.targetAimX = 0;
    this.targetAimY = 0;

    // Weapon state
    this.fireTimer = 0;
    this.recoilOffset = 0;

    // Player state
    this.lives = CONFIG.player.maxLives;
    this.invincibleTimer = 0;
    this.score = 0;

    // Camera target (for aiming look direction)
    this.aimWorldTarget = new THREE.Vector3();

    // Raycaster for shooting
    this.raycaster = new THREE.Raycaster();
    this.hoverTurnTime = 0;
    this.flightMotionTime = 0;
    this.combatMotionBlend = 0;
    this.bankAngle = 0;
    this.bankRate = 0;
    this.turnPhase = 'straight';
  }

  getMuzzleWorldPosition() {
    const muzzle = this.mesh.getObjectByName('muzzle');
    if (muzzle) {
      const pos = new THREE.Vector3();
      muzzle.getWorldPosition(pos);
      return pos;
    }
    return this.mesh.localToWorld(new THREE.Vector3(0.8, -0.3, 2.6));
  }

  getMissileLaunchPosition() {
    if (this.stageConfig.lowFlight !== true) return this.getMuzzleWorldPosition();
    // Low flight uses a camera close behind the hidden helicopter. Its model
    // muzzle can be beyond a nearby aim target or offscreen when banking.
    this.camera.updateMatrixWorld(true);
    const position = this.camera.localToWorld(new THREE.Vector3(0.25, -0.2, -0.6));
    position.y = Math.max(position.y, this.stageConfig.groundLevel + 0.35);
    return position;
  }

  update(dt, input, effects, stage, targetSpeed = this.stageConfig.railSpeed, {
    fixedHover = false,
    altitudeHover = fixedHover,
    maxProgress = this.stageConfig.finishProgress,
    hoverHeading = null,
    hoverLookTarget = null,
    combatLookTarget = null,
    hoverFov = null,
  } = {}) {
    this.stageConfig = stage.config;
    if (this.entranceDisplayTimer > 0) {
      this.entranceDisplayTimer = Math.max(0, this.entranceDisplayTimer - dt);
    }
    const showingEntrance = this.entranceDisplayTimer > 0;

    // Invincibility timer
    if (this.invincibleTimer > 0) {
      this.invincibleTimer -= dt;
    }
    // Gameplay uses a first-person view. Entrance and movement-resume
    // animations must not put the helicopter between the camera and targets.
    // Keep its transform and muzzle active for weapons; the title flight
    // explicitly enables the model outside this update.
    this.mesh.visible = false;

    // Smooth speed transition for hovering
    if (this.currentSpeed === undefined) this.currentSpeed = this.stageConfig.railSpeed;
    this.currentSpeed += (targetSpeed - this.currentSpeed) * 5.0 * dt;

    const movementSpeed = this.currentSpeed * (
      fixedHover ? 1 : getRailTurnSpeedMultiplier(stage.curve, this.railProgress)
    );

    // Rail movement (automatic forward)
    if (!fixedHover) {
      this.railProgress = Math.min(
        this.railProgress + (movementSpeed * dt) / this.stageConfig.totalLength,
        maxProgress,
        this.stageConfig.finishProgress
      );
    }

    // Use spline curve from stage for position
    const pathProgress = Math.min(1, this.railProgress);
    const pathPoint = this._getRailPoint(stage, this.railProgress);
    const pathTangent = stage.curve.getTangentAt(pathProgress);

    this.railPosition.copy(pathPoint);
    this.altitudeState ??= {};
    this.railPosition.y = updateAltitudeMotion(this.altitudeState, this.stageConfig.altitudeMotion,
      pathPoint.y, this.mesh.position.y, altitudeHover, dt, pathPoint);
    // Use elapsed time: the rail progress is stationary during engagements.
    this.flightMotionTime += dt;
    // Keep the slow lateral sway for low-altitude engagement points only.
    // Stage-specific combat positioning is declared by the optional feature
    // set, so the city flight code does not need to know stage IDs.
    const lowAltitudeEngagement = fixedHover
      && this.stageConfig.stageFeatures?.lowAltitudeCombatMotion !== false
      && pathPoint.y <= 6;
    const motionActive = lowAltitudeEngagement;
    this.combatMotionBlend += ((motionActive ? 1 : 0) - this.combatMotionBlend)
      * (1 - Math.exp(-2.5 * dt));
    const motionTime = this.flightMotionTime;
    const motionBlend = this.combatMotionBlend;
    const lateralMotion = new THREE.Vector3(pathTangent.z, 0, -pathTangent.x).normalize()
      .multiplyScalar(Math.sin(motionTime * Math.PI * 2 / 8) * 0.35 * motionBlend);
    this.railPosition.add(lateralMotion);
    // Preserve the smoothed rail-following motion while arriving at and
    // holding an engagement point.
    this.mesh.position.lerp(this.railPosition, 0.1);

    // Aim smoothing
    this.targetAimX = input.smoothX * CONFIG.player.aimSensitivity;
    this.targetAimY = input.smoothY * CONFIG.player.aimSensitivity;
    this.aimX += (this.targetAimX - this.aimX) * 0.3;
    this.aimY += (this.targetAimY - this.aimY) * 0.3;

    // Helicopter tilt and base rotation
    // Base rotation from tangent
    if (targetSpeed < 1) this.hoverTurnTime += dt;
    else this.hoverTurnTime = 0;
    const hoverYaw = targetSpeed < 1 ? Math.sin(this.hoverTurnTime * 1.45) * 0.16 : 0;
    const routeYaw = Math.atan2(pathTangent.x, pathTangent.z);
    const focusedHover = fixedHover && hoverLookTarget;
    const combatView = Boolean(focusedHover || combatLookTarget || fixedHover);
    if (this.wasCombatView && !combatView && !this.snapCameraOnNextUpdate) {
      this.cameraDeparture = {
        rotation: this.camera.quaternion.clone(),
        fov: this.camera.fov,
        elapsed: 0,
      };
    }
    if (combatView || this.snapCameraOnNextUpdate) this.cameraDeparture = null;
    this.wasCombatView = combatView;
    const departure = this.cameraDeparture;
    if (departure) departure.elapsed = Math.min(0.8, departure.elapsed + dt);
    const departureProgress = departure ? departure.elapsed / 0.8 : 1;
    const departureBlend = departureProgress * departureProgress * (3 - 2 * departureProgress);
    if (focusedHover && Number.isFinite(hoverFov)) {
      this.hoverBaseFov ??= this.camera.fov;
      if (this.camera.fov !== hoverFov) {
        this.camera.fov = hoverFov;
        this.camera.updateProjectionMatrix();
      }
    } else if (this.hoverBaseFov != null) {
      this.camera.fov = departure
        ? THREE.MathUtils.lerp(departure.fov, this.hoverBaseFov, departureBlend)
        : this.hoverBaseFov;
      if (departureProgress >= 1) this.hoverBaseFov = null;
      this.camera.updateProjectionMatrix();
    }
    const facingOffset = focusedHover
      ? Math.atan2(hoverLookTarget.x - this.mesh.position.x, hoverLookTarget.z - this.mesh.position.z) - routeYaw
      : fixedHover && Number.isFinite(hoverHeading)
      ? hoverHeading - routeYaw
      : hoverYaw;
    const targetRotY = routeYaw + facingOffset;

    // Dynamic banking based on curve and speed
    // If targetSpeed is high, we bank more aggressively on curves
    const beforeTangent = stage.curve.getTangentAt(Math.max(0, pathProgress - 0.008));
    const afterTangent = stage.curve.getTangentAt(Math.min(1, this.railProgress + 0.008));
    const turnForce = afterTangent.x - beforeTangent.x;
    const speedRatio = THREE.MathUtils.clamp(movementSpeed / this.stageConfig.railSpeed, 0, 1.4);
    // Curve curvature indicates both turn direction and severity. Increase the
    // visible bank at speed so tight moving turns read clearly to the player.
    const bankTarget = focusedHover ? 0 : THREE.MathUtils.clamp(
      (pathTangent.x * -0.8 + turnForce * 5.2) * speedRatio,
      -0.72,
      0.72
    ) * 1.5;
    const previousBank = this.bankAngle;
    this.bankAngle += (bankTarget - this.bankAngle) * (1 - Math.exp(-4.5 * dt));
    this.bankRate = (this.bankAngle - previousBank) / Math.max(dt, 0.001);
    this.turnPhase = Math.abs(bankTarget) < 0.07
      ? (Math.abs(this.bankAngle) > 0.07 ? 'rollout' : 'straight')
      : (Math.abs(this.bankAngle) + 0.015 < Math.abs(bankTarget) ? 'rollin' : 'turn');

    // Add aim tilts on top of base rotation
    this.mesh.rotation.y = targetRotY - this.aimX * 0.15;
    this.mesh.rotation.x = this.aimY * 0.2 + (pathTangent.y * 0.5) + 0.15; // Natural pitch down
    this.mesh.rotation.z = this.aimX * 0.1 + this.bankAngle; // Bank along curves

    // Rotate rotors
    this.mesh.traverse(child => {
      if (child.name === 'mainRotor' || child.name === 'mainRotor2') {
        child.rotation.y += dt * 30;
      }
    });

    // Recoil recovery
    this.recoilOffset *= CONFIG.weapon.recoilRecovery;

    // Fire timer
    if (this.fireTimer > 0) {
      this.fireTimer -= dt;
    }

    // Camera positioning
    // Higher and further back to see the ground over the helicopter
    const cityBlend = 1 - Math.min(1, this.railProgress / 0.43);
    const cameraOffset = new THREE.Vector3(
      Math.sin(this.railProgress * 38) * 5 * cityBlend,
      5 + Math.sin(this.railProgress * 27) * 2.5 * cityBlend + (showingEntrance ? 1.5 : 0),
      showingEntrance ? 18 : 12
    );
    // Transform offset by targetRotY so camera stays behind helicopter even when turning
    cameraOffset.applyAxisAngle(new THREE.Vector3(0, 1, 0), targetRotY);
    const cameraTarget = this.mesh.position.clone().add(cameraOffset);

    // Local +Z is forward, so screen-right is local -X.
    // Camera follows aim slightly (aligned with helicopter facing)
    const aimOffset = new THREE.Vector3(
      -this.aimX * CONFIG.player.cameraFollowAmount,
      this.aimY * CONFIG.player.cameraFollowAmount * 0.5,
      0
    ).applyAxisAngle(new THREE.Vector3(0, 1, 0), targetRotY);
    cameraTarget.add(aimOffset);
    const lowFlight = this.stageConfig.lowFlight === true;
    if (lowFlight || focusedHover) {
      // Follow the safe rail behind the player instead of rising over nearby roofs.
      const cameraProgress = Math.max(0, pathProgress - 3 / this.stageConfig.totalLength);
      cameraTarget.copy(stage.curve.getPointAt(cameraProgress));
      cameraTarget.add(lateralMotion);
      cameraTarget.y = this.mesh.position.y + 0.6;
    }
    if (!lowFlight && stage.isInsideBuilding?.(cameraTarget.x, cameraTarget.z, 1)) {
      // Resolve camera obstruction horizontally along the rail, never over a roof.
      cameraTarget.copy(this._getRailPoint(stage, Math.max(0, this.railProgress - 3 / this.stageConfig.totalLength)));
      cameraTarget.y += 0.6;
    }

    // Look along the curved rail itself; tangent extrapolation points through
    // buildings on tight turns and leaves staged enemies outside the screen.
    const lookAhead = lowFlight ? 10 / this.stageConfig.totalLength : 0.035 * cityBlend + 0.03 * (1 - cityBlend);
    const lookPoint = this._getRailPoint(stage, this.railProgress + lookAhead);
    const lookOffset = lookPoint.clone().sub(this.mesh.position).applyAxisAngle(new THREE.Vector3(0, 1, 0), facingOffset);

    const aimLookOffset = new THREE.Vector3(
      -this.aimX * 30,
      this.aimY * 25,
      0
    ).applyAxisAngle(new THREE.Vector3(0, 1, 0), targetRotY);

    let cameraLookTarget = new THREE.Vector3(
      this.mesh.position.x + lookOffset.x + aimLookOffset.x + Math.sin(this.railProgress * 42) * 2.5 * cityBlend,
      Math.max(this.stageConfig.groundLevel + 0.5, lookPoint.y - 2) + aimLookOffset.y + Math.cos(this.railProgress * 31) * 1.2 * cityBlend,
      this.mesh.position.z + lookOffset.z + aimLookOffset.z
    );
    if (lowFlight) {
      cameraLookTarget.set(
        this.mesh.position.x + lookOffset.x + aimLookOffset.x,
        lookPoint.y + this.mesh.position.y - pathPoint.y + aimLookOffset.y,
        this.mesh.position.z + lookOffset.z + aimLookOffset.z
      );
    }
    if (focusedHover) cameraLookTarget.copy(hoverLookTarget).add(aimLookOffset);
    if (combatLookTarget) cameraLookTarget.copy(combatLookTarget).add(aimLookOffset);

    // Remove last frame's shake before following the target so transient
    // camera motion cannot accumulate in the camera's base position.
    this.camera.position.sub(this.appliedCameraShake);
    this.appliedCameraShake.set(0, 0, 0);

    if (this.snapCameraOnNextUpdate) {
      // Snap to the calculated framing after returning from a title flight.
      this.camera.position.copy(cameraTarget);
      this.snapCameraOnNextUpdate = false;
    } else {
      this.camera.position.lerp(cameraTarget, CONFIG.player.cameraFollowSpeed + 0.05);
    }

    // Apply camera shake
    if (effects) {
      this.camera.position.add(effects.shakeOffset);
      this.appliedCameraShake.copy(effects.shakeOffset);
    }

    const lookTarget = cameraLookTarget;
    this.camera.lookAt(lookTarget);
    // Roll the view with the helicopter so the horizon and city visibly lean
    // into a fast turn, then ease back to level during roll-out.
    this.camera.rotateZ(focusedHover ? 0 : -this.bankAngle * (0.72 + cityBlend * 0.28));
    // Small rotor vibration remains visible even while looking at a fixed enemy.
    this.camera.rotateX(Math.sin(motionTime * 19) * 0.0015 * motionBlend);
    this.camera.rotateY(Math.sin(motionTime * 23) * 0.0012 * motionBlend);
    this.camera.rotateZ(Math.sin(motionTime * 11) * 0.002 * motionBlend);
    if (departure) {
      this.camera.quaternion.slerpQuaternions(
        departure.rotation, this.camera.quaternion.clone(), departureBlend
      );
      if (departureProgress >= 1) this.cameraDeparture = null;
    }

    // Calculate world aim target for effects
    this.aimWorldTarget.copy(lookTarget);

    // Refresh the camera transform before casting; rendering updates it later.
    this.camera.updateMatrixWorld(true);

    // Setup raycaster from camera through mouse position
    this.raycaster.setFromCamera(
      new THREE.Vector2(input.normalizedX, input.normalizedY),
      this.camera
    );
  }

  _getRailPoint(stage, progress) {
    const pathProgress = Math.min(1, progress);
    const point = stage.curve.getPointAt(pathProgress);
    if (progress > 1) {
      point.addScaledVector(stage.curve.getTangentAt(1), (progress - 1) * this.stageConfig.totalLength);
    }
    return point;
  }

  canFire() {
    return this.fireTimer <= 0;
  }

  fire() {
    this.fireTimer = CONFIG.weapon.fireRate;
    this.recoilOffset = CONFIG.weapon.recoilAmount;
  }

  takeDamage(amount) {
    if (this.invincibleTimer > 0) return false;
    this.lives -= amount;
    this.invincibleTimer = CONFIG.player.invincibleTime;
    return true;
  }

  addScore(points) {
    this.score += points;
  }

  isAlive() {
    return this.lives > 0;
  }

  isFinished() {
    return this.railProgress >= this.stageConfig.finishProgress;
  }

  reset(stage = null) {
    if (this.hoverBaseFov != null) {
      this.camera.fov = this.hoverBaseFov;
      this.hoverBaseFov = null;
      this.camera.updateProjectionMatrix();
    }
    this.altitudeState = {};
    this.wasCombatView = false;
    this.cameraDeparture = null;
    this.hidePlayerMesh = false;
    this.currentSpeed = this.stageConfig.railSpeed;
    this.snapCameraOnNextUpdate = true;
    this.railProgress = 0;
    this.hoverTurnTime = 0;
    this.flightMotionTime = 0;
    this.combatMotionBlend = 0;
    this.bankAngle = 0;
    this.bankRate = 0;
    this.turnPhase = 'straight';
    this.lives = CONFIG.player.maxLives;
    this.score = 0;
    this.invincibleTimer = 0;
    this.entranceDisplayTimer = 0;
    this.fireTimer = 0;
    this.recoilOffset = 0;
    this.mesh.position.set(0, this.stageConfig.playerHeight, 0);
    this.railPosition.set(0, this.stageConfig.playerHeight, 0);
    if (stage) {
      this.railPosition.copy(this._getRailPoint(stage, 0));
      this.mesh.position.copy(this.railPosition);
    }
    this.mesh.visible = false;
  }

  showEntrance() {
    this.entranceDisplayTimer = this.entranceDisplayDuration;
  }
}
