import { getCar } from './cars';
import { BLOCK, Circle, circleRect, clamp, DEG2RAD, GridDir, javaRound, makeRect, Rect, Vec2, Zone } from './math';

export const MAX_TRAFFIC = 50;

export type TrafficState =
  | 'cruise'
  | 'overtake'
  | 'yield'
  | 'turning'
  | 'parked'
  | 'reversing'
  | 'recovering';

export interface PlayerTrafficView {
  circleCur: Circle[];
  cx: number;
  cy: number;
  angle: number;
  vx: number;
  vy: number;
  speed: number;
  blinker: number;
  braking: boolean;
}

export interface TrafficUpdateContext {
  openWorld: boolean;
  isNight: boolean;
  rightDriver: boolean;
  elapsed: number;
}

/** Static cardinal direction LUT (0=N, 1=E, 2=S, 3=W) — zero heap allocation in hot loops. */
const DIR_X = [0, 1, 0, -1] as const;
const DIR_Y = [-1, 0, 1, 0] as const;

function dirIndexFromVec(x: number, y: number): number {
  const rx = Math.round(x);
  const ry = Math.round(y);
  if (ry < 0) return 0;
  if (rx > 0) return 1;
  if (ry > 0) return 2;
  return 3;
}

/** Wraps degrees into [0, 360). */
function normDeg(a: number): number {
  let r = a % 360;
  if (r < 0) r += 360;
  return r;
}

