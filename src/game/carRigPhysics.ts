import * as THREE from 'three';
import { clamp, DEG2RAD } from '../core/math';
import { World } from '../core/world';
import { PlayerPose } from '../core/renderPose';

export interface CarRigVisualState {
  enabled: boolean;
  /** Roll around local +Z axis (radians). Positive leans right (-X down), negative leans left (+X down). */
  rollRad: number;
  /** Pitch around local +X axis (radians). Positive dips front nose down (+Z down), negative squats rear down. */
  pitchRad: number;
  /** Vertical suspension heave (meters). */
  heaveY: number;
  /** Front wheel steering angle around local +Y axis (radians). Negative steers wheels right (-X). */
  steerRad: number;
}

export const RIG_NEUTRAL: CarRigVisualState = {
  enabled: false,
  rollRad: 0,
  pitchRad: 0,
  heaveY: 0,
  steerRad: 0,
};

const _cockpitRootEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _cockpitChassisEuler = new THREE.Euler(0, 0, 0, 'ZXY');
const _cockpitRootQuat = new THREE.Quaternion();
const _cockpitChassisQuat = new THREE.Quaternion();
const _cockpitWorldQuat = new THREE.Quaternion();
const _cockpitRootPosition = new THREE.Vector3();
const _cockpitPoint = new THREE.Vector3();
const _cockpitUp = new THREE.Vector3();

function expAlpha(rate: number, dt: number): number {
  return 1 - Math.exp(-rate * clamp(dt, 0.001, 0.05));
}

function wrapDegDelta(a: number, b: number): number {
  return ((a - b + 540) % 360) - 180;
}

/**
 * Second-order spring-damper solver for realistic suspension & camera inertia.
 */
class Spring1D {
  val = 0;
  vel = 0;

  reset(v = 0): void {
    this.val = v;
    this.vel = 0;
  }

  impulse(dv: number): void {
    this.vel += dv;
  }

  step(target: number, stiffness: number, damping: number, dt: number): number {
    const accel = (target - this.val) * stiffness - this.vel * damping;
    this.vel += accel * dt;
    this.val += this.vel * dt;
    return this.val;
  }
}

/**
 * Physically-driven car body suspension & steering dynamics:
 *  - Cornering body roll from centripetal force & steering demand
 *  - Longitudinal pitch (launch squat & braking nose-dive)
 *  - Vertical suspension heave, speed road-harmonic ripple & collision/curb rebound
 *  - Damped front wheel steering angle
 */
export class CarChassisDynamics {
  private rollSpring = new Spring1D();
  private pitchSpring = new Spring1D();
  private heaveSpring = new Spring1D();
  private steerSmoothed = 0;

  private prevAngle = 180;
  private prevVFwd = 0;
  private aFwdFiltered = 0;
  private yawRateFiltered = 0;
  private prevBumpId = -1;
  private time = 0;
  private initialized = false;

  readonly state: CarRigVisualState = {
    enabled: true,
    rollRad: 0,
    pitchRad: 0,
    heaveY: 0,
    steerRad: 0,
  };

  reset(angleDeg = 180): void {
    this.rollSpring.reset(0);
    this.pitchSpring.reset(0);
    this.heaveSpring.reset(0);
    this.steerSmoothed = 0;
    this.prevAngle = angleDeg;
    this.prevVFwd = 0;
    this.aFwdFiltered = 0;
    this.yawRateFiltered = 0;
    this.prevBumpId = -1;
    this.time = 0;
    this.initialized = true;
    this.state.rollRad = 0;
    this.state.pitchRad = 0;
    this.state.heaveY = 0;
    this.state.steerRad = 0;
  }

