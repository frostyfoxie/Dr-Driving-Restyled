import { clamp } from '../core/math';

export const PAD_ANALOG = 1;
export const PAD_BUTTON = 2;
export const PAD_CLICK = 3;
export const PAD_GEAR = 4;

export interface Pad {
  angle: number;
  angleLast: number;
  cpx: number;
  cpy: number;
  cx: number;
  cy: number;
  visible: boolean;
  rx: number;
  ry: number;
  szx: number;
  szy: number;
  x: number;
  y: number;
  on: boolean;
  active: boolean;
  clicked: boolean;
  texture: number;
  kind: number;
}

function makePad(): Pad {
  return {
    angle: 0,
    angleLast: 0,
    cpx: 0,
    cpy: 0,
    cx: 0,
    cy: 0,
    visible: false,
    rx: 0,
    ry: 0,
    szx: 0,
    szy: 0,
    x: 0,
    y: 0,
    on: false,
    active: false,
    clicked: false,
    texture: -1,
    kind: 0,
  };
}

export class Pads {
  p: Pad[] = Array.from({ length: 48 }, makePad);
  clickPending = false;
  private ptrPads = new Map<number, number[]>();

  setPad(i: number, kind: number, tex: number, x: number, y: number, szx: number, szy: number): void {
    const n = this.p[i];
    n.kind = kind;
    n.texture = tex;
    n.x = x;
    n.y = y;
    n.rx = x;
    n.ry = y;
    n.szx = szx;
    n.szy = szy;
  }

  activate(i: number): void {
    const n = this.p[i];
    if (n.active) return;
    n.active = true;
    n.visible = true;
    n.on = false;
    n.clicked = false;
  }

  private releasePadFromPointers(padIndex: number): void {
    for (const [pid, list] of this.ptrPads.entries()) {
      const next = list.filter((idx) => idx !== padIndex);
      if (next.length === 0) this.ptrPads.delete(pid);
      else if (next.length !== list.length) this.ptrPads.set(pid, next);
    }
  }

  clear(): void {
    this.ptrPads.clear();
    for (const n of this.p) {
      n.active = false;
      n.visible = false;
      n.on = false;
      n.clicked = false;
      n.angle = 0;
    }
  }

  deactivate(i: number): void {
    const n = this.p[i];
    n.active = false;
    n.on = false;
    n.clicked = false;
    n.rx = n.x;
    n.ry = n.y;
    this.releasePadFromPointers(i);
  }

  deactivateAll(): void {
    this.ptrPads.clear();
    for (const n of this.p) {
      n.active = false;
      n.on = false;
      n.clicked = false;
      n.angle = 0;
      n.rx = n.x;
      n.ry = n.y;
    }
  }

  getClicked(i: number): boolean {
    const c = this.p[i].clicked;
    if (c) this.clickPending = true;
    this.p[i].clicked = false;
    return c;
  }

  hide(i: number): void {
    const n = this.p[i];
    n.active = false;
    n.visible = false;
    n.on = false;
    n.clicked = false;
    n.rx = n.x;
    n.ry = n.y;
    this.releasePadFromPointers(i);
  }

  show(i: number): void {
    const n = this.p[i];
    if (n.visible) return;
    n.active = true;
    n.visible = true;
    n.on = false;
    n.clicked = false;
  }

  private wrap360(a: number): number {
    while (a < 0) a += 360;
    while (a > 360) a -= 360;
    return a;
  }

  private isPadHeldByOtherPointer(padIndex: number, excludePid: number): boolean {
    for (const [pid, list] of this.ptrPads.entries()) {
      if (pid === excludePid) continue;
      if (list.includes(padIndex)) return true;
    }
    return false;
  }

