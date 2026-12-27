import { getCar } from './cars';
import { BLOCK, Circle, circleRect, clamp, GridDir, makeRect, Rect, rectRect, Vec2, Zone } from './math';

export const MAX_TRAFFIC = 50;

export interface VehicleCollisionView {
  circleCur: Circle[];
}

export class TrafficCar {
  visible = false;
  id = -1;
  kind = 0;
  angle = 0;
  braking = false;
  dir = Vec2.zero();
  rec: Rect = makeRect();
  future: Rect = makeRect();
  v = Vec2.zero();
  a = Vec2.zero();
  vMax = 12.0;
  lane = 0;
  angDistance = 0.0;
  angVelocity = 100.0;
  wheelHeight = 0.375;
  wheelFront = 0.0;
  wheelBack = 0.0;
  wheelWidthRatio = 0.0;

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
    rightDriver: boolean
  ): void {
    this.visible = true;
    this.id = id;
    this.vMax = vmaxKmh / 3.6;
    this.lane = lane;
    const idx = dir.index();
    this.kind = kind;
    const info = getCar(kind);
    this.wheelHeight = info.wheelHeight;
    this.wheelFront = info.wheelFront;
    this.wheelBack = info.wheelBack;
    this.wheelWidthRatio = info.wheelWidthRatio;
    this.angDistance = 0.0;
    this.angVelocity = 50.0 / info.wheelHeight;

    this.rec.c.x = cellX * BLOCK + dir.x * offset;
    this.rec.c.y = cellY * BLOCK + dir.y * offset;
    const acc = accelKmh / 3.6;
    this.a = new Vec2(dir.x * acc, dir.y * acc);
    const v0 = initKmh / 3.6;
    this.v = new Vec2(dir.x * v0, dir.y * v0);
    this.dir = new Vec2(dir.x, dir.y);
    this.angle = idx * 90;
    this.braking = false;
    if (dir.x === 0) {
      this.rec.hy = info.halfLength;
      this.rec.hx = info.halfWidth;
    } else {
      this.rec.hy = info.halfWidth;
      this.rec.hx = info.halfLength;
    }
    const side = rightDriver ? -1.0 : 1.0;
    const laneOff = lane * 3.2 + 1.6;
    this.rec.c.x -= dir.y * laneOff * side;
    this.rec.c.y += laneOff * dir.x * side;
    this.future.hy = this.rec.hy + Math.abs(this.dir.y) * 3.0;
    this.future.hx = this.rec.hx + Math.abs(this.dir.x) * 3.0;
  }

  private frontSafe(player: VehicleCollisionView, barricades: Zone[], cars: TrafficCar[]): boolean {
    this.future.c.x = this.rec.c.x + this.dir.x * 3.0 + this.v.x * 0.3;
    this.future.c.y = this.rec.c.y + this.dir.y * 3.0 + this.v.y * 0.3;
    const f = this.future;
    if (
      circleRect(player.circleCur[0], f) &&
      (circleRect(player.circleCur[1], f) ||
        circleRect(player.circleCur[2], f) ||
        circleRect(player.circleCur[3], f))
    ) {
      return false;
    }
    for (let i = 0; i < barricades.length; i++) {
      const b = barricades[i];
      if (b.active && rectRect(b.rect, f)) return false;
    }
    for (let i = 0; i < cars.length; i++) {
      const o = cars[i];
      if (o.visible && o.id !== this.id && rectRect(o.rec, f)) return false;
    }
    return true;
  }

  private brake(dt: number): void {
    this.braking = true;
    this.v.x -= this.dir.x * 7.0 * dt;
    this.v.y -= this.dir.y * 7.0 * dt;
    if (Math.abs(this.v.x) < 1.0) this.v.x = 0.0;
    if (Math.abs(this.v.y) < 1.0) this.v.y = 0.0;
  }

  update(dt: number, player: VehicleCollisionView, barricades: Zone[], cars: TrafficCar[]): void {
    if (!this.visible) return;
    this.braking = false;
    if (this.vMax < 1.0) return;
    if (this.frontSafe(player, barricades, cars)) {
      this.v.x = clamp(this.v.x + this.a.x * dt, -this.vMax, this.vMax);
      this.v.y = clamp(this.v.y + this.a.y * dt, -this.vMax, this.vMax);
    } else {
      this.brake(dt);
    }
    this.rec.c.x += this.v.x * dt;
    this.rec.c.y += this.v.y * dt;
    this.angDistance += Math.abs(this.v.x + this.v.y) * dt * this.angVelocity;
    if (this.angDistance > 360.0) this.angDistance -= 360.0;
  }
}