  update(
    w: World,
    rp: PlayerPose,
    dt: number,
    enabled: boolean,
    mode: number
  ): CarRigVisualState {
    if (!enabled) {
      this.state.enabled = false;
      this.state.rollRad = 0;
      this.state.pitchRad = 0;
      this.state.heaveY = 0;
      this.state.steerRad = 0;
      return this.state;
    }

    const safeDt = clamp(dt, 1 / 240, 0.05);
    this.time += safeDt;

    const angRad = rp.angle * DEG2RAD;
    const fwdX = Math.sin(angRad);
    const fwdY = -Math.cos(angRad);
    const rightX = -fwdY;
    const rightY = fwdX;
    const vFwd = w.player.v.x * fwdX + w.player.v.y * fwdY;

    if (!this.initialized) {
      this.reset(rp.angle);
      this.prevVFwd = vFwd;
    }

    if (this.prevBumpId !== w.bumpEventId) {
      if (this.prevBumpId >= 0) {
        this.rollSpring.impulse(w.bumpRollImpulse * 7.5);
        this.pitchSpring.impulse(w.bumpPitchImpulse * 7.5);
        this.heaveSpring.impulse(w.bumpHeaveImpulse * 6.0);
      }
      this.prevBumpId = w.bumpEventId;
    }

    const vLat = w.player.v.x * rightX + w.player.v.y * rightY;

    // Derive longitudinal acceleration directly from the continuous physics force vector w.player.a
    // rather than differentiating 60 Hz velocity across variable render dt (prevents 0/-28 braking judder).
    const rawAFwd = clamp(w.player.a.x * fwdX + w.player.a.y * fwdY, -28, 28);
    this.prevVFwd = vFwd;
    this.aFwdFiltered += (rawAFwd - this.aFwdFiltered) * expAlpha(12.5, safeDt);

    const dAngle = wrapDegDelta(rp.angle, this.prevAngle);
    this.prevAngle = rp.angle;
    const rawYawRateRad = clamp((dAngle * DEG2RAD) / safeDt, -3.5, 3.5);
    this.yawRateFiltered += (rawYawRateRad - this.yawRateFiltered) * expAlpha(14.0, safeDt);

    const liveDrive = mode === 2 || mode === 3 || mode === 5;

    // Front wheel visual steer angle (opposite sign of world clockwise steer so local +Z points right on steer > 0)
    const targetSteer = liveDrive ? clamp(-w.player.wheelAngle * 2.15, -0.44, 0.44) : 0;
    this.steerSmoothed += (targetSteer - this.steerSmoothed) * expAlpha(18, safeDt);

    // Cornering centripetal G + lateral drift slip -> body rolls OUTWARD
    // Turning right -> yawRateRad > 0 -> centrifugal push to left (+X) -> rollRad < 0
    const centripetalG = this.yawRateFiltered * vFwd;
    const driftRoll = clamp(vLat * 0.011, -0.025, 0.025);
    const steerRollBoost = clamp(w.player.wheelAngle * 0.045 * clamp(w.speed / 12, 0, 1), -0.022, 0.022);
    const targetRoll = liveDrive
      ? clamp(-centripetalG * 0.0082 - steerRollBoost - driftRoll, -0.070, 0.070)
      : 0;

    // Longitudinal acceleration squat & braking dive (+pitch = nose down), ramped smoothly to zero at standstill
    const brakeRamp = clamp((w.speed - 0.15) / 2.2, 0, 1);
    const brakeBias = w.player.braking ? 0.014 * brakeRamp : 0;
    const targetPitch = liveDrive
      ? clamp(-this.aFwdFiltered * 0.0032 + brakeBias, -0.032, 0.040)
      : 0;

    // Subtle suspension breathing + weight-shift heave + road undulation (shared rigidly with cockpit camera)
    const speedNorm = clamp(w.speed / 36, 0, 1);
    const roadRipple =
      liveDrive && w.speed > 1.5
        ? (Math.sin(this.time * 13.5) * 0.0045 + Math.cos(this.time * 22.0) * 0.0020) * speedNorm
        : 0;
    const squatDrop = -Math.abs(targetPitch) * 0.24 - Math.abs(targetRoll) * 0.14;
    const targetHeave = roadRipple + squatDrop;

    const roll = this.rollSpring.step(targetRoll, 96, 13.6, safeDt);
    const pitch = this.pitchSpring.step(targetPitch, 104, 14.8, safeDt);
    const heave = this.heaveSpring.step(targetHeave, 135, 17.0, safeDt);

    this.state.enabled = true;
    this.state.rollRad = clamp(roll, -0.095, 0.095);
    this.state.pitchRad = clamp(pitch, -0.055, 0.062);
    this.state.heaveY = clamp(heave, -0.07, 0.07);
    this.state.steerRad = this.steerSmoothed;
    return this.state;
  }
}

