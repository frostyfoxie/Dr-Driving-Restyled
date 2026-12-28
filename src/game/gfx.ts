import { Spr } from './sprites';

export class Gfx {
  k = 1;
  ox = 0;
  oy = 0;
  sh = 450;
  vw = 800;
  shift = 0;
  scale = 1;
  anchor = false;
  band: [number, number] = [0, 0];
  pin: number | null = null;
  lthr = 250;
  screenW = 1280;
  screenH = 720;

  tint = '#ffffff';
  alpha = 1;

  private ctx: CanvasRenderingContext2D;
  private tintCanvas: HTMLCanvasElement;
  private tintCtx: CanvasRenderingContext2D;

  constructor(ctx: CanvasRenderingContext2D) {
    this.ctx = ctx;
    this.tintCanvas = document.createElement('canvas');
    this.tintCanvas.width = 512;
    this.tintCanvas.height = 128;
    this.tintCtx = this.tintCanvas.getContext('2d')!;
  }

  setCtx(ctx: CanvasRenderingContext2D): void {
    this.ctx = ctx;
  }

  static scaleFor(size: number): number {
    if (size === 1) return 1.25;
    if (size === 2) return 1.5;
    return 1.0;
  }

  layout(sw: number, sh: number): void {
    this.screenW = sw;
    this.screenH = sh;
    const vh = sw / sh >= 4 / 3 ? sh : sw * 0.75;
    this.vw = 800 * this.scale;
    this.shift = (this.vw - 800) / 2;
    this.k = sw / this.vw;
    this.ox = 0;
    this.oy = (sh - vh) / 2;
    this.sh = vh / this.k;
  }

  off(cx: number, cy: number): number {
    if (this.pin !== null) return this.pin;
    if (!this.anchor || (cy > this.band[0] && cy < this.band[1])) {
      return this.shift;
    }
    if (cx < this.lthr) return 0;
    if (cx > 556) return 2 * this.shift;
    return this.shift;
  }

  sx(left: number, w: number, top: number, h: number): number {
    return this.ox + (left + this.off(left + w / 2, top + h / 2)) * this.k;
  }

  cw(): number {
    return 400;
  }

  ch(): number {
    return this.sh / 2;
  }

  toVirtual(px: number, py: number): [number, number] {
    const u = (px - this.ox) / this.k;
    const y = (py - this.oy) / this.k;
    let x: number;
    if (!this.anchor || (y > this.band[0] && y < this.band[1])) {
      x = u - this.shift;
    } else if (u < this.lthr + this.shift * 0.5) {
      x = u;
    } else if (u > 550 + this.shift * 1.5) {
      x = u - 2 * this.shift;
    } else {
      x = u - this.shift;
    }
    return [x, y];
  }

  setTint(color: string, alpha = 1): void {
    this.tint = color;
    this.alpha = alpha;
  }

  clearTint(): void {
    this.tint = '#ffffff';
    this.alpha = 1;
  }

  fillScreen(color: string, alpha = 1): void {
    this.ctx.save();
    this.ctx.globalAlpha = alpha;
    this.ctx.fillStyle = color;
    this.ctx.fillRect(0, 0, this.screenW, this.screenH);
    this.ctx.restore();
  }

