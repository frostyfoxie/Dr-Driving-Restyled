import { getCar, PLAYER_CARS, PURCHASABLE_CARS, TRUCK_CAR } from './cars';
import { RunStats } from './economy';
import {
  BLOCK,
  Circle,
  circleRect,
  clamp,
  DEG2RAD,
  GridDir,
  javaRound,
  makeCircle,
  makeZone,
  Rect,
  rectRect,
  Vec2,
  Zone,
} from './math';
import { blocksForMission, Mission, MissionInfo, startFuel } from './mission';
import { isInOpenWallGate } from './openWorld';
import { JavaRandom } from './rng';
import { GraphicsMode, SaveGame } from './save';
import { MAX_TRAFFIC, PlayerTrafficView, TrafficCar, TrafficUpdateContext } from './traffic';

export const MODE_STARTING = 2;
export const MODE_PLAYING = 3;
export const MODE_SUCCESS = 5;
export const MODE_MULTI_ENDING = 7;

export const GEAR_P = 0;
export const GEAR_R = 1;
export const GEAR_N = 2;
export const GEAR_D = 3;

export const MAX_RUN_SECONDS = 180.0;

export class AngleHistory {
  private index = 0;
  private time: number[] = new Array(25).fill(0.15);
  private angle: number[] = new Array(25).fill(180.0);

  clear(): void {
    this.index = 0;
    this.time.fill(0.15);
    this.angle.fill(180.0);
  }

  insert(dt: number, angle: number): void {
    this.index = (this.index + 1) % 25;
    this.time[this.index] = dt;
    this.angle[this.index] = angle;
  }

  lastAngle(t: number): number {
    let i = this.index;
    let acc = 0.0;
    for (let k = 0; k < 25; k++) {
      i = this.index - k;
      if (i < 0) i += 25;
      const ft = this.time[i];
      if (acc + ft > t) break;
      acc += ft;
    }
    let j = i - 1;
    if (j < 0) j = i + 24;
    const total = this.time[i] + acc;
    const w1 = t - acc;
    const w2 = total - t;
    let a = this.angle[i];
    let b = this.angle[j];
    if (Math.abs(b - a) > 180.0) {
      if (b > a) b -= 360.0;
      else a -= 360.0;
    }
    let r = (b * w1 + a * w2) / (w1 + w2);
    while (r > 360.0) r -= 360.0;
    while (r < 0.0) r += 360.0;
    return r;
  }
}

export class Vehicle {
  kind = 0;
  cx = 0;
  cy = 0;
  x = 0;
  y = 0;
  angle = 0;
  wheelAngle = 0;
  wheelFactor = 0;
  pitch = 0;
  halfWidth = 0;
  v = Vec2.zero();
  a = Vec2.zero();
  circleOrg: Circle[] = [makeCircle(), makeCircle(), makeCircle(), makeCircle()];
  circleCur: Circle[] = [makeCircle(), makeCircle(), makeCircle(), makeCircle()];
  circleDanger: Circle = makeCircle(0, 0, 2.5);
  cellX = 0;
  cellY = 0;
  missionDistance = 0;
  angDistance = 0;
  angVelocity = 0;
  wheelHeight = 0;
  braking = false;
  travelTime = 0;

  setCar(kind: number, cx: number, cy: number, angle: number): void {
    const info = getCar(kind);
    this.kind = kind;
    this.cx = cx;
    this.cy = cy;
    this.cellX = javaRound(cx / BLOCK);
    this.cellY = javaRound(cy / BLOCK);
    this.angle = angle;
    this.wheelHeight = info.wheelHeight;
    this.angDistance = 0;
    this.angVelocity = 50.0 / info.wheelHeight;
    this.pitch = info.pitch;
    this.wheelFactor = info.wheelFactor;
    const l = info.halfLength;
    const w = info.halfWidth;
    this.circleOrg[0] = makeCircle(0, 0, Math.sqrt(l * l + w * w));
    this.circleOrg[1] = makeCircle(0, 0, w);
    this.circleOrg[2] = makeCircle(0, w - l, w);
    this.circleOrg[3] = makeCircle(0, l - w, w);
    this.halfWidth = w;
    this.braking = false;
    this.x = cx - this.pitch * Math.sin(DEG2RAD * angle);
    this.y = cy + this.pitch * Math.cos(DEG2RAD * angle);
    this.moveTo();
  }

  reset(): void {
    this.angle = 0;
    this.wheelAngle = 0;
    for (let i = 0; i < 4; i++) {
      this.circleOrg[i] = makeCircle();
      this.circleCur[i] = makeCircle();
    }
  }

  moveTo(): void {
    for (let i = 0; i < 4; i++) {
      const v = new Vec2(this.circleOrg[i].c.x, this.circleOrg[i].c.y - this.pitch);
      v.rotateDeg(this.angle);
      this.circleCur[i] = makeCircle(this.x + v.x, this.y + v.y, this.circleOrg[i].r);
    }
    const d = new Vec2(0, -this.pitch);
    d.rotateDeg(this.angle);
    this.circleDanger = makeCircle(this.x + d.x, this.y + d.y, 2.5);
  }

  collidesBuilding(): boolean {
    const c0 = this.circleCur[0];
    const gx = this.cellX * BLOCK;
    const gy = this.cellY * BLOCK;
    if (c0.c.x - c0.r > gx - 10.0 && c0.c.x + c0.r < gx + 10.0) return false;
    if (c0.c.y - c0.r > gy - 10.0 && c0.c.y + c0.r < gy + 10.0) return false;
    for (let i = 1; i < 4; i++) {
      const c = this.circleCur[i];
      const inX = c.c.x - c.r > gx - 10.0 && c.c.x + c.r < gx + 10.0;
      const inY = c.c.y - c.r > gy - 10.0 && c.c.y + c.r < gy + 10.0;
      if (!inX && !inY && Math.abs(c.c.x - gx) + Math.abs(c.c.y - gy) >= 20.0 - c.r) {
        return true;
      }
    }
    return false;
  }
}

export interface Controls {
  accel: boolean;
  brake: boolean;
  steer: number;
}

export class World {
  mission: Mission = Mission.Vip;
  carMode: number;
  rng: JavaRandom;
  infoCur: MissionInfo = new MissionInfo(Mission.Vip);

  player: Vehicle = new Vehicle();
  barricades: Zone[] = [];
  centersplit: Zone[] = [];
  checkpoint: Zone = makeZone(0, 0, false);
  parking: Zone = makeZone(0, 0, false);
  professor: Zone = makeZone(0, 0, false);
  driver: Zone = makeZone(0.9, 0.9, false);
  cars: TrafficCar[] = [];
  private curAi = 0;
  poslist: AngleHistory = new AngleHistory();
  vecInertia: Vec2 = Vec2.zero();
  private lastBarricade = 0;
  private nextBarricade = 4;

  currDir: GridDir = new GridDir(1, 0);
  nextDir: GridDir = new GridDir(1, 0);
  nextRDir: GridDir = new GridDir(-1, 0);