export interface CameraRigOutput {
  fov: number;
  near: number;
  pos: [number, number, number];
  tgt: [number, number, number];
  up: [number, number, number];
}

/**
 * Dynamic, speed- and inertia-reactive camera rig for both interior cockpit and
 * exterior chase views. Returns exact classic locked framing when disabled.
 */
export class CameraRigDynamics {
  private chaseYawRad = Math.PI;
  private chaseDist = 19.5;
  private chaseHeight = 5.0;
  private chaseFov = 20.0;
  private chaseRoll = 0;

  private shakeSpring = new Spring1D();
  private prevBumpId = -1;
  private prevMode = -1;
  private prevCamMode = -1;
  private time = 0;
  private initialized = false;

  readonly out: CameraRigOutput = {
    fov: 45,
    near: 0.12,
    pos: [0, 1, 0],
    tgt: [0, 1, 1],
    up: [0, 1, 0],
  };

  reset(w: World, rp: PlayerPose, cameraMode: number): void {
    this.chaseYawRad = w.poslist.lastAngle(0.09) * DEG2RAD;
    this.chaseDist = cameraMode === 2 ? 40 : 19.5;
    this.chaseHeight = cameraMode === 2 ? 12 : 5;
    this.chaseFov = 20;
    this.chaseRoll = 0;
    this.shakeSpring.reset(0);
    this.prevBumpId = w.bumpEventId;
    this.prevCamMode = cameraMode;
    this.initialized = true;
  }