  drawCoverImage(img: HTMLImageElement, alpha = 1): boolean {
    if (!img || !img.complete || !img.naturalWidth) return false;
    const sw = this.screenW;
    const sh = this.screenH;
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    const scale = Math.max(sw / iw, sh / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    const dx = (sw - dw) / 2;
    const dy = (sh - dh) / 2;
    this.ctx.save();
    this.ctx.globalAlpha = alpha;
    this.ctx.drawImage(img, dx, dy, dw, dh);
    this.ctx.restore();
    return true;
  }

  fillRoundRectVirtual(
    cx: number,
    cy: number,
    halfW: number,
    halfH: number,
    radius: number,
    color: string,
    alpha = 1,
    strokeColor?: string,
    strokeWidth = 1
  ): void {
    const left = cx - halfW;
    const top = cy - halfH;
    const w = halfW * 2;
    const h = halfH * 2;
    const x = this.sx(left, w, top, h);
    const y = this.oy + top * this.k;
    const kw = w * this.k;
    const kh = h * this.k;
    const r = Math.min(radius * this.k, kw / 2, kh / 2);
    this.ctx.save();
    this.ctx.globalAlpha = alpha;
    this.ctx.fillStyle = color;
    this.ctx.beginPath();
    if (typeof this.ctx.roundRect === 'function') {
      this.ctx.roundRect(x, y, kw, kh, r);
    } else {
      this.ctx.rect(x, y, kw, kh);
    }
    this.ctx.fill();
    if (strokeColor && strokeWidth > 0) {
      this.ctx.strokeStyle = strokeColor;
      this.ctx.lineWidth = strokeWidth * this.k;
      this.ctx.stroke();
    }
    this.ctx.restore();
  }

  /** Renders a sleek circular automotive dashboard high-beam flash button matching existing dash styling. */
  drawHighBeamButton(cx: number, cy: number, radius: number, active: boolean, pressed: boolean): void {
    const px = this.sx(cx - radius, radius * 2, cy - radius, radius * 2) + radius * this.k;
    const py = this.oy + (cy + (pressed ? 1.5 : 0)) * this.k;
    const r = radius * this.k;
    const ctx = this.ctx;

    ctx.save();
    // Subtle outer halo glow when flashing high beams
    if (active) {
      const glow = ctx.createRadialGradient(px, py, r * 0.55, px, py, r * 1.65);
      glow.addColorStop(0, 'rgba(72, 168, 255, 0.52)');
      glow.addColorStop(1, 'rgba(72, 168, 255, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(px, py, r * 1.65, 0, Math.PI * 2);
      ctx.fill();
    }

    // Outer recessed brushed-metal bezel
    const bezel = ctx.createLinearGradient(px, py - r, px, py + r);
    bezel.addColorStop(0, '#5a6069');
    bezel.addColorStop(0.5, '#252930');
    bezel.addColorStop(1, '#444952');
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fillStyle = bezel;
    ctx.fill();

    // Inner glass/matte tactile button cap
    const innerR = r * 0.80;
    const cap = ctx.createRadialGradient(px, py - innerR * 0.28, innerR * 0.1, px, py, innerR);
    if (active) {
      cap.addColorStop(0, '#3a88ff');
      cap.addColorStop(1, '#0e3c8f');
    } else if (pressed) {
      cap.addColorStop(0, '#2a3038');
      cap.addColorStop(1, '#121519');
    } else {
      cap.addColorStop(0, '#323740');
      cap.addColorStop(1, '#16191e');
    }
    ctx.beginPath();
    ctx.arc(px, py, innerR, 0, Math.PI * 2);
    ctx.fillStyle = cap;
    ctx.fill();

    // Crisp rim highlight
    ctx.strokeStyle = active ? 'rgba(170, 222, 255, 0.9)' : 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = Math.max(1, 1.1 * this.k);
    ctx.stroke();

    // Standard ISO high-beam headlamp symbol (blue-white when lit, clean silver when off)
    const iconColor = active ? '#e6f5ff' : '#a8b8d0';
    ctx.strokeStyle = iconColor;
    ctx.fillStyle = iconColor;
    ctx.lineWidth = Math.max(1.2, 1.65 * this.k);
    ctx.lineCap = 'round';

    const s = innerR * 0.44;
    const ox = px + s * 0.18;
    // Headlamp D-bowl facing left
    ctx.beginPath();
    ctx.moveTo(ox, py - s * 0.72);
    ctx.lineTo(ox + s * 0.08, py - s * 0.72);
    ctx.bezierCurveTo(ox + s * 1.15, py - s * 0.72, ox + s * 1.15, py + s * 0.72, ox + s * 0.08, py + s * 0.72);
    ctx.lineTo(ox, py + s * 0.72);
    ctx.quadraticCurveTo(ox - s * 0.24, py, ox, py - s * 0.72);
    ctx.closePath();
    ctx.stroke();

    // 4 crisp horizontal high-beam rays extending left
    const rays = [-0.56, -0.19, 0.19, 0.56];
    for (const ry of rays) {
      ctx.beginPath();
      ctx.moveTo(ox - s * 0.34, py + ry * s);
      ctx.lineTo(ox - s * 1.16, py + ry * s);
      ctx.stroke();
    }

    ctx.restore();
  }

  fillRectVirtual(cx: number, cy: number, halfW: number, halfH: number, color: string, alpha = 1): void {
    const left = cx - halfW;
    const top = cy - halfH;
    const w = halfW * 2;
    const h = halfH * 2;
    this.ctx.save();
    this.ctx.globalAlpha = alpha;
    this.ctx.fillStyle = color;
    this.ctx.fillRect(this.sx(left, w, top, h), this.oy + top * this.k, w * this.k, h * this.k);
    this.ctx.restore();
  }

  blit(
    img: HTMLImageElement,
    s: Spr,
    left: number,
    top: number,
    w: number,
    h: number,
    flipX = false,
    rotDeg = 0
  ): void {
    const k = this.k;
    const dx = this.sx(left, w, top, h);
    const dy = this.oy + top * k;
    const dw = w * k;
    const dh = h * k;
    const ctx = this.ctx;

    const tinted = this.tint !== '#ffffff' && this.tint !== '#FFFFFF';
    let src: CanvasImageSource = img;
    let srcX = s.x;
    let srcY = s.y;
    let srcW = s.w;
    let srcH = s.h;

    if (tinted) {
      const tw = Math.max(1, Math.ceil(s.w));
      const th = Math.max(1, Math.ceil(s.h));
      if (this.tintCanvas.width < tw) this.tintCanvas.width = tw;
      if (this.tintCanvas.height < th) this.tintCanvas.height = th;
      const tc = this.tintCtx;
      tc.clearRect(0, 0, tw, th);
      tc.globalCompositeOperation = 'source-over';
      tc.drawImage(img, s.x, s.y, s.w, s.h, 0, 0, s.w, s.h);
      tc.globalCompositeOperation = 'multiply';
      tc.fillStyle = this.tint;
      tc.fillRect(0, 0, s.w, s.h);
      tc.globalCompositeOperation = 'destination-in';
      tc.drawImage(img, s.x, s.y, s.w, s.h, 0, 0, s.w, s.h);
      tc.globalCompositeOperation = 'source-over';
      src = this.tintCanvas;
      srcX = 0;
      srcY = 0;
    }

    ctx.save();
    ctx.globalAlpha = this.alpha;
    if (flipX || rotDeg !== 0) {
      ctx.translate(dx + dw / 2, dy + dh / 2);
      if (rotDeg !== 0) ctx.rotate((rotDeg * Math.PI) / 180);
      if (flipX) ctx.scale(-1, 1);
      ctx.drawImage(src, srcX, srcY, srcW, srcH, -dw / 2, -dh / 2, dw, dh);
    } else {
      ctx.drawImage(src, srcX, srcY, srcW, srcH, dx, dy, dw, dh);
    }
    ctx.restore();
  }

  d(img: HTMLImageElement, s: Spr, x: number, y: number, sx: number, sy: number, align: number): void {
    const hw = s.w * 0.5 * Math.abs(sx);
    const hh = s.h * 0.5 * Math.abs(sy);
    let left = x - hw;
    let top = y - hh;
    if ((align & 3) === 1) left += hw;
    else if ((align & 3) === 2) left -= hw;
    if ((align & 12) === 4) top += hh;
    else if ((align & 12) === 8) top -= hh;
    this.blit(img, s, left, top, hw * 2, hh * 2, sx < 0, 0);
  }

  h(img: HTMLImageElement, s: Spr, x: number, y: number): void {
    this.d(img, s, x, y, 1, 1, 0);
  }

  e(img: HTMLImageElement, s: Spr, x: number, y: number, sx: number, sy: number): void {
    this.d(img, s, x, y, sx, sy, 0);
  }

  f(img: HTMLImageElement, s: Spr, x: number, y: number, rotDeg: number): void {
    this.blit(img, s, x - s.w / 2, y - s.h / 2, s.w, s.h, false, rotDeg);
  }

  b(img: HTMLImageElement, s: Spr, x: number, y: number, sx: number, sy: number, rotDeg: number): void {
    const w = s.w * sx;
    const h = s.h * sy;
    this.blit(img, s, x - w / 2, y - h / 2, w, h, false, rotDeg);
  }

  drawText(s: string, x: number, y: number, align: number, size: number, maxW = 380): void {
    if (!s) return;
    const ctx = this.ctx;
    const px = Math.max(1, Math.round(size * this.k));
    ctx.save();
    ctx.font = `${px}px 'RobotoLocal', 'Roboto', system-ui, sans-serif`;
    const wV = ctx.measureText(s).width / this.k;
    const half = wV / 2;
    const shrink = half > maxW ? maxW / half : 1;
    const finalPx = Math.max(1, px * shrink);
    ctx.font = `${finalPx}px 'RobotoLocal', 'Roboto', system-ui, sans-serif`;
    ctx.fillStyle = this.tint;
    ctx.globalAlpha = this.alpha;
    ctx.textBaseline = 'middle';
    const w = wV * shrink;
    const left = (align & 3) === 1 ? x : (align & 3) === 2 ? x - w : x - w / 2;
    ctx.fillText(s, this.ox + (left + this.off(x, y)) * this.k, this.oy + y * this.k);
    ctx.restore();
  }

  drawLetterbox(): void {
    if (this.oy > 0.5) {
      this.ctx.fillStyle = '#000';
      this.ctx.fillRect(0, 0, this.screenW, this.oy);
      this.ctx.fillRect(0, this.screenH - this.oy, this.screenW, this.oy);
    }
  }
}

const ROW_A = [
  12, 25, 43, 64, 86, 116, 140, 152, 166, 182, 195, 217, 230, 246, 256, 271, 294, 316, 337, 359,
  381, 403, 425, 447, 469, 492, 506, 518, 540, 562, 583, 601, 627, 651, 673, 696, 720, 742, 761,
  786, 809, 823, 843, 866, 887, 915, 939, 963, 984,
];
const ROW_B = [
  10, 35, 57, 79, 101, 124, 145, 172, 193, 214, 235, 247, 262, 277, 303, 329, 352, 372, 391, 410,
  430, 449, 464, 484, 503.5, 516, 531, 549, 562, 591, 610, 630, 650, 671, 684, 702, 717, 736, 754,
  778, 795, 813, 830, 846, 857, 872, 893,
];

export class BFont {
  private glyph: [Spr, number][] = [];

  private constructor(yA: number, yB: number, dx: number) {
    for (let i = 0; i < 94; i++) {
      if (i < 48) {
        const w = ROW_A[i + 1] - ROW_A[i] - 5;
        this.glyph.push([{ x: ROW_A[i] + dx, y: yA, w, h: 30 }, w]);
      } else {
        const j = i - 48;
        const w = ROW_B[j + 1] - ROW_B[j] - 5;
        this.glyph.push([{ x: ROW_B[j] + dx, y: yB, w, h: 30 }, w]);
      }
    }
  }

  static ui(): BFont {
    return new BFont(514, 546, 0);
  }

  static menu(): BFont {
    return new BFont(147, 179, -1);
  }

  private idx(ch: string): number {
    const i = ch.charCodeAt(0) - 33;
    return i >= 0 && i < 94 ? i : -1;
  }

  private pin(g: Gfx, s: string, x: number, y: number, sc: number): void {
    let w = 0;
    for (const c of s) {
      const i = this.idx(c);
      w += (i >= 0 ? this.glyph[i][1] : 12) * sc;
    }
    g.pin = null;
    g.pin = g.off(x + w / 2, y);
  }

  a(g: Gfx, img: HTMLImageElement, s: string, x: number, y: number): void {
    this.pin(g, s, x, y, 1);
    let cx = x;
    for (const ch of s) {
      const ix = this.idx(ch);
      if (ix >= 0) {
        g.d(img, this.glyph[ix][0], cx, y, 1, 1, 1);
        cx += this.glyph[ix][1];
      } else cx += 12;
    }
    g.pin = null;
  }

  b(g: Gfx, img: HTMLImageElement, s: string, x: number, y: number, sc: number): void {
    this.pin(g, s, x, y, sc);
    let cx = x;
    for (const ch of s) {
      const ix = this.idx(ch);
      if (ix >= 0) {
        g.d(img, this.glyph[ix][0], cx, y, sc, sc, 1);
        cx += this.glyph[ix][1] * sc;
      } else cx += 12 * sc;
    }
    g.pin = null;
  }

  c(g: Gfx, img: HTMLImageElement, s: string, x: number, y: number): void {
    if (!s) return;
    let x0 = x + 2;
    for (const ch of s) {
      const ix = this.idx(ch);
      x0 -= ix >= 0 ? this.glyph[ix][1] / 2 : 6;
    }
    this.a(g, img, s, x0, y);
  }

  d(g: Gfx, img: HTMLImageElement, s: string, x: number, y: number, sc: number): void {
    if (!s) return;
    let x0 = x + sc * 2;
    for (const ch of s) {
      const ix = this.idx(ch);
      x0 -= ix >= 0 ? (this.glyph[ix][1] * sc) / 2 : 6 * sc;
    }
    this.b(g, img, s, x0, y, sc);
  }

  e(g: Gfx, img: HTMLImageElement, s: string, x: number, y: number): void {
    if (!s) return;
    let x0 = x;
    for (const ch of s) {
      const ix = this.idx(ch);
      x0 -= ix >= 0 ? this.glyph[ix][1] : 12;
    }
    this.a(g, img, s, x0, y);
  }

  f(g: Gfx, img: HTMLImageElement, s: string, x: number, y: number, sc: number): void {
    if (!s) return;
    let x0 = x;
    for (const ch of s) {
      const ix = this.idx(ch);
      x0 -= ix >= 0 ? this.glyph[ix][1] * sc : 12 * sc;
    }
    this.b(g, img, s, x0, y, sc);
  }
}