  cur: [number, number] = [0, 0];
  dst: [number, number] = [0, 0];
  nxt: [number, number] = [0, 0];
  blocksPassed = 0;
  blocksForMission = 5;
  relDirLast = 0;
  relDirCur = 0;
  relDirNext = 0;
  nowTurning = false;
  turnStartTime = 0;
  private preparedForNext = false;
  private flippedLastBarricades = false;
  gCx = 0;
  gCy = 0;
  gDx = 0;
  gDy = 0;

  gear = GEAR_D;
  speed = 0;
  speedLast = 0;
  speedMax = 0;
  enginePower = 2.0;
  brakePower = 6.0;
  tirePower = 11.0;
  fuelConsume = 1.0;
  comfortConsume = 1.0;
  drifting = false;
  emergency = false;
  blinker = 0;
  inParkingLot = false;

  gasLeft = 500;
  gasInitial = 500;
  score = 0;
  scoreLast = 0;
  travelTime = 0;
  travelDistance = 0;
  driftDistance = 0;
  brakeTime = 0;
  coinsAcquired = 0;
  perfectTurns = 0;
  subMissionCount = 0;
  subMissionLane = -1;
  travelDistanceAtSubMission = 0;

  // Suspension bump impulses for dynamic car & camera rigging
  bumpEventId = 0;
  bumpRollImpulse = 0;
  bumpPitchImpulse = 0;
  bumpHeaveImpulse = 0;

