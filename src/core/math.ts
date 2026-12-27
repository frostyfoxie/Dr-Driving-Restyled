export const VEC_DEG2RAD = 0.01745;
export const DEG2RAD = 0.017453292;
export const RAD2DEG = 57.29578;
export const BLOCK = 140;

export function javaRound(x: number): number {
  return Math.floor(x + 0.5);
}

export class Vec2 {
  constructor(public x = 0, public y = 0) {}

  static zero(): Vec2 {
    return new Vec2(0, 0);
  }

  clone(): Vec2 {
    return new Vec2(this.x, this.y);
  }

  len(): number {
    return Math.sqrt(this.x * this.x + this.y * this.y);
  }

  distSq(x: number, y: number): number {
    const dx = this.x - x;
    const dy = this.y - y;
    return dx * dx + dy * dy;
  }

  addScaled(o: Vec2, s: number): void {
    this.x += o.x * s;
    this.y += o.y * s;
  }

  add(o: Vec2): void {
    this.x += o.x;
    this.y += o.y;
  }

  scale(s: number): void {
    this.x *= s;
    this.y *= s;
  }

  normalize(): void {
    const d = this.len();
    if (d !== 0) {
      this.x /= d;
      this.y /= d;
    }
  }

  rotateDeg(deg: number): void {
    const r = deg * VEC_DEG2RAD;
    const c = Math.cos(r);
    const s = Math.sin(r);
    const x = this.x;
    const y = this.y;
    this.x = x * c - y * s;
    this.y = x * s + y * c;
  }
}

export interface Circle {
  c: Vec2;
  r: number;
}

export function makeCircle(x = 0, y = 0, r = 0): Circle {
  return { c: new Vec2(x, y), r };
}

export interface Rect {
  c: Vec2;
  hx: number;
  hy: number;
}

export function makeRect(x = 0, y = 0, hx = 0, hy = 0): Rect {
  return { c: new Vec2(x, y), hx, hy };
}

export interface Zone {
  active: boolean;
  rect: Rect;
}

export function makeZone(hx = 0, hy = 0, active = true): Zone {
  return { active, rect: makeRect(0, 0, hx, hy) };
}

export class GridDir {
  constructor(public x = 1, public y = 0) {}

  clone(): GridDir {
    return new GridDir(this.x, this.y);
  }

  index(): number {
    if (this.y < 0) return 0;
    if (this.y > 0) return 2;
    if (this.x < 0) return 3;
    return 1;
  }

  turnedIndex(rel: number): number {
    let i = this.index() + rel;
    while (i < 0) i += 4;
    while (i > 3) i -= 4;
    return i;
  }

  setIndex(i: number): void {
    const m = ((i % 4) + 4) % 4;
    if (m === 0) {
      this.x = 0;
      this.y = -1;
    } else if (m === 1) {
      this.x = 1;
      this.y = 0;
    } else if (m === 2) {
      this.x = 0;
      this.y = 1;
    } else {
      this.x = -1;
      this.y = 0;
    }
  }
}

export function expectedScore(mine: number, opp: number): number {
  return 1.0 / (Math.pow(10, (opp - mine) / 4000.0) + 1.0);
}

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

export function circleRect(c: Circle, r: Rect): boolean {
  const cx = c.c.x;
  const cy = c.c.y;
  if (cx + c.r < r.c.x - r.hx || cx - c.r > r.c.x + r.hx) return false;
  if (cy + c.r < r.c.y - r.hy || cy - c.r > r.c.y + r.hy) return false;
  const px = clamp(cx, r.c.x - r.hx, r.c.x + r.hx);
  const py = clamp(cy, r.c.y - r.hy, r.c.y + r.hy);
  return c.c.distSq(px, py) < c.r * c.r;
}

export function rectRect(a: Rect, b: Rect): boolean {
  return !(
    a.c.x - a.hx > b.c.x + b.hx ||
    a.c.x + a.hx < b.c.x - b.hx ||
    a.c.y - a.hy > b.c.y + b.hy ||
    a.c.y + a.hy < b.c.y - b.hy
  );
}
