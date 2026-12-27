/**
 * Generates crisp, banding-free, isotropic grainy dark charcoal asphalt PBR maps
 * (albedo, normal, roughness) from the source road atlas image.
 *
 * Fixes:
 *  - Eliminates horizontal streaks / JPEG compression banding baked into source normal & roughness maps.
 *  - Deepens asphalt into realistic grainy black/charcoal that stays dark under headlights & streetlights.
 *  - Sharpens white lane markings and outer black/yellow curb & barrier stripes cleanly.
 *  - Keeps painted markings flat and matte (0.78-0.84) and asphalt deeply matte (0.85-0.96) to kill white washout.
 */

export interface CrispRoadSurfaceCanvases {
  albedo: HTMLCanvasElement;
  normal: HTMLCanvasElement;
  roughness: HTMLCanvasElement;
}

function hash2i(x: number, y: number, w: number, h: number, seed: number): number {
  const wx = ((x % w) + w) % w;
  const wy = ((y % h) + h) % h;
  let n = Math.imul(wx, 374761393) ^ Math.imul(wy, 668265263) ^ Math.imul(seed, 1442695041);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function buildCrispRoadSurfaceMaps(
  albedoImg: HTMLImageElement,
  normalImg: HTMLImageElement,
  roughImg: HTMLImageElement,
  w = 1024,
  h = 512
): CrispRoadSurfaceCanvases {
  const albCanvas = document.createElement('canvas');
  albCanvas.width = w;
  albCanvas.height = h;
  const albCtx = albCanvas.getContext('2d')!;
  albCtx.drawImage(albedoImg, 0, 0, w, h);
  const albData = albCtx.getImageData(0, 0, w, h);
  const alb = albData.data;

  const nrmCanvas = document.createElement('canvas');
  nrmCanvas.width = w;
  nrmCanvas.height = h;
  const nrmCtx = nrmCanvas.getContext('2d')!;
  nrmCtx.drawImage(normalImg, 0, 0, w, h);
  const nrmData = nrmCtx.getImageData(0, 0, w, h);
  const nrm = nrmData.data;

  const rghCanvas = document.createElement('canvas');
  rghCanvas.width = w;
  rghCanvas.height = h;
  const rghCtx = rghCanvas.getContext('2d')!;
  rghCtx.drawImage(roughImg, 0, 0, w, h);
  const rghData = rghCtx.getImageData(0, 0, w, h);
  const rgh = rghData.data;

  const total = w * h;
  // Pass 1: classify yellow paint pixels so adjacent black curb/hazard stripes can be sharpened cleanly
  const isYellowArr = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    const r = alb[o];
    const g = alb[o + 1];
    const b = alb[o + 2];
    if (r > 120 && g > 92 && b < 108 && r - b > 48 && g - b > 26 && r >= g * 0.88) {
      isYellowArr[i] = 1;
    }
  }

  // Compute isotropic tileable asphalt heightfield (zero horizontal/vertical bias)
  const grainHeight = new Float32Array(total);
  const grainMicro = new Float32Array(total);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const fine = hash2i(x, y, w, h, 17);
      // 2x2 smooth coarse cluster for realistic stone aggregate texture
      const cx = x >> 1;
      const cy = y >> 1;
      const c00 = hash2i(cx, cy, w >> 1, h >> 1, 53);
      const c10 = hash2i(cx + 1, cy, w >> 1, h >> 1, 53);
      const c01 = hash2i(cx, cy + 1, w >> 1, h >> 1, 53);
      const c11 = hash2i(cx + 1, cy + 1, w >> 1, h >> 1, 53);
      const fx = x & 1 ? 0.5 : 0.0;
      const fy = y & 1 ? 0.5 : 0.0;
      const med = (c00 * (1 - fx) + c10 * fx) * (1 - fy) + (c01 * (1 - fx) + c11 * fx) * fy;

      // Crisp 4x4 subtle mineral patch variation (isotropic, no banding)
      const qx = x >> 2;
      const qy = y >> 2;
      const q00 = hash2i(qx, qy, w >> 2, h >> 2, 101);
      const q10 = hash2i(qx + 1, qy, w >> 2, h >> 2, 101);
      const q01 = hash2i(qx, qy + 1, w >> 2, h >> 2, 101);
      const q11 = hash2i(qx + 1, qy + 1, w >> 2, h >> 2, 101);
      const qfx = (x & 3) * 0.25;
      const qfy = (y & 3) * 0.25;
      const coarse = (q00 * (1 - qfx) + q10 * qfx) * (1 - qfy) + (q01 * (1 - qfx) + q11 * qfx) * qfy;

      grainMicro[i] = fine;
      grainHeight[i] = fine * 0.54 + med * 0.30 + coarse * 0.16;
    }
  }

  // Pass 2: sharpen markings, darken & grain asphalt, track mask for isotropic normal & matte roughness
  const asphaltMask = new Float32Array(total);
  const paintMask = new Float32Array(total);

  // Atlas top-left (corner turn road) and main bottom road bed Y thresholds
  const topBottomEdge = Math.round(h * 0.315);
  const topLeftEdge = Math.round(w * 0.425);
  const mainRoadTop = Math.round(h * 0.435);
  const curbBandTop = Math.round(h * 0.402);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const o = i * 4;
      const r = alb[o];
      const g = alb[o + 1];
      const b = alb[o + 2];

      const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
      const sat = maxC - minC;
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;

      const inMainRoad = y >= mainRoadTop;
      const inCornerRoad = y < topBottomEdge && x < topLeftEdge;
      const inCurbStrip = y >= curbBandTop && y < mainRoadTop;
      const inBarrierZone = y < topBottomEdge && x >= topLeftEdge;

      // Yellow traffic paint (lane line, outer yellow/black curb stripes, diagonal hazard stripes, chevrons)
      const yellowStrength =
        r > 105 && g > 80 && r >= g * 0.86
          ? smoothstep(26, 62, r - b) * smoothstep(14, 44, g - b) * smoothstep(75, 132, luma)
          : 0;

      // White lane markings (only inside asphalt road regions so concrete walls/curbs stay natural)
      const whiteStrength =
        (inMainRoad || inCornerRoad) && sat < 34
          ? smoothstep(106, 152, luma)
          : 0;

      // Black stripe blocks in the curb strip & diagonal hazard barrier zone
      let blackStripeStrength = 0;
      if ((inCurbStrip || inBarrierZone) && sat < 28 && luma < 102) {
        // Confirm proximity to yellow paint horizontally so concrete stays untouched
        let nearYellow = false;
        const scanMax = inCurbStrip ? 42 : 24;
        for (let dx = -scanMax; dx <= scanMax; dx += 6) {
          const sx = Math.max(0, Math.min(w - 1, x + dx));
          if (isYellowArr[y * w + sx]) {
            nearYellow = true;
            break;
          }
        }
        if (nearYellow) {
          blackStripeStrength = 1.0 - smoothstep(68, 102, luma);
        }
      }

      // Asphalt bed (dark low-sat pixels inside main road bed or intersection corner road)
      const isAsphaltRegion = inMainRoad || inCornerRoad;
      const asphaltStrength =
        isAsphaltRegion
          ? (1.0 - Math.max(whiteStrength, yellowStrength)) * (1.0 - smoothstep(24, 46, sat))
          : 0;

      asphaltMask[i] = asphaltStrength;
      paintMask[i] = Math.max(whiteStrength, yellowStrength, blackStripeStrength);

      const gH = grainHeight[i];
      const gF = grainMicro[i];

      let outR = r;
      let outG = g;
      let outB = b;

      if (asphaltStrength > 0.001) {
        // Rich dark charcoal asphalt (no washed-out mid-grey) + crisp mineral aggregate speckle
        const baseShade = 19 + (luma / 95) * 14;
        const speckle = (gH - 0.5) * 20 + (gF > 0.90 ? 15 : gF < 0.08 ? -9 : 0);
        const target = Math.max(10, Math.min(54, baseShade + speckle));
        // Subtle cool-neutral bitumen tint (realistic asphalt)
        outR = outR * (1 - asphaltStrength) + target * 0.98 * asphaltStrength;
        outG = outG * (1 - asphaltStrength) + target * 0.99 * asphaltStrength;
        outB = outB * (1 - asphaltStrength) + target * 1.02 * asphaltStrength;
      }

      if (whiteStrength > 0.001) {
        // Razor-sharp crisp clean off-white lane markings with faint micro-wear so they stay grounded
        const wLift = 236 + (gF - 0.5) * 8;
        const wm = smoothstep(0.18, 0.72, whiteStrength);
        outR = outR * (1 - wm) + wLift * wm;
        outG = outG * (1 - wm) + (wLift + 1) * wm;
        outB = outB * (1 - wm) + (wLift + 3) * wm;
      }

      if (yellowStrength > 0.001) {
        // Crisp vivid safety yellow on outer curb stripes, barrier diagonals, edge line & chevrons
        const ym = smoothstep(0.20, 0.70, yellowStrength);
        const yTex = (gF - 0.5) * 8;
        outR = outR * (1 - ym) + Math.min(255, 246 + yTex) * ym;
        outG = outG * (1 - ym) + Math.min(255, 194 + yTex) * ym;
        outB = outB * (1 - ym) + Math.max(0, 18 + yTex * 0.4) * ym;
      }

      if (blackStripeStrength > 0.001) {
        // Crisp deep matte black stripe blocks opposite yellow stripes
        const bm = smoothstep(0.18, 0.65, blackStripeStrength);
        const bVal = 16 + (gH - 0.5) * 8;
        outR = outR * (1 - bm) + bVal * bm;
        outG = outG * (1 - bm) + bVal * bm;
        outB = outB * (1 - bm) + (bVal + 2) * bm;
      }

      alb[o] = Math.max(0, Math.min(255, Math.round(outR)));
      alb[o + 1] = Math.max(0, Math.min(255, Math.round(outG)));
      alb[o + 2] = Math.max(0, Math.min(255, Math.round(outB)));
    }
  }

  // Pass 3: build 100% isotropic, streak-free normal & matte roughness maps
  for (let y = 0; y < h; y++) {
    const ym1 = y > 0 ? y - 1 : 0;
    const yp1 = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0; x < w; x++) {
      const xm1 = x > 0 ? x - 1 : 0;
      const xp1 = x < w - 1 ? x + 1 : w - 1;
      const i = y * w + x;
      const o = i * 4;

      const aM = asphaltMask[i];
      const pM = paintMask[i];
      const gH = grainHeight[i];
      const gF = grainMicro[i];

      // Isotropic central-difference gradient from our tileable stone grain heightfield
      const dX = (grainHeight[y * w + xp1] - grainHeight[y * w + xm1]) * 1.9;
      const dY = (grainHeight[yp1 * w + x] - grainHeight[ym1 * w + x]) * 1.9;
      const invLen = 1.0 / Math.hypot(dX, dY, 1.0);
      const isoNx = Math.round(((-dX * invLen) * 0.5 + 0.5) * 255);
      const isoNy = Math.round(((-dY * invLen) * 0.5 + 0.5) * 255);
      const isoNz = Math.round(((1.0 * invLen) * 0.5 + 0.5) * 255);

      if (aM > 0.001) {
        // Pure isotropic micro-grain normal on asphalt (completely wipes out source horizontal banding!)
        nrm[o] = Math.round(nrm[o] * (1 - aM) + isoNx * aM);
        nrm[o + 1] = Math.round(nrm[o + 1] * (1 - aM) + isoNy * aM);
        nrm[o + 2] = Math.round(nrm[o + 2] * (1 - aM) + isoNz * aM);

        // High matte asphalt roughness (0.86 - 0.97) with fine mineral variation so light stays rich, never chalky
        const asphaltRoughByte = Math.round(218 + gH * 22 + (gF < 0.14 ? 8 : 0));
        const rVal = Math.max(216, Math.min(249, asphaltRoughByte));
        const blendedR = Math.round(rgh[o] * (1 - aM) + rVal * aM);
        rgh[o] = blendedR;
        rgh[o + 1] = blendedR;
        rgh[o + 2] = blendedR;
      }

      if (pM > 0.001) {
        // Smooth flat paint normal (removes plastic raised-bar bevel around white/yellow markings)
        const pm = smoothstep(0.15, 0.7, pM);
        nrm[o] = Math.round(nrm[o] * (1 - pm) + 128 * pm);
        nrm[o + 1] = Math.round(nrm[o + 1] * (1 - pm) + 128 * pm);
        nrm[o + 2] = Math.round(nrm[o + 2] * (1 - pm) + 255 * pm);

        // Slightly satin-matte traffic paint (0.78 - 0.85) so markings stay crisp & readable without glare
        const paintRoughByte = Math.round(202 + gF * 14);
        const blendedP = Math.round(rgh[o] * (1 - pm) + paintRoughByte * pm);
        rgh[o] = blendedP;
        rgh[o + 1] = blendedP;
        rgh[o + 2] = blendedP;
      }
    }
  }

  albCtx.putImageData(albData, 0, 0);
  nrmCtx.putImageData(nrmData, 0, 0);
  rghCtx.putImageData(rghData, 0, 0);

  return {
    albedo: albCanvas,
    normal: nrmCanvas,
    roughness: rghCanvas,
  };
}