  // Player high-beam flash / dipper state & smart traffic environment context
  flashLevel = 0;
  flashTimer = 0;
  flashHeld = false;
  isNightContext = false;
  rightDriverContext = false;
  private elapsedClock = 0;
  private flashSignalCooldown = 0;
  private hornSignalCooldown = 0;
  private trafficTarget = 16;
  private openTrafficTimer = 0;
  private pvScratch: PlayerTrafficView = {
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
  private ctxScratch: TrafficUpdateContext = {
    openWorld: false,
    isNight: false,
    rightDriver: false,
    elapsed: 0,
  };

  constructor(carMode: number, seed?: number) {
    this.carMode = carMode;
    this.rng = seed !== undefined ? new JavaRandom(seed) : JavaRandom.fromEntropy();
    for (let i = 0; i < 8; i++) {
      this.barricades.push(i % 2 === 0 ? makeZone(9.5, 2.2) : makeZone(2.2, 9.5));
    }
    for (let i = 0; i < 4; i++) {
      this.centersplit.push(i < 2 ? makeZone(0.22, 60.0) : makeZone(60.0, 0.22));
    }
    for (let i = 0; i < MAX_TRAFFIC; i++) {
      this.cars.push(new TrafficCar());
    }
  }

  private side(save: SaveGame): number {
    return save.rightDriver ? 1.0 : -1.0;
  }

  initMap(save: SaveGame): void {
    this.checkpoint.active = false;
    this.driver.active = false;
    this.parking.active = false;
    this.professor.active = false;
    this.vecInertia = Vec2.zero();
    this.currDir.setIndex(0);
    for (const c of this.cars) c.visible = false;
    for (const b of this.barricades) b.active = false;
    this.player.setCar(this.carMode, this.side(save) * 4.8 + 1960.0, 1904.0, 180.0);
    this.player.braking = true;
  }

  changeMission(delta: number): void {
    let i = (this.mission as number) + delta;
    if (i > 9) i = 0;
    this.mission = (i >= 0 ? i : 9) as Mission;
  }

  changeMissionRandom(): void {
    const cur = this.mission as number;
    let n = cur;
    while (n === cur) {
      n = (cur + 1 + this.rng.nextIntBound(8)) % 9;
    }
    this.mission = n as Mission;
  }

  changeCar(dir: number, save: SaveGame): void {
    let i = this.carMode;
    for (let k = 0; k < PLAYER_CARS; k++) {
      i += dir;
      if (i >= PLAYER_CARS) i = 0;
      if (i < 0) i = PLAYER_CARS - 1;
      if ((i < PURCHASABLE_CARS && save.hasCar[i]) || (i >= PURCHASABLE_CARS && save.carRent[i] > 0)) break;
    }
    if (i !== this.carMode) {
      this.carMode = i;
      this.player.setCar(this.carMode, this.side(save) * 4.8 + 1960.0, 1904.0, 180.0);
      this.player.braking = true;
    }
  }

  prepareRace(save: SaveGame): void {
    this.nowTurning = false;
    this.emergency = false;
    this.blinker = 0;
    this.speed = 0;
    this.speedLast = 0;
    this.speedMax = 0;
    this.brakeTime = 0;
    this.coinsAcquired = 0;
    this.perfectTurns = 0;
    this.subMissionCount = 0;
    this.gear = GEAR_D;
    this.travelDistance = 0;
    this.driftDistance = 0;
    this.travelDistanceAtSubMission = 0;
    this.checkpoint.active = false;
    this.parking.active = false;
    this.professor.active = false;
    this.driver.active = false;
    this.inParkingLot = false;
    this.preparedForNext = false;
    this.flippedLastBarricades = false;
    this.blocksPassed = 0;
    this.travelTime = 0;
    this.turnStartTime = 0;
    this.bumpRollImpulse = 0;
    this.bumpPitchImpulse = 0;
    this.bumpHeaveImpulse = 0;
    this.flashLevel = 0;
    this.flashTimer = 0;
    this.flashHeld = false;
    this.flashSignalCooldown = 0;
    this.hornSignalCooldown = 0;
    this.openTrafficTimer = 0;
    this.rightDriverContext = save.rightDriver;

    if (this.mission === Mission.Truck) {
      this.carMode = TRUCK_CAR;
    }
    this.blocksForMission = blocksForMission(this.mission);
    this.gasLeft = startFuel(this.mission);
    this.gasInitial = this.gasLeft;

    this.player.a = Vec2.zero();
    this.player.v = Vec2.zero();
    this.player.missionDistance = 0;

    this.cur = [14, 20];
    this.dst = [14, 21];
    this.nxt = [14, 22];
    this.currDir.setIndex(2);
    this.nextDir.setIndex(2);
    this.relDirLast = 2;
    this.relDirCur = 0;
    this.relDirNext = 0;
    this.subMissionLane = -1;

    const c = this.carMode;
    const damage = save.carDamage[c];
    let f3 = 1.0;
    if (this.mission !== Mission.Truck) {
      const d = Math.min(damage, 9000);
      if (d > 1000) f3 = (11000 - d) * 1.0e-4;
    }
    const ab = getCar(c).ability;
    const up = save.upgrade[c];
    this.enginePower = (ab[0] + up[0]) * f3 * 0.029 + 2.9;
    this.brakePower = (ab[1] + up[1]) * f3 * 0.14 + 13.5;
    this.tirePower = (ab[2] + up[2]) * f3 * 0.12 + 15.5;
    this.fuelConsume = 60.0 / ((ab[3] + up[3]) * f3 + 20.0);
    this.comfortConsume = 170.0 / ((ab[4] + up[4]) * f3 + 40.0);

    this.score =
      this.mission === Mission.Vip || this.mission === Mission.Fuel || this.mission === Mission.BrokenBrake
        ? 150.0
        : 135.0;
    this.scoreLast = this.mission === Mission.OpenWorld ? 0 : save.record[this.mission] * 0.01;

    this.player.reset();
    for (const car of this.cars) car.visible = false;
    this.poslist.clear();
    const s = this.side(save) * 4.8;
    const yOff = this.mission === Mission.Highway || this.mission === Mission.Lane ? 100.0 : 30.0;
    this.player.setCar(c, this.cur[0] * 140.0 + s, this.cur[1] * 140.0 + yOff, 180.0);

    this.updateCenterSplit();
    const cx = this.cur[0] * 140.0;
    const cy = this.cur[1] * 140.0;
    const n = this.nextBarricade;
    this.barricades[n].rect.c = new Vec2(cx, cy - 32.0);
    this.barricades[n + 1].rect.c = new Vec2(cx + 32.0, cy);
    this.barricades[n + 2].rect.c = new Vec2(cx, cy + 32.0);
    this.barricades[n + 3].rect.c = new Vec2(cx - 32.0, cy);

    this.infoCur.mission = this.mission;
    this.infoCur.generateDirections(this.rng);
    this.curAi = 0;
    this.blocksPassed = 0;
    this.relDirLast = 2;
    this.relDirCur = 0;
    this.relDirNext = 0;
    if (this.mission === Mission.OpenWorld) {
      for (const b of this.barricades) b.active = false;
      this.findNextMission(save);
      this.seedInitialOpenWorldTraffic(save);
      return;
    }
    this.findNextMission(save);
  }

  /** Scales surrounding traffic count per graphics mode: dense in smooth, balanced, manageable in ultra. */
  setGraphicsTrafficTarget(mode: GraphicsMode): void {
    this.trafficTarget = mode === 'smooth' ? 22 : mode === 'balanced' ? 16 : 12;
  }

  private playerTrafficView(): PlayerTrafficView {
    const pv = this.pvScratch;
    pv.circleCur = this.player.circleCur;
    pv.cx = this.player.cx;
    pv.cy = this.player.cy;
    pv.angle = this.player.angle;
    pv.vx = this.player.v.x;
    pv.vy = this.player.v.y;
    pv.speed = this.speed;
    pv.blinker = this.blinker;
    pv.braking = this.player.braking;
    return pv;
  }

  /** Alerts traffic ahead/nearby when the player blows the horn so they signal and yield lane. */
  triggerHorn(): void {
    if (this.hornSignalCooldown > 0) return;
    this.hornSignalCooldown = 0.35;
    const p = this.player;
    const fx = Math.sin(DEG2RAD * p.angle);
    const fy = -Math.cos(DEG2RAD * p.angle);
    const pv = this.playerTrafficView();
    for (let i = 0; i < this.cars.length; i++) {
      this.cars[i].reactToPlayerSignal(p.cx, p.cy, fx, fy, 'horn', this.cars, pv);
    }
  }

  /** Fires a crisp realistic double high-beam flash and asks vehicles ahead to let the player overtake. */
  triggerHighBeamFlash(): void {
    this.flashTimer = 0.56;
    if (this.flashSignalCooldown > 0) return;
    this.flashSignalCooldown = 0.45;
    const p = this.player;
    const fx = Math.sin(DEG2RAD * p.angle);
    const fy = -Math.cos(DEG2RAD * p.angle);
    const pv = this.playerTrafficView();
    for (let i = 0; i < this.cars.length; i++) {
      this.cars[i].reactToPlayerSignal(p.cx, p.cy, fx, fy, 'flash', this.cars, pv);
    }
  }

  findNextMission(save: SaveGame): void {
    const rel = this.infoCur.directions[this.blocksPassed % 20];
    this.relDirNext = rel;
    const idx = this.nextDir.turnedIndex(rel);
    this.nextDir.setIndex(idx);
    this.nextRDir = new GridDir(-this.nextDir.x, -this.nextDir.y);
    this.nxt = [this.dst[0] + this.nextDir.x, this.dst[1] + this.nextDir.y];
    this.preparedForNext = false;
    this.flippedLastBarricades = false;
    this.updateBarricade();
    this.clearFarAwayCars();
    if (this.relDirNext === 0) {
      this.prepareCarsForStraight(save);
    }
    if (this.blocksPassed <= this.blocksForMission) return;

    const [cx, cy] = this.cur;
    const [dx, dy] = this.dst;
    const midX = Math.trunc(((cx + dx) * 140) / 2);
    const midY = Math.trunc(((cy + dy) * 140) / 2);
    if (this.mission !== Mission.Vip && this.mission !== Mission.Parking) {
      this.checkpoint.active = true;
      if (this.mission === Mission.Drift && this.driftDistance < 40.0) this.checkpoint.active = false;
      if (this.mission === Mission.Lane && this.subMissionCount < 12) this.checkpoint.active = false;
      this.checkpoint.rect.c = new Vec2(midX, midY);
      if (cx === dx) {
        this.checkpoint.rect.hy = 2.0;
        this.checkpoint.rect.hx = 10.0;
      } else {
        this.checkpoint.rect.hy = 10.0;
        this.checkpoint.rect.hx = 2.0;
      }
      return;
    }
    this.parking.active = true;
    this.parking.rect.c = new Vec2(midX, midY);
    this.professor.rect.c = new Vec2(midX, midY);
    const s = save.rightDriver ? 1.0 : -1.0;
    if (cx === dx) {
      const dir = cy > dy ? -1.0 : 1.0;
      this.parking.rect.c.x += dir * 8.0 * s;
      this.professor.rect.c.x += dir * 5.0 * s;
      for (const z of [this.parking, this.professor]) {
        z.rect.hy = 2.0;
        z.rect.hx = 10.0;
      }
    } else {
      const dir = cx > dx ? 1.0 : -1.0;
      this.parking.rect.c.y += dir * 8.0 * s;
      this.professor.rect.c.y += dir * 5.0 * s;
      for (const z of [this.parking, this.professor]) {
        z.rect.hy = 10.0;
        z.rect.hx = 2.0;
      }
    }
  }

  updateBarricade(): void {
    if (this.mission === Mission.OpenWorld) {
      for (const b of this.barricades) b.active = false;
      return;
    }
    const tmp = this.nextBarricade;
    this.nextBarricade = this.lastBarricade;
    this.lastBarricade = tmp;
    for (const b of this.barricades) b.active = true;
    const arrive = this.currDir.index();
    this.barricades[this.lastBarricade + arrive].active = false;
    const parkingPhase =
      this.blocksPassed > this.blocksForMission &&
      (this.mission === Mission.Vip || this.mission === Mission.Parking);
    if (!parkingPhase) {
      const leave = this.nextDir.index();
      this.barricades[leave + this.nextBarricade].active = false;
      this.barricades[this.nextBarricade + ((arrive + 2) % 4)].active = false;
    }
    const gx = this.dst[0] * 140.0;
    const gy = this.dst[1] * 140.0;
    const n = this.nextBarricade;
    this.barricades[n].rect.c = new Vec2(gx, gy - 32.0);
    this.barricades[n + 1].rect.c = new Vec2(gx + 32.0, gy);
    this.barricades[n + 2].rect.c = new Vec2(gx, gy + 32.0);
    this.barricades[n + 3].rect.c = new Vec2(gx - 32.0, gy);
    for (const b of this.barricades) {
      if (!b.active) continue;
      for (const c of this.cars) {
        if (c.visible && rectRect(c.rec, b.rect)) c.visible = false;
      }
    }
  }

  flipLastBarricade(): void {
    if (this.mission === Mission.OpenWorld) {
      for (const b of this.barricades) b.active = false;
      return;
    }
    for (let i = 0; i < 4; i++) {
      const z = this.barricades[this.lastBarricade + i];
      z.active = !z.active;
    }
    for (let i = 0; i < 4; i++) {
      const z = this.barricades[this.lastBarricade + i];
      if (z.active) {
        for (const c of this.cars) {
          if (c.visible && rectRect(c.rec, z.rect)) c.visible = false;
        }
      }
    }
  }

  updateCenterSplit(): void {
    const x = this.player.cellX * 140;
    const y = this.player.cellY * 140;
    this.centersplit[0].rect.c = new Vec2(x, y - 70.0);
    this.centersplit[1].rect.c = new Vec2(x, y + 70.0);
    this.centersplit[2].rect.c = new Vec2(x - 70.0, y);
    this.centersplit[3].rect.c = new Vec2(x + 70.0, y);
  }

  advanceBlock(save: SaveGame): boolean {
    if (this.nowTurning && this.gDx < 122.0 && this.gDy < 122.0) {
      this.nowTurning = false;
    }
    if (!this.preparedForNext) {
      if (this.relDirNext === 2) {
        if (this.gDx < 13.0 && this.gDy < 13.0) {
          this.preparedForNext = true;
          const cd = this.currDir;
          for (const c of this.cars) {
            if (c.visible && (c.dir.x !== cd.x || c.dir.y !== cd.y)) c.visible = false;
          }
          this.prepareCarsExceptStraight(save);
        }
      } else if (this.gDx < 30.0 && this.gDy < 30.0) {
        this.preparedForNext = true;
        this.prepareCarsExceptStraight(save);
      }
    }
    if (!this.flippedLastBarricades && (this.gCx > 50.0 || this.gCy > 50.0)) {
      this.clearAcrossCars();
      this.flippedLastBarricades = true;
      this.flipLastBarricade();
    }
    if (this.gDx < 20.0 && this.gDy < 20.0) {
      if (this.relDirNext !== 0) {
        if (!this.nowTurning) this.turnStartTime = this.travelTime;
        this.nowTurning = true;
      } else {
        this.nowTurning = false;
      }
    }
    if (this.gDx >= 10.0 || this.gDy >= 10.0) return false;
    this.blocksPassed += 1;
    this.preparedForNext = false;
    this.flippedLastBarricades = false;
    this.cur = this.dst;
    this.dst = this.nxt;
    this.currDir = this.nextDir.clone();
    this.relDirLast = this.relDirCur;
    this.relDirCur = this.relDirNext;
    this.updateCenterSplit();
    return true;
  }

  currentLane(): number {
    const d = this.currDir.x === 0 ? this.gDx : this.gDy;
    return clamp(Math.trunc(d / 3.2), 0, 2);
  }

  makeSubMission(): void {
    if (
      !this.parking.active &&
      this.subMissionLane < 0 &&
      this.travelDistance >= this.travelDistanceAtSubMission + 20.0 &&
      (this.gCx >= 12.0 || this.gCy >= 12.0) &&
      (this.gDx >= 20.0 || this.gDy >= 20.0)
    ) {
      this.subMissionLane = (this.currentLane() + 1 + this.rng.nextIntBound(2)) % 3;
    }
  }

  completeSubMission(): boolean {
    const lane = this.subMissionLane;
    if (this.parking.active || lane < 0 || lane > 2) return false;
    if (this.gCx < 11.0 && this.gCy < 11.0) return false;
    if (this.gDx < 11.0 && this.gDy < 11.0) return false;
    const d = this.currDir.x !== 0 ? this.gDy : this.gDx;
    if (Math.abs(lane * 3.2 + 1.6 - d) > 1.5 - this.player.halfWidth) return false;
    let a = this.player.angle;
    while (a > 90.0) a -= 90.0;
    if (a > 5.0 && a < 85.0) return false;
    this.subMissionLane = -1;
    this.travelDistanceAtSubMission = this.travelDistance;
    this.coinsAcquired += 1;
    this.subMissionCount += 1;
    return true;
  }

  passCheckPoint(): boolean {
    if (this.mission === Mission.OpenWorld) return false;
    if (this.mission !== Mission.Vip && this.mission !== Mission.Parking) {
      return this.checkpoint.active && circleRect(this.player.circleCur[0], this.checkpoint.rect);
    }
    if (!this.parking.active) return false;
    this.inParkingLot = false;
    const p = this.parking.rect.c;
    if (Math.abs(p.x - this.player.cx) > 0.8 || Math.abs(p.y - this.player.cy) > 0.8) return false;
    let a = this.player.angle;
    if (this.currDir.x === 0 && ((a > 80.0 && a < 100.0) || (a > 260.0 && a < 280.0))) return false;
    if (this.currDir.y === 0 && (a < 10.0 || a > 350.0 || (a > 170.0 && a < 190.0))) return false;
    while (a > 90.0) a -= 90.0;
    if (a > 8.0 && a < 82.0) return false;
    this.inParkingLot = true;
    if (this.gear !== GEAR_P) return false;
    this.professor.active = true;
    return true;
  }

  onChangeSuccess(): void {
    if (this.mission === Mission.Vip || this.mission === Mission.Parking) return;
    if (this.currDir.x === 0) this.player.v.x = 0;
    if (this.currDir.y === 0) this.player.v.y = 0;
    this.player.angle = this.currDir.index() * 90;
    const lane = this.currentLane();
    const fx = this.player.cx + this.player.v.x * 0.4;
    const fy = this.player.cy + this.player.v.y * 0.4;
    for (const c of this.cars) {
      if (c.visible && c.lane === lane && Math.abs(fx - c.rec.c.x) <= 15.0 && Math.abs(fy - c.rec.c.y) <= 15.0) {
        c.visible = false;
      }
    }
    for (const b of this.barricades) b.active = false;
  }

  private circlesHit(r: Rect): boolean {
    if (!circleRect(this.player.circleCur[0], r)) return false;
    for (let i = 1; i < 4; i++) {
      if (circleRect(this.player.circleCur[i], r)) return true;
    }
    return false;
  }

  checkCollision(): boolean {
    if (this.player.collidesBuilding()) return true;
    for (const b of this.barricades) if (b.active && this.circlesHit(b.rect)) return true;
    for (const c of this.centersplit) if (this.circlesHit(c.rect)) return true;
    for (const c of this.cars) if (c.visible && this.circlesHit(c.rec)) return true;
    return false;
  }

  checkAccident(): boolean {
    if (this.mission === Mission.OpenWorld) return false;
    const hit = this.checkCollision();
    if (hit) this.placeDriver();
    return hit;
  }

  private driverSpotFree(): boolean {
    const d = this.driver.rect;
    if (this.circlesHit(d)) return false;
    for (const b of this.barricades) if (b.active && rectRect(d, b.rect)) return false;
    for (const c of this.centersplit) if (rectRect(d, c.rect)) return false;
    for (const c of this.cars) if (c.visible && rectRect(d, c.rec)) return false;
    const gx = this.player.cellX * 140;
    const gy = this.player.cellY * 140;
    if (d.c.x - d.hx > gx - 10.0 && d.c.x + d.hx < gx + 10.0) return true;
    return d.c.y - d.hy > gy - 10.0 && d.c.y + d.hy < gy + 10.0;
  }

  placeDriver(): void {
    for (let i = 0; i < 20; i++) {
      const v = new Vec2(Math.sin(DEG2RAD * this.player.angle), -Math.cos(DEG2RAD * this.player.angle));
      v.rotateDeg(270 - i * 18);
      v.scale(3.0);
      this.driver.rect.c = new Vec2(this.player.cx + v.x, this.player.cy + v.y);
      if (this.driverSpotFree()) break;
    }
    this.driver.active = true;
  }

  update(dtIn: number, gameMode: number, input: Controls): void {
    this.drifting = false;
    const dt = Math.min(dtIn, 0.1);
    if (gameMode === MODE_PLAYING) this.travelTime += dt;
    const steer = gameMode === MODE_PLAYING || gameMode === MODE_STARTING ? input.steer : 0.0;

    this.player.braking = false;
    const brakeIn = this.mission === Mission.BrokenBrake ? false : input.brake;

    let brake = brakeIn;
    let accel = input.accel;
    const isOpen = this.mission === Mission.OpenWorld;
    if (gameMode === MODE_PLAYING) {
      if (!isOpen && this.travelTime > MAX_RUN_SECONDS) {
        brake = true;
        accel = false;
      }
      if (isOpen) {
        this.gasLeft = this.gasInitial;
      } else if (this.gasLeft < 0.0) {
        accel = false;
      } else if (accel) {
        const sl = this.speedLast;
        const k =
          sl < 5 ? 1.6 :
          sl < 10 ? 1.5 :
          sl < 15 ? 1.4 :
          sl < 20 ? 1.3 :
          sl < 25 ? 1.2 :
          sl < 30 ? 1.1 : 1.0;
        this.gasLeft -= this.fuelConsume * dtIn * k;
      } else {
        this.gasLeft -= 0.2 * dtIn * this.fuelConsume;
      }
    } else if (gameMode === MODE_STARTING) {
      brake = brakeIn;
      accel = true;
    } else if (gameMode === MODE_SUCCESS || gameMode === MODE_MULTI_ENDING) {
      brake = true;
      accel = false;
    }

    this.player.a = Vec2.zero();
    const carDir = new Vec2(Math.sin(DEG2RAD * this.player.angle), -Math.cos(DEG2RAD * this.player.angle));
    carDir.normalize();
    const moveDir = this.player.v.clone();
    moveDir.normalize();

    this.speedLast = this.speed;
    const sl = this.speedLast;

    if (sl < 2.0 && this.gasLeft > 0.0 && gameMode === MODE_PLAYING) {
      if (this.gear === GEAR_D) this.player.a.addScaled(carDir, 1.0);
      else if (this.gear === GEAR_R) this.player.a.addScaled(carDir, -1.0);
      if (!accel && !brake) this.gasLeft -= 0.8 * dtIn * this.fuelConsume;
    }
    if (this.gasLeft < 0.0) this.player.a.addScaled(moveDir, -2.0);
    if (brake) {
      if (gameMode === MODE_PLAYING && sl > 3.0) this.brakeTime += dt;
      if (gameMode === MODE_SUCCESS || gameMode === MODE_MULTI_ENDING) {
        this.player.a.addScaled(moveDir, -sl * 0.5);
      } else {
        this.player.a.addScaled(moveDir, -(this.brakePower + sl * 0.34));
      }
      this.player.braking = true;
    } else if (accel) {
      if (this.gear === GEAR_D) this.player.a.addScaled(carDir, this.enginePower);
      else if (this.gear === GEAR_R) this.player.a.addScaled(carDir, -this.enginePower);
    }

    const v = this.player.v;
    if (sl > 0.1) {
      this.player.a.addScaled(v, -0.2 / sl - 0.07 - sl * 0.0015);
    } else {
      this.player.a.addScaled(v, -0.07 - sl * 0.0015);
    }

    const heading =
      this.gear === GEAR_R
        ? new Vec2(-Math.sin(DEG2RAD * this.player.angle) * sl, Math.cos(DEG2RAD * this.player.angle) * sl)
        : new Vec2(Math.sin(DEG2RAD * this.player.angle) * sl, -Math.cos(DEG2RAD * this.player.angle) * sl);
    const inertia = new Vec2(heading.x - this.player.v.x, heading.y - this.player.v.y);
    this.vecInertia = inertia;
    const driftV = inertia.clone();
    const inertiaLen = inertia.len();
    const grip = this.tirePower;
    if (inertiaLen > grip * dt) {
      this.drifting = true;
      driftV.scale((grip * dt) / inertiaLen);
    }
    this.player.v.addScaled(this.player.a, dt);
    this.player.v.add(driftV);
    if (brake && sl < 0.75) this.player.v = Vec2.zero();

    this.speed = this.player.v.len();

    if (gameMode === MODE_PLAYING || gameMode === MODE_SUCCESS || gameMode === MODE_MULTI_ENDING) {
      const wheel = steer * this.player.wheelFactor;
      this.player.wheelAngle = wheel;
      if (sl > 0.3) {
        if (this.gear === GEAR_D) this.player.angle += wheel * sl * dt;
        else if (this.gear === GEAR_R) this.player.angle -= wheel * sl * dt;
      }
      while (this.player.angle > 360.0) this.player.angle -= 360.0;
      while (this.player.angle < 0.0) this.player.angle += 360.0;
      this.player.x += this.player.v.x * dt;
      this.player.y += this.player.v.y * dt;
      this.player.angDistance += this.speed * dt * this.player.angVelocity;

      const along =
        this.currDir.x === 0
          ? this.dst[1] * 140.0 - this.player.y
          : this.dst[0] * 140.0 - this.player.x;
      this.player.missionDistance = this.blocksPassed * 140 + 130 - Math.abs(along);
      this.travelDistance += this.speed * dt;
      if (this.drifting) this.driftDistance += (inertiaLen - this.tirePower * dt) * dt;
      this.player.moveTo();
      if (isOpen && gameMode === MODE_PLAYING) {
        this.resolveOpenWorldBump();
      }
      const s = Math.sin(DEG2RAD * this.player.angle);
      const c = Math.cos(DEG2RAD * this.player.angle);
      this.player.cx = this.player.x + s * this.player.pitch;
      this.player.cy = this.player.y - c * this.player.pitch;
      this.player.cellX = javaRound(this.player.cx / BLOCK);
      this.player.cellY = javaRound(this.player.cy / BLOCK);
      if (isOpen) {
        this.updateCenterSplit();
      }
    } else {
      this.player.wheelAngle = 0;
    }

    this.elapsedClock += dt;
    if (this.flashSignalCooldown > 0) this.flashSignalCooldown -= dt;
    if (this.hornSignalCooldown > 0) this.hornSignalCooldown -= dt;
    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      const rem = this.flashTimer;
      const onWin = rem > 0.34 || (rem > 0.02 && rem < 0.22);
      this.flashLevel = onWin ? 1.0 : this.flashHeld ? 1.0 : 0.0;
      if (this.flashTimer <= 0) this.flashTimer = 0;
    } else {
      this.flashLevel = this.flashHeld ? 1.0 : 0.0;
      // Continuously nudge cars ahead while holding high-beam flash
      if (this.flashHeld && this.flashSignalCooldown <= 0 && gameMode === MODE_PLAYING) {
        this.flashSignalCooldown = 0.9;
        const fx = Math.sin(DEG2RAD * this.player.angle);
        const fy = -Math.cos(DEG2RAD * this.player.angle);
        const pv = this.playerTrafficView();
        for (let i = 0; i < this.cars.length; i++) {
          this.cars[i].reactToPlayerSignal(this.player.cx, this.player.cy, fx, fy, 'flash', this.cars, pv);
        }
      }
    }

    if (gameMode !== MODE_STARTING) {
      const pv = this.playerTrafficView();
      const ctx = this.ctxScratch;
      ctx.openWorld = isOpen;
      ctx.isNight = this.isNightContext;
      ctx.rightDriver = this.rightDriverContext;
      ctx.elapsed = this.elapsedClock;
      for (let i = 0; i < this.cars.length; i++) {
        if (this.cars[i].visible) {
          this.cars[i].update(dt, pv, this.barricades, this.cars, ctx);
        }
      }
      if (isOpen && gameMode === MODE_PLAYING) {
        this.updateOpenWorldTraffic(dt);
      }
    }

    this.gCx = Math.abs(this.cur[0] * 140.0 - this.player.cx);
    this.gCy = Math.abs(this.cur[1] * 140.0 - this.player.cy);
    this.gDx = Math.abs(this.dst[0] * 140.0 - this.player.cx);
    this.gDy = Math.abs(this.dst[1] * 140.0 - this.player.cy);

    if (this.blocksPassed > this.blocksForMission && this.mission === Mission.Drift && this.driftDistance > 40.0) {
      this.checkpoint.active = true;
    }
    if (this.speed > this.speedMax) this.speedMax = this.speed;

    switch (this.mission) {
      case Mission.Vip:
        this.score =
          150.0 - (this.travelTime * 0.4 + this.driftDistance + this.brakeTime * 0.5) * this.comfortConsume;
        break;
      case Mission.Fuel:
        this.score = (this.gasLeft * 150.0) / this.gasInitial;
        break;
      case Mission.BrokenBrake:
      case Mission.Truck:
        this.score = 150.0 - this.travelTime;
        break;
      case Mission.Parking:
        this.score = 135.0 - this.travelTime * 2.0;
        break;
      default:
        this.score = 135.0 - this.travelTime;
        break;
    }
    this.poslist.insert(dt, this.player.angle);
  }