  onBegan(x: number, y: number, pid = 0): void {
    const owned: number[] = [];
    for (let i = 0; i < this.p.length; i++) {
      const n = this.p[i];
      if (!n.active) continue;
      const { x: px, szx: sx, y: py, szy: sy } = n;
      if (n.kind === PAD_ANALOG) {
        if (x < px - sx - 36 || x > px + sx + 36 || y < py - sy - 36 || y > py + sy + 36) continue;
        const dist = Math.hypot(x - px, y - py);
        if (dist < 24) n.clicked = true;
        if (dist < 210) {
          if (dist > 4) {
            const fa = this.wrap360((Math.atan2(y - py, x - px) * 180) / Math.PI);
            n.angleLast = fa;
          }
          n.on = true;
          owned.push(i);
        }
      } else {
        const slop = n.kind === PAD_CLICK ? 8 : 14;
        if (x < px - sx - slop || x > px + sx + slop || y < py - sy - slop || y > py + sy + slop) {
          continue;
        }
        n.on = true;
        n.cpx = Math.trunc(x - px);
        n.cpy = Math.trunc(y - py);
        n.cx = n.cpx;
        n.cy = n.cpy;
        if (n.kind === PAD_CLICK) {
          n.rx = px + 3;
          n.ry = py + 3;
        }
        owned.push(i);
      }
    }
    if (owned.length > 0) {
      this.ptrPads.set(pid, owned);
    }
  }

  onEnded(x: number, y: number, pid = 0): void {
    const owned = this.ptrPads.get(pid);
    this.ptrPads.delete(pid);
    if (owned) {
      for (const i of owned) {
        const n = this.p[i];
        const { x: px, szx: sx, y: py, szy: sy } = n;
        if (!this.isPadHeldByOtherPointer(i, pid)) {
          n.on = false;
          n.rx = px;
          n.ry = py;
        }
        if (n.kind === PAD_ANALOG) {
          n.clicked = false;
        } else if (n.kind === PAD_CLICK && n.active) {
          const tol = 28;
          if (x >= px - sx - tol && x <= px + sx + tol && y >= py - sy - tol && y <= py + sy + tol) {
            n.clicked = true;
          }
        }
      }
    }
    if (this.ptrPads.size === 0) {
      for (const n of this.p) {
        n.on = false;
        n.rx = n.x;
        n.ry = n.y;
      }
    }
  }

  onMoved(x: number, y: number, pid = 0): void {
    const owned = this.ptrPads.get(pid);
    if (!owned) return;
    for (const i of owned) {
      const n = this.p[i];
      if (!n.active) continue;
      const { x: px, szx: sx, y: py, szy: sy } = n;
      if (n.kind === PAD_ANALOG) {
        const dist = Math.hypot(x - px, y - py);
        if (dist > 4 && dist < 340) {
          const fa = this.wrap360((Math.atan2(y - py, x - px) * 180) / Math.PI);
          if (n.on) {
            let d = fa - n.angleLast;
            while (d > 180) d -= 360;
            while (d < -180) d += 360;
            n.angle = clamp(n.angle + clamp(d, -55, 55), -540, 540);
          }
          n.angleLast = fa;
          n.on = true;
        }
      } else if (n.kind === PAD_BUTTON || n.kind === PAD_CLICK) {
        const tol = 26;
        const inside = x >= px - sx - tol && x <= px + sx + tol && y >= py - sy - tol && y <= py + sy + tol;
        if (inside || this.isPadHeldByOtherPointer(i, pid)) {
          n.on = true;
          n.cx = Math.trunc(x - px);
          n.cy = Math.trunc(y - py);
        } else {
          n.on = false;
        }
        if (n.kind === PAD_CLICK) {
          n.rx = n.on ? px + 3 : px;
          n.ry = n.on ? py + 3 : py;
        }
      } else if (n.kind === PAD_GEAR) {
        const tol = 45;
        const inside = x >= px - sx - tol && x <= px + sx + tol && y >= py - sy - tol && y <= py + sy + tol;
        n.on = inside;
        if (inside) {
          n.cx = Math.trunc(x - px);
          n.cy = Math.trunc(clamp(y - py, -75, 75));
        }
      }
    }
  }
}