  solveCockpit(
    w: World,
    rp: PlayerPose,
    rightDriver: boolean,
    eyeDist: number,
    eyeHeight: number,
    rig: CarRigVisualState,
    dt: number,
    enabled: boolean,
    mode: number
  ): CameraRigOutput {
    if (!this.initialized || this.prevCamMode !== 4 || (this.prevMode === 1 && mode !== 1)) {
      this.reset(w, rp, 4);
    }
    this.prevCamMode = 4;
    this.prevMode = mode;

    // Keep the original per-car cockpit calibration intact. The eye distance,
    // eye height, and driver-side offsets were tuned per vehicle to keep the
    // hood aligned with the fixed dashboard. Applying the newer suspension /
    // braking camera transform here makes that calibrated frame move and rotate.
    // Dynamic chassis and camera effects are therefore reserved for chase views.
    if (!enabled) {
      const side = rightDriver ? 1 : -1;
      const e1 = eyeDist - 1;
      const sx = -(rp.cy - rp.y);
      const sy = rp.cx - rp.x;

      this.out.pos[0] = rp.cx * eyeDist - rp.x * e1 + side * sx * 0.12;
      this.out.pos[1] = eyeHeight;
      this.out.pos[2] = rp.cy * eyeDist - rp.y * e1 + side * sy * 0.12;

      this.out.tgt[0] = rp.cx * 8.5 - rp.x * 7.5 + side * sx * 0.08;
      this.out.tgt[1] = eyeHeight;
      this.out.tgt[2] = rp.cy * 8.5 - rp.y * 7.5 + side * sy * 0.08;

      this.out.up[0] = 0;
      this.out.up[1] = 1;
      this.out.up[2] = 0;
      this.out.fov = 45.0;
      this.out.near = 0.12;
      return this.out;
    }

    // Build the camera frame with the exact same parent/child rotations as the car:
    // root.rotation.order = 'YXZ' (yaw only), chassisGroup.rotation.order = 'ZXY'.
    // This avoids maintaining a second, hand-written approximation of the car transform.
    const side = rightDriver ? 1 : -1;
    const pitchScale = Math.hypot(rp.cx - rp.x, rp.cy - rp.y);
    const rigActive = enabled && rig.enabled;
    const chassisPitch = rigActive ? rig.pitchRad : 0;
    const chassisRoll = rigActive ? rig.rollRad : 0;
    const chassisHeave = rigActive ? rig.heaveY : 0;

    _cockpitRootEuler.set(0, Math.PI - rp.angle * DEG2RAD, 0, 'YXZ');
    _cockpitChassisEuler.set(chassisPitch, 0, chassisRoll, 'ZXY');
    _cockpitRootQuat.setFromEuler(_cockpitRootEuler);
    _cockpitChassisQuat.setFromEuler(_cockpitChassisEuler);
    _cockpitWorldQuat.copy(_cockpitRootQuat).multiply(_cockpitChassisQuat);
    _cockpitRootPosition.set(rp.cx, 0, rp.cy);

    const transformLocalPoint = (lx: number, ly: number, lz: number, out: [number, number, number]) => {
      _cockpitPoint.set(lx, ly, lz).applyQuaternion(_cockpitChassisQuat);
      // Object3D applies the chassis group's local position outside its rotation.
      _cockpitPoint.y += chassisHeave;
      _cockpitPoint.applyQuaternion(_cockpitRootQuat).add(_cockpitRootPosition);
      out[0] = _cockpitPoint.x;
      out[1] = _cockpitPoint.y;
      out[2] = _cockpitPoint.z;
    };

    // These local offsets are the same offsets used by the original cockpit camera,
    // now transformed through the actual vehicle hierarchy.
    transformLocalPoint(-side * 0.12 * pitchScale, eyeHeight, (eyeDist - 1) * pitchScale, this.out.pos);
    transformLocalPoint(-side * 0.08 * pitchScale, eyeHeight, 7.5 * pitchScale, this.out.tgt);

    _cockpitUp.set(0, 1, 0).applyQuaternion(_cockpitWorldQuat);
    this.out.up[0] = _cockpitUp.x;
    this.out.up[1] = _cockpitUp.y;
    this.out.up[2] = _cockpitUp.z;

    // Lock cockpit FOV to 45 deg so the 3D hood never zooms or clips against the static 2D dashboard bezel
    this.out.fov = 45.0;
    this.out.near = 0.12;
    return this.out;
  }