  private resolveOpenWorldBump(): void {
    const p = this.player;
    const gx = p.cellX * BLOCK;
    const gy = p.cellY * BLOCK;
    const dx = p.x - gx;
    const dy = p.y - gy;
    const adx = Math.abs(dx);
    const ady = Math.abs(dy);
    // Wall arms sit at 10.14..10.58; carved wall gates are at [17..33] & [45..60]; building facades start at 12.8
    const inXGate = adx > 10.0 && isInOpenWallGate(ady);
    const inZGate = ady > 10.0 && isInOpenWallGate(adx);
    const inCornerPiazza = adx + ady < 29.5; // chamfered marble plaza corners allow extra turning apron
    const wallLimit = 9.55;
    const promenadeLimit = 11.9;
    const limitX = inZGate || inCornerPiazza ? promenadeLimit : wallLimit;
    const limitY = inXGate || inCornerPiazza ? promenadeLimit : wallLimit;

    if (adx > limitX && ady > limitY) {
      const penX = adx - limitX;
      const penY = ady - limitY;
      if (penX < penY) {
        p.x = gx + Math.sign(dx) * limitX;
        p.v.x *= -0.18;
        p.v.y *= 0.90;
        this.bumpRollImpulse = -Math.sign(dx) * 0.09;
      } else {
        p.y = gy + Math.sign(dy) * limitY;
        p.v.y *= -0.18;
        p.v.x *= 0.90;
        this.bumpPitchImpulse = 0.07;
      }
      this.bumpHeaveImpulse = -0.04;
      this.bumpEventId += 1;
      p.moveTo();
    }
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      if (!c.visible || !this.circlesHit(c.rec)) continue;
      // Use car center (cx/cy) vs traffic rect center for clean minimum-translation-vector separation
      const ox = p.cx - c.rec.c.x;
      const oy = p.cy - c.rec.c.y;
      const distLen = Math.hypot(ox, oy) || 1;
      const nx = ox / Math.max(c.rec.hx, 0.5);
      const ny = oy / Math.max(c.rec.hy, 0.5);
      const pWeight = c.parked ? 0.95 : 0.58;
      const cWeight = c.parked ? 0.05 : 0.52;

      let pushX = 0;
      let pushY = 0;
      let impVx = 0;
      let impVy = 0;

      if (Math.abs(nx) > Math.abs(ny)) {
        const sgn = Math.sign(ox || (dx >= 0 ? 1 : -1));
        const pen = Math.max(0.28, c.rec.hx + p.halfWidth + 0.36 - Math.abs(ox));
        p.x += sgn * pen * pWeight;
        pushX = -sgn * pen * cWeight;
        const relVx = p.v.x - c.v.x;
        if (relVx * sgn < 0) {
          impVx = clamp(relVx * 0.56, -8.5, 8.5);
          p.v.x = p.v.x * 0.38 + sgn * Math.min(2.6, Math.abs(relVx) * 0.25);
        } else {
          p.v.x += sgn * 1.1;
        }
        p.v.y *= 0.92;
        if (c.hitCooldown <= 0) {
          this.bumpRollImpulse = sgn * 0.11;
          this.bumpHeaveImpulse = -0.05;
          this.bumpEventId += 1;
        }
      } else {
        const sgn = Math.sign(oy || (dy >= 0 ? 1 : -1));
        const pen = Math.max(0.28, c.rec.hy + p.halfWidth + 0.36 - Math.abs(oy));
        p.y += sgn * pen * pWeight;
        pushY = -sgn * pen * cWeight;
        const relVy = p.v.y - c.v.y;
        if (relVy * sgn < 0) {
          impVy = clamp(relVy * 0.56, -8.5, 8.5);
          p.v.y = p.v.y * 0.38 + sgn * Math.min(2.6, Math.abs(relVy) * 0.25);
        } else {
          p.v.y += sgn * 1.1;
        }
        p.v.x *= 0.92;
        if (c.hitCooldown <= 0) {
          this.bumpPitchImpulse = 0.09;
          this.bumpHeaveImpulse = -0.05;
          this.bumpEventId += 1;
        }
      }

      // Gently guard normal direction if vector was nearly degenerate
      if (distLen < 0.05) {
        p.x += 0.35;
        pushX -= 0.35;
      }

      c.applyBumpImpulse(impVx, impVy, pushX, pushY);
      p.moveTo();
    }
    this.speed = p.v.len();
  }

  private seedInitialOpenWorldTraffic(save: SaveGame): void {
    const rd = save.rightDriver;
    this.rightDriverContext = rd;
    let placed = 0;
    for (let attempt = 0; attempt < 90 && placed < this.trafficTarget; attempt++) {
      if (this.trySpawnOpenWorldCar(rd, attempt < 6 ? 1.0 : 0.0)) placed++;
    }
  }

  private updateOpenWorldTraffic(dt: number): void {
    const px = this.player.cx;
    const py = this.player.cy;
    let active = 0;
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      if (!c.visible) continue;
      const dist = Math.hypot(c.rec.c.x - px, c.rec.c.y - py);
      if (dist > 225.0) {
        c.visible = false;
      } else {
        active++;
      }
    }

    this.openTrafficTimer -= dt;
    if (this.openTrafficTimer > 0) return;
    this.openTrafficTimer = 0.22;

    if (active < this.trafficTarget) {
      const burst = Math.min(3, this.trafficTarget - active);
      for (let b = 0; b < burst; b++) {
        this.trySpawnOpenWorldCar(this.rightDriverContext, 0);
      }
    }
  }

  private trySpawnOpenWorldCar(rd: boolean, nearBias: number): boolean {
    const slot = this.cars.findIndex((c) => !c.visible);
    if (slot === -1) return false;
    const pCellX = this.player.cellX;
    const pCellY = this.player.cellY;
    const px = this.player.cx;
    const py = this.player.cy;
    const pDir = new GridDir(
      Math.round(Math.sin(DEG2RAD * this.player.angle)),
      Math.round(-Math.cos(DEG2RAD * this.player.angle))
    );
    const pDirIdx = pDir.index();

    // Pick a nearby block cell (mostly ahead/beside player, some behind so faster cars arrive organically)
    const ringRoll = this.rng.nextFloat();
    let cx = pCellX;
    let cy = pCellY;
    if (nearBias > 0.5 || ringRoll < 0.55) {
      cx = pCellX + this.rng.nextIntBound(3) - 1;
      cy = pCellY + this.rng.nextIntBound(3) - 1;
    } else if (ringRoll < 0.85) {
      cx = pCellX + pDir.x + (this.rng.nextIntBound(3) - 1);
      cy = pCellY + pDir.y + (this.rng.nextIntBound(3) - 1);
    } else {
      cx = pCellX - pDir.x;
      cy = pCellY - pDir.y;
    }

    // Bias ~70% along/against the player's road axis so streets feel active and purposeful
    const dir = new GridDir();
    const axisRoll = this.rng.nextFloat();
    if (axisRoll < 0.45) {
      dir.setIndex(pDirIdx);
    } else if (axisRoll < 0.7) {
      dir.setIndex((pDirIdx + 2) & 3);
    } else {
      dir.setIndex((pDirIdx + (axisRoll < 0.85 ? 1 : 3)) & 3);
    }

    // Keep spawns on mid-road segments, well clear of intersection aprons
    const offset = 30.0 + this.rng.nextFloat() * 74.0;
    const lane = this.rng.nextIntBound(3);
    const parked = lane === 2 && this.rng.nextFloat() < 0.14 && offset > 36 && offset < 98;

    const side = rd ? -1.0 : 1.0;
    const laneOff = lane * 3.2 + 1.6;
    const sx = cx * BLOCK + dir.x * offset - dir.y * laneOff * side;
    const sy = cy * BLOCK + dir.y * offset + dir.x * laneOff * side;

    const pdx = sx - px;
    const pdy = sy - py;
    const dSq = pdx * pdx + pdy * pdy;
    if (dSq < 28.0 * 28.0 || dSq > 205.0 * 205.0) return false;

    for (let i = 0; i < this.cars.length; i++) {
      const o = this.cars[i];
      if (!o.visible) continue;
      if (Math.abs(o.rec.c.x - sx) < 8.0 && Math.abs(o.rec.c.y - sy) < 10.0) return false;
    }

    const trafficPool = Math.max(1, PLAYER_CARS - 1);
    let k = this.rng.nextIntBound(trafficPool);
    if (this.carMode < PLAYER_CARS && k >= this.carMode) k += 1;
    k = Math.max(0, Math.min(PLAYER_CARS - 1, k));

    const baseVmax = lane === 0 ? 44 : lane === 1 ? 34 : 26;
    const initKmh = parked ? 0 : baseVmax * (0.58 + this.rng.nextFloat() * 0.34);
    const accel = parked ? 0 : 8 + this.rng.nextFloat() * 6;
    const hazard = parked && this.rng.nextFloat() < 0.4;
    this.cars[slot].set(slot, k, cx, cy, dir, offset, lane, accel, initKmh, parked ? 0 : baseVmax, rd, {
      parked,
      hazard,
    });
    return true;
  }

  private addCars(
    kind: number,
    cell: [number, number],
    dir: GridDir,
    offset: number,
    lane: number,
    accel: number,
    init: number,
    vmax: number,
    rd: boolean
  ): void {
    const slot = this.cars.findIndex((c) => !c.visible);
    if (slot === -1) return;
    const pool = this.carMode < PLAYER_CARS ? PLAYER_CARS - 1 : PLAYER_CARS;
    let k = ((kind % pool) + pool) % pool;
    if (this.carMode < PLAYER_CARS && k >= this.carMode) k += 1;
    k = Math.max(0, Math.min(PLAYER_CARS - 1, k));
    this.cars[slot].set(slot, k, cell[0], cell[1], dir, offset, lane, accel, init, vmax, rd);
  }

  private nextAiPick(): number {
    const v = this.infoCur.aicar[this.curAi % 40];
    this.curAi += 1;
    return v;
  }

  private halfLen(kind: number): number {
    return getCar(kind).halfLength;
  }

  clearAcrossCars(): void {
    const cd = this.currDir;
    for (const c of this.cars) {
      if (!c.visible) continue;
      if (cd.x === 0 && c.dir.y === 0) c.visible = false;
      if (cd.y === 0 && c.dir.x === 0) c.visible = false;
    }
  }

  clearFarAwayCars(): void {
    const px = this.player.cx;
    const py = this.player.cy;
    for (const c of this.cars) {
      if (c.visible && Math.abs(c.rec.c.x - px) + Math.abs(c.rec.c.y - py) > 140.0) c.visible = false;
    }
  }

  clearZone(cx: number, cy: number, dir: GridDir): void {
    const fx = Math.trunc(((cx * 4 + dir.x * 3) * 140) / 4);
    const fy = Math.trunc(((cy * 4 + dir.y * 3) * 140) / 4);
    for (const c of this.cars) {
      if (
        c.visible &&
        c.dir.x === dir.x &&
        c.dir.y === dir.y &&
        Math.abs(fx - c.rec.c.x) + Math.abs(fy - c.rec.c.y) < 70.0
      ) {
        c.visible = false;
      }
    }
  }

  prepareCarsExceptStraight(save: SaveGame): void {
    if (this.relDirNext === 0) return;
    const rd = save.rightDriver;
    const { dst, nxt } = this;
    const nd = this.nextDir;
    const nrd = this.nextRDir;
    const trafficPool = Math.max(1, PLAYER_CARS - 1);
    let laneSeed = this.rng.nextIntBound(3);
    let kind = this.rng.nextIntBound(trafficPool);
    const finalApproach =
      this.blocksPassed >= this.blocksForMission &&
      (this.mission === Mission.Vip || this.mission === Mission.Parking);
    if (!finalApproach) {
      let lastLane = laneSeed;
      for (let i = 0; i < 2; i++) {
        const pick = this.nextAiPick();
        const k1 = (kind + 1 + this.rng.nextIntBound(Math.max(1, trafficPool - 1))) % trafficPool;
        const base = i * 21 + 38;
        const jitter = (this.rng.nextFloat() - 0.5) * 4.0;
        this.addCars(k1, dst, nd, base + jitter * (4.5 - this.halfLen(k1)), (pick + 1) % 3, 4, i + 10, i * 4 + 30, rd);
        kind = (k1 + 1 + this.rng.nextIntBound(Math.max(1, trafficPool - 1))) % trafficPool;
        const j2 = (this.rng.nextFloat() - 0.5) * 4.0 * (4.5 - this.halfLen(kind));
        this.addCars(kind, dst, nd, base + j2, (pick + 2) % 3, 4, i + 10, i * 4 + 32, rd);
        lastLane = pick;
      }
      kind = (kind + 1 + this.rng.nextIntBound(Math.max(1, trafficPool - 1))) % trafficPool;
      const j = (this.rng.nextFloat() - 0.5) * 4.0 * (4.5 - this.halfLen(kind)) + 80.0;
      this.addCars(kind, dst, nd, j, lastLane, 4, 12, 38, rd);
      laneSeed = lastLane;
    } else {
      for (let i = 0; i < 9; i++) {
        if (i === 4) continue;
        kind = (kind + 1 + this.rng.nextIntBound(Math.max(1, trafficPool - 1))) % trafficPool;
        this.addCars(kind, dst, nd, i * 6.25 + 45.0, 2, 0, 0, 0, rd);
      }
    }
    for (let i = 0; i < 4; i++) {
      const k = (kind + 1 + this.rng.nextIntBound(Math.max(1, trafficPool - 1))) % trafficPool;
      laneSeed = laneSeed !== 1 ? 1 : (laneSeed + 1 + this.rng.nextIntBound(2)) % 3;
      const base = (i - 1) * 21 + 28;
      const jitter = (this.rng.nextFloat() - 0.5) * 4.0;
      this.addCars(k, nxt, nrd, base + jitter * (4.5 - this.halfLen(k)), (laneSeed + 1) % 3, 4, i + 1, 32, rd);
      kind = (k + 1 + this.rng.nextIntBound(Math.max(1, trafficPool - 1))) % trafficPool;
      const j2 = (this.rng.nextFloat() - 0.5) * 4.0 * (4.5 - this.halfLen(kind));
      this.addCars(kind, nxt, nrd, base + j2, (laneSeed + 2) % 3, 4, i + 1, 32, rd);
    }
  }

  prepareCarsForStraight(save: SaveGame): void {
    const rd = save.rightDriver;
    const { dst, nxt } = this;
    const nd = this.nextDir;
    const nrd = this.nextRDir;
    const trafficPool = Math.max(1, PLAYER_CARS - 1);
    this.clearZone(dst[0], dst[1], nd);
    let kind = this.rng.nextIntBound(trafficPool);
    let lane = this.rng.nextIntBound(3);
    if (this.mission === Mission.Highway || this.mission === Mission.Lane) {
      for (let i = 0; i < 4; i++) {
        const pick = this.nextAiPick();
        const k1 = (kind + 1 + this.rng.nextIntBound(Math.max(1, trafficPool - 1))) % trafficPool;
        const base = i * 21 + 28;
        const jitter = (this.rng.nextFloat() - 0.5) * 3.0;
        this.addCars(k1, dst, nd, base + jitter * (4.5 - this.halfLen(k1)), (pick + 1) % 3, 4, i + 12, 38, rd);
        kind = (k1 + 1 + this.rng.nextIntBound(Math.max(1, trafficPool - 1))) % trafficPool;
        const j2 = (this.rng.nextFloat() - 0.5) * 3.0 * (4.5 - this.halfLen(kind));
        this.addCars(kind, dst, nd, base + j2, (pick + 2) % 3, 4, i + 12, 38, rd);
        lane = pick;
      }
    } else {
      for (let i = 0; i < 3; i++) {
        const pick = this.nextAiPick();
        const k1 = (kind + 1 + this.rng.nextIntBound(Math.max(1, trafficPool - 1))) % trafficPool;
        const base = i * 21 - 10;
        const jitter = (this.rng.nextFloat() - 0.5) * 4.0;
        this.addCars(k1, dst, nd, jitter * (4.5 - this.halfLen(k1)) + base, (pick + 1) % 3, 2, i + 18, 38, rd);
        kind = (k1 + 1 + this.rng.nextIntBound(Math.max(1, trafficPool - 1))) % trafficPool;
        const j2 = (this.rng.nextFloat() - 0.5) * 4.0 * (4.5 - this.halfLen(kind));
        this.addCars(kind, dst, nd, base + j2, (pick + 2) % 3, 2, i + 18, 38, rd);
        lane = pick;
      }
    }
    for (let i = 0; i < 3; i++) {
      const l5 = lane !== 1 ? 1 : (lane + 1 + this.rng.nextIntBound(2)) % 3;
      const k = (kind + 1 + this.rng.nextIntBound(Math.max(1, trafficPool - 1))) % trafficPool;
      const base = (i - 1) * 21 + 28;
      const jitter = (this.rng.nextFloat() - 0.5) * 4.0;
      this.addCars(k, nxt, nrd, base + jitter * (4.5 - this.halfLen(k)), (l5 + 1) % 3, 4, i + 1, 30, rd);
      kind = (k + 1 + this.rng.nextIntBound(Math.max(1, trafficPool - 1))) % trafficPool;
      const j2 = (this.rng.nextFloat() - 0.5) * 4.0 * (4.5 - this.halfLen(kind));
      this.addCars(kind, nxt, nrd, base + j2, (l5 + 2) % 3, 4, i + 1, 30, rd);
      lane = l5;
    }
  }

  runStats(): RunStats {
    return {
      mission: this.mission,
      car: this.carMode,
      travelDistance: this.travelDistance,
      driftDistance: this.driftDistance,
      travelTime: this.travelTime,
      coinsAcquired: this.coinsAcquired,
      subMissions: this.subMissionCount,
      perfectTurns: this.perfectTurns,
      speedMax: this.speedMax,
      speed: this.speed,
      score: this.score,
    };
  }
}