/** Deterministic integer hash for varied driver personalities & intersection choices. */
function hashInt(a: number, b: number, c: number): number {
  let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

const DEFAULT_PV: PlayerTrafficView = {
  circleCur: [],
  cx: 0,
  cy: 0,
  angle: 0,
  vx: 0,
  vy: 0,
  speed: 0,
  blinker: 0,
  braking: false,
};

export class TrafficCar {
  visible = false;
  id = -1;
  kind = 0;
  angle = 0;
  braking = false;
  reverse = false;
  /** -1 = left indicator, 0 = off, +1 = right indicator */
  blinker = 0;
  emergency = false;
  /** [0..1] white headlamp flash brightness (when asking to overtake or responding) */
  flashLevel = 0;
  dir = Vec2.zero();
  rec: Rect = makeRect();
  future: Rect = makeRect();
  v = Vec2.zero();
  a = Vec2.zero();
  vMax = 12.0;
  cruiseSpeed = 12.0;
  accelMag = 2.0;
  lane = 0;
  laneTarget = 0;
  /** Continuous lateral lane coordinate in [0..2], smoothed with an S-curve */
  lanePos = 0;
  rightDriver = false;
  halfLen = 2.3;
  halfWid = 0.95;
  angDistance = 0.0;
  angVelocity = 100.0;
  wheelHeight = 0.375;
  wheelFront = 0.0;
  wheelBack = 0.0;
  wheelWidthRatio = 0.0;

  // Smart behavior & recovery state
  state: TrafficState = 'cruise';
  parked = false;
  /** Relative intersection turn intent: -1 = left, 0 = straight, +1 = right */
  turnIntent = 0;
  turnCellX = 0;
  turnCellY = 0;
  turnStartAngle = 0;
  turnTargetAngle = 0;
  turnProgress = 0;
  turnArcLen = 18;
  turnCornerX = 0;
  turnCornerY = 0;
  turnInDirX = 0;
  turnInDirY = 0;
  turnOutDirX = 0;
  turnOutDirY = 0;
  turnOutDirIdx = 0;
  turnCtrl1X = 0;
  turnCtrl1Y = 0;
  turnCtrl2X = 0;
  turnCtrl2Y = 0;
  turnRadius = 10;
  turnLane = 0;
  lastTurnKey = -1;

  /** Timers (seconds) */
  flashTimer = 0;
  flashCooldown = 0;
  passSignalTimer = 0;
  yieldTimer = 0;
  yieldHoldTimer = 0;
  overtakeCooldown = 0;
  laneChangeCooldown = 0;
  stuckTimer = 0;
  reverseTimer = 0;
  recoveryTimer = 0;
  hitCooldown = 0;
  hazardTimer = 0;
  personality = 0.5;
  speedWavePhase = 0;
  bumpVx = 0;
  bumpVy = 0;
  /** Tracked road anchor center so lane math stays exact after turns and bumps */
  anchorX = 0;
  anchorY = 0;
  /** Whether the car intends to shift back after passing */
  returnLaneAfterOvertake = -1;

  // Smooth S-curve lane change state
  private laneStartPos = 0;
  private laneChangeT = 1;
  private laneChangeDur = 2.4;

  // Staggered AI decision scheduling & cached sensor output (zero alloc!)
  private aiTimer = 0;
  private scDist = Infinity;
  private scSpeed = 0;
  private scIsPlayer = false;
  private scIsParked = false;
  private cachedAheadDist = Infinity;
  private cachedAheadSpeed = 12.0;
  private cachedAheadIsPlayer = false;
  private cachedAheadIsParked = false;
  private lastSyncedAngle = -9999;

  private dirIndex = 0;
  private lastLaneSign = 1;

  set(
    id: number,
    kind: number,
    cellX: number,
    cellY: number,
    dir: GridDir,
    offset: number,
    lane: number,
    accelKmh: number,
    initKmh: number,
    vmaxKmh: number,
    rightDriver: boolean,
    opts?: { parked?: boolean; hazard?: boolean; personality?: number }
  ): void {
    this.visible = true;
    this.id = id;
    this.rightDriver = rightDriver;
    this.dirIndex = dir.index();
    this.kind = kind;
    const info = getCar(kind);
    this.halfLen = info.halfLength;
    this.halfWid = info.halfWidth;
    this.wheelHeight = info.wheelHeight;
    this.wheelFront = info.wheelFront;
    this.wheelBack = info.wheelBack;
    this.wheelWidthRatio = info.wheelWidthRatio;
    this.angDistance = 0.0;
    this.angVelocity = 50.0 / info.wheelHeight;

    const h = hashInt(id + 1, cellX, cellY);
    this.personality = opts?.personality ?? (h & 255) / 255;
    this.speedWavePhase = ((h >>> 8) & 255) * 0.0246;
    const speedFactor = 0.88 + this.personality * 0.24;

    this.vMax = (vmaxKmh / 3.6) * (opts?.parked ? 0 : speedFactor);
    this.cruiseSpeed = this.vMax;
    this.accelMag = Math.max(opts?.parked ? 0 : 1.6, (accelKmh / 3.6) * (0.9 + this.personality * 0.32));
    this.lane = clamp(lane, 0, 2);
    this.laneTarget = this.lane;
    this.lanePos = this.lane;
    this.laneStartPos = this.lane;
    this.laneChangeT = 1;
    this.laneChangeDur = 2.4;

    const fx = DIR_X[this.dirIndex];
    const fy = DIR_Y[this.dirIndex];
    this.dir.x = fx;
    this.dir.y = fy;
    this.angle = this.dirIndex * 90;
    this.braking = false;
    this.reverse = false;
    this.blinker = 0;
    this.flashLevel = 0;
    this.flashTimer = 0;
    this.flashCooldown = 0.5;
    this.passSignalTimer = 0;
    this.yieldTimer = 0;
    this.yieldHoldTimer = 0;
    this.overtakeCooldown = 0.8;
    this.laneChangeCooldown = 0.4;
    this.stuckTimer = 0;
    this.reverseTimer = 0;
    this.recoveryTimer = 0;
    this.hitCooldown = 0;
    this.hazardTimer = 0;
    this.bumpVx = 0;
    this.bumpVy = 0;
    this.returnLaneAfterOvertake = -1;
    this.turnIntent = 0;
    this.lastTurnKey = -1;
    this.turnProgress = 0;

    // Ready on first update tick so immediate scene reactions stay crisp & deterministic
    this.aiTimer = 0;
    this.cachedAheadDist = Infinity;
    this.cachedAheadSpeed = this.cruiseSpeed;
    this.cachedAheadIsPlayer = false;
    this.cachedAheadIsParked = false;
    this.lastSyncedAngle = -9999;

    this.parked = Boolean(opts?.parked) || vmaxKmh < 1.0;
    this.emergency = Boolean(opts?.hazard);
    this.state = this.parked ? 'parked' : 'cruise';

    this.anchorX = cellX * BLOCK;
    this.anchorY = cellY * BLOCK;

    const side = rightDriver ? -1.0 : 1.0;
    const laneOff = this.lanePos * 3.2 + 1.6;
    this.rec.c.x = this.anchorX + fx * offset - fy * laneOff * side;
    this.rec.c.y = this.anchorY + fy * offset + fx * laneOff * side;

    const acc = this.parked ? 0 : this.accelMag;
    this.a.x = fx * acc;
    this.a.y = fy * acc;
    const v0 = this.parked ? 0 : Math.min(initKmh / 3.6, this.vMax);
    this.v.x = fx * v0;
    this.v.y = fy * v0;

    this.syncRectExtents(true);
    this.future.hy = this.rec.hy + Math.abs(fy) * 3.0;
    this.future.hx = this.rec.hx + Math.abs(fx) * 3.0;
  }

  private syncRectExtents(force = false): void {
    if (!force && Math.abs(this.angle - this.lastSyncedAngle) < 0.08) return;
    this.lastSyncedAngle = this.angle;
    const r = this.angle * DEG2RAD;
    const absS = Math.abs(Math.sin(r));
    const absC = Math.abs(Math.cos(r));
    this.rec.hx = absC * this.halfWid + absS * this.halfLen;
    this.rec.hy = absS * this.halfWid + absC * this.halfLen;
  }

  private sideSign(): number {
    return this.rightDriver ? -1.0 : 1.0;
  }

  /** Trigger a realistic double white headlight flash (dipper). */
  triggerFlash(duration = 0.56): void {
    if (this.parked || this.flashCooldown > 0) return;
    this.flashTimer = Math.max(this.flashTimer, duration);
    this.flashLevel = 1.0;
    this.flashCooldown = 1.65;
  }

  /** Called when the player honks or flashes high beams toward this car. */
  reactToPlayerSignal(
    px: number,
    py: number,
    pDirX: number,
    pDirY: number,
    reason: 'horn' | 'flash',
    cars: TrafficCar[],
    player: PlayerTrafficView
  ): boolean {
    if (!this.visible || this.parked || this.state === 'turning' || this.state === 'recovering') return false;
    const dx = this.rec.c.x - px;
    const dy = this.rec.c.y - py;
    const along = dx * pDirX + dy * pDirY;
    const maxDist = reason === 'flash' ? 74.0 : 48.0;
    if (along < 2.0 || along > maxDist) return false;
    // Same direction heading check (allow gentle drift during lane shifts)
    const dotDir = this.dir.x * pDirX + this.dir.y * pDirY;
    if (dotDir < 0.65) return false;
    // Lateral proximity check (same lane or closely adjacent)
    const lat = Math.abs(dx * (-pDirY) + dy * pDirX);
    if (lat > 4.2) return false;

    // Prefer moving toward the outer/slower lane first to yield cleanly
    const pref0 = this.lane < 2 ? this.lane + 1 : this.lane - 1;
    const pref1 = this.lane < 2 ? this.lane - 1 : -1;

    if (pref0 >= 0 && pref0 <= 2 && this.isLaneSafe(pref0, cars, player, 7.0, 5.5)) {
      this.beginLaneChange(pref0, 'yield');
      this.yieldTimer = 3.8;
      this.yieldHoldTimer = 4.6;
      this.overtakeCooldown = 4.6;
      this.returnLaneAfterOvertake = -1;
      return true;
    }
    if (pref1 >= 0 && pref1 <= 2 && this.isLaneSafe(pref1, cars, player, 7.0, 5.5)) {
      this.beginLaneChange(pref1, 'yield');
      this.yieldTimer = 3.8;
      this.yieldHoldTimer = 4.6;
      this.overtakeCooldown = 4.6;
      this.returnLaneAfterOvertake = -1;
      return true;
    }

    // Blocked right now: signal yield acknowledgment and re-evaluate soon
    this.yieldTimer = 2.6;
    this.yieldHoldTimer = 3.0;
    this.aiTimer = 0.05;
    if (this.lane < 2) {
      this.blinker = this.sideSign();
    } else {
      this.hazardTimer = Math.max(this.hazardTimer, 0.9);
      this.emergency = true;
    }
    return false;
  }

  /** Called by Open World collision resolution so bumped cars separate cleanly & recover. */
  applyBumpImpulse(impVx: number, impVy: number, pushX: number, pushY: number): void {
    this.rec.c.x += pushX;
    this.rec.c.y += pushY;
    this.bumpVx = clamp(this.bumpVx + impVx, -11, 11);
    this.bumpVy = clamp(this.bumpVy + impVy, -11, 11);
    this.v.x *= 0.25;
    this.v.y *= 0.25;
    this.braking = true;
    this.reverse = false;
    this.hitCooldown = 0.28;
    if (!this.parked) {
      if (this.state !== 'recovering') {
        this.state = 'recovering';
        this.recoveryTimer = 1.05;
      }
      this.hazardTimer = Math.max(this.hazardTimer, 1.8);
      this.emergency = true;
    } else {
      this.hazardTimer = Math.max(this.hazardTimer, 1.6);
      this.emergency = true;
    }
    this.syncRectExtents(true);
  }

  /** Returns the current signed blinker matching the lane shift toward `targetLane`. */
  private blinkerForLane(targetLane: number): number {
    const dLane = Math.sign(targetLane - this.lanePos);
    if (dLane === 0) return 0;
    return dLane * this.sideSign();
  }

  private beginLaneChange(targetLane: number, nextState: TrafficState): void {
    if (targetLane === this.laneTarget) return;
    if (targetLane < 0 || targetLane > 2) return;
    this.laneStartPos = this.lanePos;
    this.laneTarget = targetLane;
    this.laneChangeT = 0;
    const curSpd = Math.hypot(this.v.x, this.v.y);
    const laneDelta = Math.abs(targetLane - this.laneStartPos);
    // Natural, decisive S-curve shift duration (~2.1-2.7s per lane)
    const perLane = clamp(2.65 - curSpd * 0.032, 2.05, 2.75);
    this.laneChangeDur = perLane * Math.max(0.65, laneDelta);
    this.lastLaneSign = this.blinkerForLane(targetLane) || this.lastLaneSign;
    this.blinker = this.lastLaneSign;
    this.state = nextState;
    this.laneChangeCooldown = nextState === 'yield' ? 0.65 : 1.15;
  }

  private lateralOffsetFromAnchor(x: number, y: number): number {
    const side = this.sideSign();
    const rx = -this.dir.y * side;
    const ry = this.dir.x * side;
    return (x - this.anchorX) * rx + (y - this.anchorY) * ry;
  }

  /** Checks if an adjacent lane has safe longitudinal clearance from all cars & player. */
  private isLaneSafe(
    targetLane: number,
    cars: TrafficCar[],
    player: PlayerTrafficView,
    aheadGap: number,
    behindGap: number
  ): boolean {
    if (targetLane < 0 || targetLane > 2) return false;
    const fx = this.dir.x;
    const fy = this.dir.y;
    const side = this.sideSign();
    const rx = -fy * side;
    const ry = fx * side;
    const targetOff = targetLane * 3.2 + 1.6;
    const curOff = this.lateralOffsetFromAnchor(this.rec.c.x, this.rec.c.y);
    const tx = this.rec.c.x + rx * (targetOff - curOff);
    const ty = this.rec.c.y + ry * (targetOff - curOff);

    const maxLong = Math.max(aheadGap, behindGap) + 6.0;
    const maxDistSq = maxLong * maxLong + 16.0;

    // Player car check
    const pdx = player.cx - tx;
    const pdy = player.cy - ty;
    if (pdx * pdx + pdy * pdy < maxDistSq) {
      const pAlong = pdx * fx + pdy * fy;
      const pLat = Math.abs(pdx * rx + pdy * ry);
      if (pLat < 2.35 && pAlong > -behindGap - 2.0 && pAlong < aheadGap + 2.5) {
        return false;
      }
    }

    // Other traffic check
    for (let i = 0; i < cars.length; i++) {
      const o = cars[i];
      if (!o.visible || o.id === this.id) continue;
      const dx = o.rec.c.x - tx;
      const dy = o.rec.c.y - ty;
      if (dx * dx + dy * dy > maxDistSq) continue;
      const along = dx * fx + dy * fy;
      const lat = Math.abs(dx * rx + dy * ry);
      if (lat < 2.35 && along > -behindGap - o.halfLen && along < aheadGap + o.halfLen) {
        return false;
      }
    }
    return true;
  }

  /** Scans straight ahead in the current lane and stores result in scratch fields (zero alloc). */
  private scanAhead(
    player: PlayerTrafficView,
    barricades: Zone[],
    cars: TrafficCar[],
    lookDist: number
  ): void {
    let bestDist = Infinity;
    let bestSpeed = this.cruiseSpeed;
    let isPlayer = false;
    let isParked = false;
    const fx = this.dir.x;
    const fy = this.dir.y;
    const rx = -fy;
    const ry = fx;
    const halfClear = this.halfWid + 0.92;
    const maxDistSq = (lookDist + 6.0) * (lookDist + 6.0);
    const cx = this.rec.c.x;
    const cy = this.rec.c.y;

    // Player car ahead
    const pdx = player.cx - cx;
    const pdy = player.cy - cy;
    if (pdx * pdx + pdy * pdy < maxDistSq) {
      const pAlong = pdx * fx + pdy * fy;
      if (pAlong > 0.3 && pAlong < lookDist) {
        const pLat = Math.abs(pdx * rx + pdy * ry);
        if (pLat < halfClear + 0.95) {
          const gap = pAlong - this.halfLen - 2.25;
          if (gap < bestDist) {
            bestDist = gap;
            bestSpeed = Math.max(0, player.vx * fx + player.vy * fy);
            isPlayer = true;
            isParked = player.speed < 0.8;
          }
        }
      }
    }

    // Active mission barricades
    for (let i = 0; i < barricades.length; i++) {
      const b = barricades[i];
      if (!b.active) continue;
      const dx = b.rect.c.x - cx;
      const dy = b.rect.c.y - cy;
      if (dx * dx + dy * dy > maxDistSq + 120) continue;
      const along = dx * fx + dy * fy;
      if (along < 0.5 || along > lookDist) continue;
      const lat = Math.abs(dx * rx + dy * ry);
      const bHalfLat = Math.abs(fx) < 0.5 ? b.rect.hx : b.rect.hy;
      const bHalfLong = Math.abs(fx) < 0.5 ? b.rect.hy : b.rect.hx;
      if (lat < bHalfLat + this.halfWid + 0.3) {
        const gap = along - this.halfLen - bHalfLong;
        if (gap < bestDist) {
          bestDist = gap;
          bestSpeed = 0;
          isPlayer = false;
          isParked = true;
        }
      }
    }

    // Other traffic cars ahead
    for (let i = 0; i < cars.length; i++) {
      const o = cars[i];
      if (!o.visible || o.id === this.id) continue;
      const dx = o.rec.c.x - cx;
      const dy = o.rec.c.y - cy;
      if (dx * dx + dy * dy > maxDistSq) continue;
      const along = dx * fx + dy * fy;
      if (along <= 0.4 || along > lookDist) continue;
      const lat = Math.abs(dx * rx + dy * ry);
      if (lat < o.halfWid + this.halfWid + 0.52) {
        const gap = along - this.halfLen - o.halfLen;
        if (gap < bestDist) {
          bestDist = gap;
          bestSpeed = Math.max(0, o.v.x * fx + o.v.y * fy);
          isPlayer = false;
          isParked = o.parked || o.v.x * o.v.x + o.v.y * o.v.y < 0.25;
        }
      }
    }

    this.scDist = bestDist;
    this.scSpeed = bestSpeed;
    this.scIsPlayer = isPlayer;
    this.scIsParked = isParked;
  }

  /** Checks if reversing briefly is clear behind the car. */
  private rearClear(player: PlayerTrafficView, cars: TrafficCar[]): boolean {
    const fx = this.dir.x;
    const fy = this.dir.y;
    const rx = -fy;
    const ry = fx;
    const cx = this.rec.c.x;
    const cy = this.rec.c.y;
    const pdx = player.cx - cx;
    const pdy = player.cy - cy;
    if (pdx * pdx + pdy * pdy < 64) {
      const pAlong = pdx * fx + pdy * fy;
      if (pAlong < 0 && pAlong > -7.0 && Math.abs(pdx * rx + pdy * ry) < 2.2) return false;
    }

    for (let i = 0; i < cars.length; i++) {
      const o = cars[i];
      if (!o.visible || o.id === this.id) continue;
      const dx = o.rec.c.x - cx;
      const dy = o.rec.c.y - cy;
      if (dx * dx + dy * dy > 100) continue;
      const along = dx * fx + dy * fy;
      if (along < 0 && along > -(this.halfLen + o.halfLen + 3.2) && Math.abs(dx * rx + dy * ry) < 2.1) {
        return false;
      }
    }
    return true;
  }

  /** Checks if oncoming / cross-traffic blocks an intersection entry. */
  private intersectionClear(cornerX: number, cornerY: number, cars: TrafficCar[], player: PlayerTrafficView): boolean {
    const pdx = player.cx - cornerX;
    const pdy = player.cy - cornerY;
    if (pdx * pdx + pdy * pdy < 13.5 * 13.5 && player.speed > 1.0) return false;

    const fx = this.dir.x;
    const fy = this.dir.y;
    for (let i = 0; i < cars.length; i++) {
      const o = cars[i];
      if (!o.visible || o.id === this.id) continue;
      const odx = o.rec.c.x - cornerX;
      const ody = o.rec.c.y - cornerY;
      const dSq = odx * odx + ody * ody;
      if (dSq > 144.0) continue;
      if (o.state === 'turning' && dSq < 90.25) return false;
      // Cross traffic inside the intersection box
      if (Math.abs(o.dir.x * fx + o.dir.y * fy) < 0.5) return false;
    }
    return true;
  }

  /** Begins a silky cubic-Bezier arc turn around the upcoming intersection corner. */
  private startIntersectionTurn(cornerX: number, cornerY: number, relTurn: number): void {
    const outIdx = ((this.dirIndex + relTurn) % 4 + 4) % 4;
    const outX = DIR_X[outIdx];
    const outY = DIR_Y[outIdx];
    const side = this.sideSign();

    const outLane = clamp(this.laneTarget, 0, 2);
    const outOff = outLane * 3.2 + 1.6;
    const exitDist = 15.0;

    const sx = this.rec.c.x;
    const sy = this.rec.c.y;
    const ex = cornerX + outX * exitDist - outY * outOff * side;
    const ey = cornerY + outY * exitDist + outX * outOff * side;

    // Tangent intersection of entry & exit rays for crisp, non-cutting corner geometry
    const txCross = Math.abs(this.dir.x) > 0.5 ? ex : sx;
    const tyCross = Math.abs(this.dir.y) > 0.5 ? ey : sy;

    // Cubic Bezier control points at 0.58 along each tangent leg give natural steering feel
    this.turnCtrl1X = sx + (txCross - sx) * 0.58;
    this.turnCtrl1Y = sy + (tyCross - sy) * 0.58;
    this.turnCtrl2X = ex + (txCross - ex) * 0.58;
    this.turnCtrl2Y = ey + (tyCross - ey) * 0.58;

    this.turnCornerX = cornerX;
    this.turnCornerY = cornerY;
    this.turnInDirX = this.dir.x;
    this.turnInDirY = this.dir.y;
    this.turnOutDirX = outX;
    this.turnOutDirY = outY;
    this.turnOutDirIdx = outIdx;
    this.turnStartAngle = this.angle;
    this.turnTargetAngle = outIdx * 90;
    this.turnLane = outLane;
    const entryDist = Math.abs((sx - cornerX) * this.dir.x + (sy - cornerY) * this.dir.y);
    this.turnRadius = Math.max(8, (entryDist + exitDist) * 0.5);
    this.turnArcLen = Math.max(12, Math.hypot(ex - sx, ey - sy) * 1.15);

    this.anchorX = sx;
    this.anchorY = sy;
    this.future.c.x = ex;
    this.future.c.y = ey;
    this.turnProgress = 0;
    this.blinker = relTurn; // -1 = left, +1 = right
    this.state = 'turning';
    this.aiTimer = 0;
  }

  private updateTurn(dt: number, player: PlayerTrafficView, barricades: Zone[], cars: TrafficCar[]): void {
    this.aiTimer -= dt;
    if (this.aiTimer <= 0) {
      this.scanAhead(player, barricades, cars, 12.0);
      this.cachedAheadDist = this.scDist;
      this.aiTimer = 0.1 + (this.id % 4) * 0.015;
    }

    const distAhead = this.cachedAheadDist;
    // Slight entry/exit speed modulation for smooth realistic cornering
    const midSlow = 1.0 - 0.18 * Math.sin(clamp(this.turnProgress, 0, 1) * Math.PI);
    const baseCorner = Math.min(7.8, this.cruiseSpeed * 0.72) * midSlow;
    const targetSpeed = distAhead < 2.8 ? 0 : distAhead < 7.5 ? 3.8 : baseCorner;

    const curSpd = Math.hypot(this.v.x, this.v.y);
    let nextSpd = curSpd;
    if (nextSpd > targetSpeed + 0.45) {
      this.braking = true;
      nextSpd = Math.max(targetSpeed, nextSpd - 6.5 * dt);
    } else {
      this.braking = false;
      nextSpd = Math.min(targetSpeed, nextSpd + 3.4 * dt);
    }

    this.turnProgress += (nextSpd * dt) / Math.max(this.turnArcLen, 1);
    const t = clamp(this.turnProgress, 0, 1);
    const inv = 1 - t;
    const inv2 = inv * inv;
    const t2 = t * t;

    const sx = this.anchorX;
    const sy = this.anchorY;
    const c1x = this.turnCtrl1X;
    const c1y = this.turnCtrl1Y;
    const c2x = this.turnCtrl2X;
    const c2y = this.turnCtrl2Y;
    const ex = this.future.c.x;
    const ey = this.future.c.y;

    const nx = inv2 * inv * sx + 3 * inv2 * t * c1x + 3 * inv * t2 * c2x + t2 * t * ex;
    const ny = inv2 * inv * sy + 3 * inv2 * t * c1y + 3 * inv * t2 * c2y + t2 * t * ey;
    const tx = 3 * inv2 * (c1x - sx) + 6 * inv * t * (c2x - c1x) + 3 * t2 * (ex - c2x);
    const ty = 3 * inv2 * (c1y - sy) + 6 * inv * t * (c2y - c1y) + 3 * t2 * (ey - c2y);
    const tLen = Math.hypot(tx, ty);
    if (tLen > 0.001) {
      this.dir.x = tx / tLen;
      this.dir.y = ty / tLen;
      this.angle = normDeg((Math.atan2(this.dir.x, -this.dir.y) * 180) / Math.PI);
    }
    this.rec.c.x = nx;
    this.rec.c.y = ny;
    this.v.x = this.dir.x * nextSpd;
    this.v.y = this.dir.y * nextSpd;
    this.angDistance = (this.angDistance + nextSpd * dt * this.angVelocity) % 360;
    this.syncRectExtents();

    if (t >= 1) {
      const outIdx = this.turnOutDirIdx;
      this.dirIndex = outIdx;
      this.dir.x = DIR_X[outIdx];
      this.dir.y = DIR_Y[outIdx];
      this.angle = outIdx * 90;
      this.lane = this.turnLane;
      this.laneTarget = this.turnLane;
      this.lanePos = this.turnLane;
      this.laneStartPos = this.turnLane;
      this.laneChangeT = 1;
      this.anchorX = this.turnCornerX;
      this.anchorY = this.turnCornerY;
      this.blinker = 0;
      this.turnIntent = 0;
      this.state = 'cruise';
      this.aiTimer = 0;
      this.syncRectExtents(true);
    }
  }

  private applyBumpDecay(dt: number): void {
    const bLenSq = this.bumpVx * this.bumpVx + this.bumpVy * this.bumpVy;
    if (bLenSq > 0.01) {
      this.rec.c.x += this.bumpVx * dt;
      this.rec.c.y += this.bumpVy * dt;
      const damp = Math.exp(-5.5 * dt);
      this.bumpVx *= damp;
      this.bumpVy *= damp;
    } else {
      this.bumpVx = 0;
      this.bumpVy = 0;
    }
  }

  /** Legacy-compatible single-car update wrapper (used by tests & callers without extra context). */
  update(
    dt: number,
    player: PlayerTrafficView | { circleCur: Circle[] },
    barricades: Zone[],
    cars: TrafficCar[],
    ctx?: TrafficUpdateContext
  ): void {
    if (!this.visible) return;

    let pView: PlayerTrafficView;
    if ('cx' in player) {
      pView = player;
    } else {
      DEFAULT_PV.circleCur = player.circleCur;
      DEFAULT_PV.cx = player.circleCur[0].c.x;
      DEFAULT_PV.cy = player.circleCur[0].c.y;
      pView = DEFAULT_PV;
    }

    const openWorld = ctx?.openWorld ?? false;
    const isNight = ctx?.isNight ?? false;
    const elapsed = ctx?.elapsed ?? 0;

    // Tick timers
    if (this.hitCooldown > 0) this.hitCooldown -= dt;
    if (this.flashCooldown > 0) this.flashCooldown -= dt;
    if (this.yieldTimer > 0) this.yieldTimer -= dt;
    if (this.yieldHoldTimer > 0) this.yieldHoldTimer -= dt;
    if (this.overtakeCooldown > 0) this.overtakeCooldown -= dt;
    if (this.laneChangeCooldown > 0) this.laneChangeCooldown -= dt;
    if (this.passSignalTimer > 0) this.passSignalTimer -= dt;

    if (this.hazardTimer > 0) {
      this.hazardTimer -= dt;
      if (this.hazardTimer <= 0 && !this.parked) {
        this.emergency = false;
      }
    }

    // Crisp double white headlight flash envelope (on-off-on)
    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      const rem = this.flashTimer;
      this.flashLevel = rem > 0.34 || (rem > 0.02 && rem < 0.22) ? 1.0 : 0.0;
      if (this.flashTimer <= 0) {
        this.flashTimer = 0;
        this.flashLevel = 0;
      }
    } else {
      this.flashLevel = 0;
    }

    this.applyBumpDecay(dt);

    // Parked cars stay stationary (and only blink hazards if enabled/bumped)
    if (this.parked) {
      this.v.x = 0;
      this.v.y = 0;
      this.braking = false;
      this.reverse = false;
      this.blinker = 0;
      return;
    }

    // Brief post-collision recovery: stops cleanly with hazards, then re-aligns within road bounds
    if (this.state === 'recovering') {
      this.recoveryTimer -= dt;
      this.braking = true;
      this.reverse = false;
      const damp = Math.exp(-5.0 * dt);
      this.v.x *= damp;
      this.v.y *= damp;
      if (this.recoveryTimer <= 0) {
        const fx = DIR_X[this.dirIndex];
        const fy = DIR_Y[this.dirIndex];
        this.dir.x = fx;
        this.dir.y = fy;
        this.angle = this.dirIndex * 90;
        const nearX = javaRound(this.rec.c.x / BLOCK) * BLOCK;
        const nearY = javaRound(this.rec.c.y / BLOCK) * BLOCK;
        this.anchorX = Math.abs(fx) < 0.5 ? nearX : this.rec.c.x;
        this.anchorY = Math.abs(fy) < 0.5 ? nearY : this.rec.c.y;
        const latOff = clamp(this.lateralOffsetFromAnchor(this.rec.c.x, this.rec.c.y), 1.2, 8.6);
        const clampedLane = clamp(Math.round((latOff - 1.6) / 3.2), 0, 2);
        this.lane = clampedLane;
        this.laneTarget = clampedLane;
        this.lanePos = clamp((latOff - 1.6) / 3.2, 0, 2);
        this.laneStartPos = this.lanePos;
        this.laneChangeT = 1;
        this.state = 'cruise';
        this.overtakeCooldown = 1.5;
        this.aiTimer = 0;
        this.syncRectExtents(true);
      }
      return;
    }

    // Smooth cubic-Bezier intersection turning (Open World only)
    if (this.state === 'turning') {
      this.updateTurn(dt, pView, barricades, cars);
      return;
    }

    const fx = DIR_X[this.dirIndex];
    const fy = DIR_Y[this.dirIndex];
    const side = this.sideSign();
    const rx = -fy * side;
    const ry = fx * side;
    this.dir.x = fx;
    this.dir.y = fy;

    // Brief reverse maneuver when deadlocked behind a non-player obstacle
    if (this.state === 'reversing') {
      this.reverseTimer -= dt;
      this.reverse = true;
      this.braking = false;
      const revSpd = 2.6;
      if (!this.rearClear(pView, cars) || this.reverseTimer <= 0) {
        this.reverse = false;
        this.v.x = 0;
        this.v.y = 0;
        const alt = this.lane === 0 ? 1 : this.lane === 2 ? 1 : 0;
        if (this.isLaneSafe(alt, cars, pView, 5.0, 4.0)) {
          this.beginLaneChange(alt, 'overtake');
        } else {
          this.state = 'cruise';
        }
        this.stuckTimer = 0;
        this.aiTimer = 0;
        return;
      }
      this.rec.c.x -= fx * revSpd * dt;
      this.rec.c.y -= fy * revSpd * dt;
      this.v.x = -fx * revSpd;
      this.v.y = -fy * revSpd;
      this.angDistance = (this.angDistance - revSpd * dt * this.angVelocity + 360) % 360;
      this.syncRectExtents();
      return;
    }
    this.reverse = false;

    const curSpd = Math.hypot(this.v.x, this.v.y);

    // Distance along road arm to upcoming intersection corner
    const nearCellX = javaRound(this.rec.c.x / BLOCK);
    const nearCellY = javaRound(this.rec.c.y / BLOCK);
    const alongFromCell = (this.rec.c.x - nearCellX * BLOCK) * fx + (this.rec.c.y - nearCellY * BLOCK) * fy;
    let nextCornerDist = 0;
    let nextCornerX = 0;
    let nextCornerY = 0;
    if (alongFromCell < -14.5) {
      nextCornerDist = -alongFromCell;
      nextCornerX = nearCellX * BLOCK;
      nextCornerY = nearCellY * BLOCK;
    } else {
      nextCornerX = (nearCellX + fx) * BLOCK;
      nextCornerY = (nearCellY + fy) * BLOCK;
      nextCornerDist = (nextCornerX - this.rec.c.x) * fx + (nextCornerY - this.rec.c.y) * fy;
    }

    // Gentle organic cruise speed breathing + slight boost during active overtaking
    const speedWave = 1.0 + 0.05 * Math.sin(elapsed * 0.42 + this.speedWavePhase);
    let desiredSpeed = this.cruiseSpeed * speedWave;
    if (this.state === 'overtake') desiredSpeed *= 1.12;
    else if (this.yieldTimer > 0) desiredSpeed *= 0.80;

    // Staggered AI decision pass (~6-9 Hz per car, spread across frames for zero lag!)
    this.aiTimer -= dt;
    if (this.aiTimer <= 0) {
      this.aiTimer = 0.11 + (this.id % 5) * 0.015;

      // Scan straight ahead once per decision tick
      const lookDist = Math.max(18.0, curSpd * 2.25 + 8.0);
      this.scanAhead(pView, barricades, cars, lookDist);
      this.cachedAheadDist = this.scDist;
      this.cachedAheadSpeed = this.scSpeed;
      this.cachedAheadIsPlayer = this.scIsPlayer;
      this.cachedAheadIsParked = this.scIsParked;

      // Open World intersection decision: choose lane-appropriate turn early with clear signal
      if (openWorld && nextCornerDist > 13.0 && nextCornerDist < 40.0) {
        const key =
          (Math.round(nextCornerX / BLOCK) * 73856093) ^
          (Math.round(nextCornerY / BLOCK) * 19349663) ^
          (this.dirIndex * 83492791);
        if (this.lastTurnKey !== key) {
          this.lastTurnKey = key;
          const h = hashInt(this.id + 17, Math.round(nextCornerX / BLOCK), Math.round(nextCornerY / BLOCK));
          const roll = h % 10;
          if (this.lane === 2 && roll < 4) this.turnIntent = this.rightDriver ? -1 : 1;
          else if (this.lane === 0 && roll < 3) this.turnIntent = this.rightDriver ? 1 : -1;
          else if (roll === 0) this.turnIntent = 1;
          else if (roll === 1) this.turnIntent = -1;
          else this.turnIntent = 0;
        }
      }

      // Smart overtaking & rear white-light flashing when behind slower car or player
      if (this.scDist < 28.0 && this.scSpeed < this.cruiseSpeed - 1.4 && this.turnIntent === 0) {
        if (this.scIsPlayer && this.scDist > 3.5 && this.passSignalTimer <= 0) {
          this.triggerFlash(isNight ? 0.60 : 0.48);
          this.passSignalTimer = 3.0;
        }
        if (
          this.overtakeCooldown <= 0 &&
          this.laneChangeCooldown <= 0 &&
          this.yieldHoldTimer <= 0 &&
          this.scDist < 20.0 &&
          this.scDist > 2.2
        ) {
          const c0 = this.lane > 0 ? this.lane - 1 : this.lane + 1;
          const c1 = this.lane > 0 && this.lane < 2 ? this.lane + 1 : -1;
          if (c0 >= 0 && c0 <= 2 && this.isLaneSafe(c0, cars, pView, 9.0, 6.0)) {
            if (!this.scIsPlayer && this.scDist > 4.0) this.triggerFlash(0.45);
            this.returnLaneAfterOvertake = this.lane;
            this.beginLaneChange(c0, 'overtake');
            this.overtakeCooldown = 4.2;
          } else if (c1 >= 0 && c1 <= 2 && this.isLaneSafe(c1, cars, pView, 9.0, 6.0)) {
            if (!this.scIsPlayer && this.scDist > 4.0) this.triggerFlash(0.45);
            this.returnLaneAfterOvertake = this.lane;
            this.beginLaneChange(c1, 'overtake');
            this.overtakeCooldown = 4.2;
          }
        }
      }

      // Smoothly return from overtake lane once safely past (never immediately cut back after yielding!)
      if (
        this.state === 'cruise' &&
        this.returnLaneAfterOvertake >= 0 &&
        this.returnLaneAfterOvertake !== this.lane &&
        this.laneChangeCooldown <= 0 &&
        this.yieldHoldTimer <= 0 &&
        this.overtakeCooldown < 1.2
      ) {
        if (this.isLaneSafe(this.returnLaneAfterOvertake, cars, pView, 12.0, 9.5)) {
          this.beginLaneChange(this.returnLaneAfterOvertake, 'cruise');
          this.returnLaneAfterOvertake = -1;
        }
      }

      // Courtesy lane yield if a fast player approaches from behind in the fast lane
      if (
        openWorld &&
        this.lane === 0 &&
        this.laneChangeCooldown <= 0 &&
        this.yieldHoldTimer <= 0 &&
        this.scDist > 20.0
      ) {
        const pdx = this.rec.c.x - pView.cx;
        const pdy = this.rec.c.y - pView.cy;
        const pBehind = pdx * fx + pdy * fy;
        const pLat = Math.abs(pdx * rx + pdy * ry);
        if (pBehind > 5.0 && pBehind < 26.0 && pLat < 2.2 && pView.speed > curSpd + 2.8) {
          if (this.isLaneSafe(1, cars, pView, 8.0, 5.5)) {
            this.beginLaneChange(1, 'yield');
            this.yieldHoldTimer = 4.2;
          }
        }
      }
    }

    // Apply upcoming intersection braking & turn entry continuously
    if (openWorld && this.turnIntent !== 0 && nextCornerDist < 32.0) {
      this.blinker = this.turnIntent;
      desiredSpeed = Math.min(desiredSpeed, 8.2);
      if (nextCornerDist < 16.5) {
        if (this.intersectionClear(nextCornerX, nextCornerY, cars, pView)) {
          this.startIntersectionTurn(nextCornerX, nextCornerY, this.turnIntent);
          return;
        }
        desiredSpeed = 0;
      }
    }

    // Safe following speed controller (IDM-like smooth acceleration + brake lights)
    const aheadDist = this.cachedAheadDist;
    const aheadSpd = this.cachedAheadSpeed;
    const minGap = this.cachedAheadIsParked ? 3.2 : 4.2;
    const stopGap = minGap + Math.max(0, curSpd * 0.68);
    let targetSpd = desiredSpeed;
    if (aheadDist < stopGap) {
      targetSpd = 0;
    } else if (aheadDist < stopGap + 14.0) {
      const blend = clamp((aheadDist - stopGap) / 14.0, 0, 1);
      targetSpd = Math.min(desiredSpeed, aheadSpd + (desiredSpeed - aheadSpd) * blend);
    }

    let nextSpd = curSpd;
    if (curSpd > targetSpd + 0.45) {
      this.braking = true;
      const decel = aheadDist < minGap + 1.5 ? 9.5 : 5.8;
      nextSpd = Math.max(0, curSpd - decel * dt);
    } else {
      this.braking = aheadDist < minGap + 0.5 && curSpd < 0.5;
      nextSpd = Math.min(targetSpd, curSpd + this.accelMag * dt);
    }
    this.v.x = fx * nextSpd;
    this.v.y = fy * nextSpd;

    // Detect prolonged deadlock behind a non-player obstacle -> reverse slightly & change lane
    if (openWorld && nextSpd < 0.4 && aheadDist < minGap + 2.8 && !this.cachedAheadIsPlayer) {
      this.stuckTimer += dt;
      if (this.stuckTimer > 2.4 && this.rearClear(pView, cars)) {
        this.state = 'reversing';
        this.reverseTimer = 1.2;
        this.stuckTimer = 0;
        return;
      }
    } else {
      this.stuckTimer = Math.max(0, this.stuckTimer - dt * 2.0);
    }

    // Silky eased S-curve lateral lane shift with subtle realistic body yaw (zero jerk!)
    if (this.laneChangeT < 1) {
      this.laneChangeT = Math.min(1, this.laneChangeT + dt / this.laneChangeDur);
      const t = this.laneChangeT;
      const s = t * t * (3 - 2 * t);
      const ds = 6 * t * (1 - t); // smooth bell derivative peaking at mid-change
      const span = this.laneTarget - this.laneStartPos;
      this.lanePos = this.laneStartPos + span * s;
      this.blinker = this.blinkerForLane(this.laneTarget);
      const yawOffset = clamp(span * ds * 5.2 * side, -8.5, 8.5);
      this.angle = normDeg(this.dirIndex * 90 + yawOffset);
    } else {
      this.lanePos = this.laneTarget;
      this.lane = this.laneTarget;
      if (this.turnIntent === 0 && this.yieldTimer <= 0) {
        this.blinker = 0;
      }
      if (this.state === 'overtake' || this.state === 'yield') {
        this.state = 'cruise';
      }
      this.angle = this.dirIndex * 90;
    }

    // Advance along road arm & apply smooth lateral lane offset relative to road center anchor
    const targetLatOff = this.lanePos * 3.2 + 1.6;
    const curLatOff = this.lateralOffsetFromAnchor(this.rec.c.x, this.rec.c.y);
    const latFix = clamp(targetLatOff - curLatOff, -4.8 * dt, 4.8 * dt);

    this.rec.c.x += this.v.x * dt + rx * latFix;
    this.rec.c.y += this.v.y * dt + ry * latFix;
    this.angDistance += nextSpd * dt * this.angVelocity;
    if (this.angDistance > 360.0) this.angDistance -= 360.0;
    this.syncRectExtents();
  }
}

export function trafficOverlapWithPlayer(player: PlayerTrafficView, car: TrafficCar): boolean {
  return (
    circleRect(player.circleCur[0], car.rec) &&
    (circleRect(player.circleCur[1], car.rec) ||
      circleRect(player.circleCur[2], car.rec) ||
      circleRect(player.circleCur[3], car.rec))
  );
}

/** Ensures a valid non-allocating cardinal direction lookup is available if callers need it. */
export { dirIndexFromVec };