  solveChase(
    w: World,
    rp: PlayerPose,
    cameraMode: number,
    rig: CarRigVisualState,
    dt: number,
    enabled: boolean,
    mode: number
  ): CameraRigOutput {
    const isFar = cameraMode === 2;
    const baseHeight = isFar ? 12 : 5;
    const baseDist = isFar ? 40 : 19.5;
    const histAngle = w.poslist.lastAngle(0.09) * DEG2RAD;

    if (!this.initialized || this.prevCamMode !== cameraMode || (this.prevMode === 1 && mode !== 1)) {
      this.reset(w, rp, cameraMode);
    }
    this.prevCamMode = cameraMode;
    this.prevMode = mode;

    if (!enabled) {
      this.out.fov = 20;
      this.out.near = 6;
      this.out.pos[0] = rp.cx - baseDist * Math.sin(histAngle);
      this.out.pos[1] = baseHeight;
      this.out.pos[2] = rp.cy + baseDist * Math.cos(histAngle);
      this.out.tgt[0] = rp.cx;
      this.out.tgt[1] = 1;
      this.out.tgt[2] = rp.cy;
      this.out.up[0] = 0;
      this.out.up[1] = 1;
      this.out.up[2] = 0;
      return this.out;
    }

    const safeDt = clamp(dt, 1 / 240, 0.05);
    this.time += safeDt;

    if (this.prevBumpId !== w.bumpEventId) {
      if (this.prevBumpId >= 0) this.shakeSpring.impulse(-1.0);
      this.prevBumpId = w.bumpEventId;
    }
    const shake = this.shakeSpring.step(0, 175, 14, safeDt);

    const speedNorm = clamp(w.speed / 38, 0, 1);

    // Blend vehicle direction & velocity vector so drifts create dramatic elastic swing-out
    const velSpeed = Math.hypot(w.player.v.x, w.player.v.y);
    const velAngleRad = velSpeed > 2.5 ? Math.atan2(w.player.v.x, -w.player.v.y) : rp.angle * DEG2RAD;
    const delayedAngleRad = w.poslist.lastAngle(0.14 + (isFar ? 0.05 : 0.02)) * DEG2RAD;
    const blendTargetSin = Math.sin(delayedAngleRad) * 0.65 + Math.sin(velAngleRad) * 0.35;
    const blendTargetCos = Math.cos(delayedAngleRad) * 0.65 + Math.cos(velAngleRad) * 0.35;
    const targetYaw = Math.atan2(blendTargetSin, blendTargetCos);

    // Shortest-arc circular lerp
    const curSin = Math.sin(this.chaseYawRad);
    const curCos = Math.cos(this.chaseYawRad);
    const diff = Math.atan2(
      Math.sin(targetYaw) * curCos - Math.cos(targetYaw) * curSin,
      Math.cos(targetYaw) * curCos + Math.sin(targetYaw) * curSin
    );
    const swingRate = w.drifting ? 4.8 : 6.6;
    this.chaseYawRad += diff * expAlpha(swingRate, safeDt);

    // Speed pullback + braking push-in
    const brakePush = w.player.braking && w.speed > 3 ? (isFar ? -2.2 : -1.25) : 0;
    const targetDist = baseDist + speedNorm * (isFar ? 4.8 : 2.6) + brakePush;
    const targetHeight = baseHeight - speedNorm * (isFar ? 0.9 : 0.45) + (w.player.braking ? 0.28 : 0) + shake * 0.14;
    this.chaseDist += (targetDist - this.chaseDist) * expAlpha(5.2, safeDt);
    this.chaseHeight += (targetHeight - this.chaseHeight) * expAlpha(5.2, safeDt);

    // Subtle cinematic corner banking
    const maxBank = isFar ? 0.024 : 0.032;
    const targetBank = clamp(-rig.rollRad * 0.42, -maxBank, maxBank);
    this.chaseRoll += (targetBank - this.chaseRoll) * expAlpha(7.0, safeDt);

    const targetFov = clamp(20.0 + speedNorm * (isFar ? 4.8 : 5.6) - (w.player.braking && w.speed > 4 ? 1.1 : 0), 18.5, 26.5);
    this.chaseFov += (targetFov - this.chaseFov) * expAlpha(6.0, safeDt);

    const camX = rp.cx - this.chaseDist * Math.sin(this.chaseYawRad);
    const camZ = rp.cy + this.chaseDist * Math.cos(this.chaseYawRad);

    // Look slightly ahead of the car center and right of chase axis for banking up vector
    const fwdX = Math.sin(rp.angle * DEG2RAD);
    const fwdZ = -Math.cos(rp.angle * DEG2RAD);
    const lookLead = speedNorm * 1.45;
    const rightX = Math.cos(this.chaseYawRad);
    const rightZ = Math.sin(this.chaseYawRad);

    this.out.fov = this.chaseFov;
    this.out.near = 4.5;
    this.out.pos[0] = camX + rightX * shake * 0.08;
    this.out.pos[1] = this.chaseHeight;
    this.out.pos[2] = camZ + rightZ * shake * 0.08;
    this.out.tgt[0] = rp.cx + fwdX * lookLead;
    this.out.tgt[1] = 1.0 + rig.heaveY * 0.55 - shake * 0.04;
    this.out.tgt[2] = rp.cy + fwdZ * lookLead;
    this.out.up[0] = rightX * Math.sin(this.chaseRoll);
    this.out.up[1] = Math.cos(this.chaseRoll);
    this.out.up[2] = rightZ * Math.sin(this.chaseRoll);
    return this.out;
  }
}
