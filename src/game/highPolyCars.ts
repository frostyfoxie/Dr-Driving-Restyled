import * as THREE from 'three';
import { attachCarReflectShader, CarReflectUniforms, createCarReflectUniforms } from './carReflectShader';
import { loadOptionalText } from './assetLoader';
import { createCarGroundLightRig, getSharedCarLightAssets } from './carLights';
import type { CarRigVisualState } from './carRigPhysics';
import { buildBrabus6x6WheelSet } from './proceduralWheels';

export const HIGH_POLY_CAR_COUNT = 7; // indices 2..8 in CAR_TABLE

export interface CarLightState {
  braking: boolean;
  turnLeft: boolean;
  turnRight: boolean;
  blinkOn: boolean;
  headlightsOn?: boolean;
  taillightsOn?: boolean;
}

export interface HighPolyCarRig {
  root: THREE.Group;
  setState: (
    x: number,
    z: number,
    yawRad: number,
    spinRad: number,
    braking: boolean,
    mirrored: boolean,
    castShadow: boolean,
    receiveShadow: boolean,
    lights?: CarLightState,
    hoodOnly?: boolean,
    rig?: CarRigVisualState
  ) => void;
}

export interface HighPolyCarAssets {
  paintReflectUniforms: CarReflectUniforms;
  glassReflectUniforms: CarReflectUniforms;
  setLiveReflections: (enabled: boolean) => void;
  setCustomColor: (hex: string | null) => void;
  setNightMode: (isNight: boolean) => void;
  createRig: () => HighPolyCarRig;
  applyAnisotropy: (maxAnisotropy: number) => void;
  dispose: () => void;
}

type BucketId =
  | 'paint'
  | 'secondary'
  | 'carbon'
  | 'glossBlack'
  | 'glass'
  | 'clearGlass'
  | 'chrome'
  | 'darkTrim'
  | 'leather'
  | 'headlight'
  | 'signalLightL'
  | 'signalLightR'
  | 'taillightL'
  | 'taillightR'
  | 'brakeLamp'
  | 'brake'
  | 'tire'
  | 'rim'
  | 'wheelChrome'
  | 'wheelBrake'
  | 'caliper'
  | 'skip';

interface RawBuf {
  pos: number[];
  norm: number[];
  uv: number[];
}

function makeBuf(): RawBuf {
  return { pos: [], norm: [], uv: [] };
}

function toGeometry(buf: RawBuf): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(buf.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(buf.norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uv, 2));
  geo.computeBoundingSphere();
  return geo;
}

export interface HoodClipOptions {
  minZ: number;
  maxY: number;
  minY: number;
  maxAbsX?: number;
  minNormalY?: number;
}

/**
 * Extracts a lightweight, upward-facing exterior front hood slice from a car's
 * body/paint BufferGeometry so cockpit mode displays the real painted hood
 * (preserving exact metallic shaders & stripes) with zero glass/roof/mirror blocking.
 */
export function extractHoodGeometry(
  sourceGeo: THREE.BufferGeometry | null | undefined,
  opts: HoodClipOptions
): THREE.BufferGeometry | null {
  if (!sourceGeo) return null;
  const posAttr = sourceGeo.getAttribute('position');
  if (!posAttr || posAttr.count < 3) return null;
  const normAttr = sourceGeo.getAttribute('normal');
  const uvAttr = sourceGeo.getAttribute('uv');
  const index = sourceGeo.getIndex();

  const maxAbsX = opts.maxAbsX ?? 0.96;
  const minNormalY = opts.minNormalY ?? 0.22;
  const outPos: number[] = [];
  const outNorm: number[] = [];
  const outUv: number[] = [];

  const triCount = index ? Math.floor(index.count / 3) : Math.floor(posAttr.count / 3);
  for (let t = 0; t < triCount; t++) {
    const i0 = index ? index.getX(t * 3) : t * 3;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

    const x0 = posAttr.getX(i0), y0 = posAttr.getY(i0), z0 = posAttr.getZ(i0);
    const x1 = posAttr.getX(i1), y1 = posAttr.getY(i1), z1 = posAttr.getZ(i1);
    const x2 = posAttr.getX(i2), y2 = posAttr.getY(i2), z2 = posAttr.getZ(i2);

    if (
      z0 < opts.minZ || z1 < opts.minZ || z2 < opts.minZ ||
      y0 < opts.minY || y1 < opts.minY || y2 < opts.minY ||
      y0 > opts.maxY || y1 > opts.maxY || y2 > opts.maxY ||
      Math.abs(x0) > maxAbsX || Math.abs(x1) > maxAbsX || Math.abs(x2) > maxAbsX
    ) {
      continue;
    }

    // Check upward-facing exterior hood normal
    const ax = x1 - x0, ay = y1 - y0, az = z1 - z0;
    const bx = x2 - x0, by = y2 - y0, bz = z2 - z0;
    const fnx = ay * bz - az * by;
    const fny = az * bx - ax * bz;
    const fnz = ax * by - ay * bx;
    const flen = Math.hypot(fnx, fny, fnz);
    if (flen < 1e-8) continue;
    const nyFace = fny / flen;
    if (nyFace < minNormalY) continue;
    if (normAttr) {
      const avgNy = (normAttr.getY(i0) + normAttr.getY(i1) + normAttr.getY(i2)) / 3;
      if (avgNy < minNormalY * 0.65) continue;
    }

    for (const vi of [i0, i1, i2]) {
      outPos.push(posAttr.getX(vi), posAttr.getY(vi), posAttr.getZ(vi));
      if (normAttr) {
        outNorm.push(normAttr.getX(vi), normAttr.getY(vi), normAttr.getZ(vi));
      } else {
        outNorm.push(fnx / flen, fny / flen, fnz / flen);
      }
      if (uvAttr) {
        outUv.push(uvAttr.getX(vi), uvAttr.getY(vi));
      } else {
        outUv.push(0, 0);
      }
    }
  }

  if (outPos.length < 9) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(outNorm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(outUv, 2));
  geo.computeBoundingSphere();
  return geo;
}

function bufCenter(buf: RawBuf | undefined): [number, number, number] | null {
  if (!buf || buf.pos.length < 9) return null;
  let sx = 0;
  let sy = 0;
  let sz = 0;
  const count = buf.pos.length / 3;
  for (let i = 0; i < buf.pos.length; i += 3) {
    sx += buf.pos[i];
    sy += buf.pos[i + 1];
    sz += buf.pos[i + 2];
  }
  return [sx / count, sy / count, sz / count];
}

function parseIndex(tok: string, count: number): number {
  const i = parseInt(tok, 10) || 1;
  return i < 0 ? count + i : i - 1;
}

function makeTexture(
  source: HTMLImageElement | HTMLCanvasElement,
  isColor: boolean,
  repeat = false
): THREE.Texture {
  const tex = new THREE.Texture(source);
  tex.flipY = true;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// Shared high-resolution procedural automotive PBR texture suite
// ---------------------------------------------------------------------------

interface SharedCarTextures {
  tireColorTex: THREE.Texture;
  tireBumpTex: THREE.Texture;
  paintFlakeBumpTex: THREE.Texture;
  paintRoughTex: THREE.Texture;
  paintBaseTex: THREE.Texture;
  carbonColorTex: THREE.Texture;
  carbonBumpTex: THREE.Texture;
  leatherBumpTex: THREE.Texture;
  darkTrimBumpTex: THREE.Texture;
  brushedMetalBumpTex: THREE.Texture;
  headlightTex: THREE.Texture;
  taillightTex: THREE.Texture;
  signalLightTex: THREE.Texture;
  cobraPaintTex: THREE.Texture;
  cobraReflectMaskTex: THREE.Texture;
  glowRedTex: THREE.Texture;
  glowAmberTex: THREE.Texture;
  applyAnisotropy: (aniso: number) => void;
  dispose: () => void;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function buildMetallicPaintTextures(): {
  baseTex: THREE.Texture;
  bumpTex: THREE.Texture;
  roughTex: THREE.Texture;
} {
  const S = 256;
  const rand = seededRand(42071);

  const baseC = document.createElement('canvas');
  baseC.width = S;
  baseC.height = S;
  const baseCtx = baseC.getContext('2d')!;
  const baseImg = baseCtx.createImageData(S, S);

  const bmpC = document.createElement('canvas');
  bmpC.width = S;
  bmpC.height = S;
  const bmpCtx = bmpC.getContext('2d')!;
  const bmpImg = bmpCtx.createImageData(S, S);

  const rghC = document.createElement('canvas');
  rghC.width = S;
  rghC.height = S;
  const rghCtx = rghC.getContext('2d')!;
  const rghImg = rghCtx.createImageData(S, S);

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = (y * S + x) * 4;
      const n = rand();
      // Subtle metallic flake luminance sparkle (near white so tint multiplies cleanly)
      const flake = n > 0.94 ? 255 : n > 0.8 ? 244 : 228 + Math.round(n * 18);
      baseImg.data[idx] = flake;
      baseImg.data[idx + 1] = flake;
      baseImg.data[idx + 2] = flake;
      baseImg.data[idx + 3] = 255;

      // Subtle orange-peel clearcoat wave + fine metallic flake micro-bump
      const wave =
        Math.sin((x / S) * Math.PI * 10) * Math.cos((y / S) * Math.PI * 10) * 10 +
        (rand() - 0.5) * 28;
      const bVal = Math.max(0, Math.min(255, Math.round(128 + wave)));
      bmpImg.data[idx] = bVal;
      bmpImg.data[idx + 1] = bVal;
      bmpImg.data[idx + 2] = bVal;
      bmpImg.data[idx + 3] = 255;

      // Very tight metallic roughness variation for realistic sheen across curved fenders
      const rVal = Math.max(160, Math.min(255, Math.round(216 + (rand() - 0.5) * 34)));
      rghImg.data[idx] = rVal;
      rghImg.data[idx + 1] = rVal;
      rghImg.data[idx + 2] = rVal;
      rghImg.data[idx + 3] = 255;
    }
  }
  baseCtx.putImageData(baseImg, 0, 0);
  bmpCtx.putImageData(bmpImg, 0, 0);
  rghCtx.putImageData(rghImg, 0, 0);

  const baseTex = makeTexture(baseC, true, true);
  const bumpTex = makeTexture(bmpC, false, true);
  const roughTex = makeTexture(rghC, false, true);
  baseTex.repeat.set(6, 6);
  bumpTex.repeat.set(6, 6);
  roughTex.repeat.set(6, 6);
  return { baseTex, bumpTex, roughTex };
}

function buildGrainBumpTexture(seed: number, contrast: number, repeat: number): THREE.Texture {
  const S = 256;
  const rand = seededRand(seed);
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(S, S);
  for (let i = 0; i < S * S; i++) {
    const p = i * 4;
    const v = Math.max(0, Math.min(255, Math.round(128 + (rand() - 0.5) * contrast)));
    img.data[p] = v;
    img.data[p + 1] = v;
    img.data[p + 2] = v;
    img.data[p + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = makeTexture(c, false, true);
  tex.repeat.set(repeat, repeat);
  return tex;
}

function buildBrushedMetalBumpTexture(): THREE.Texture {
  const S = 256;
  const rand = seededRand(9901);
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y++) {
    const lum = 108 + Math.round(rand() * 44);
    ctx.fillStyle = `rgb(${lum},${lum},${lum})`;
    ctx.fillRect(0, y, S, 1);
  }
  const tex = makeTexture(c, false, true);
  tex.repeat.set(3, 3);
  return tex;
}

function buildCarbonFiberTextures(): { colorTex: THREE.Texture; bumpTex: THREE.Texture } {
  const S = 128;
  const colC = document.createElement('canvas');
  colC.width = S;
  colC.height = S;
  const cCtx = colC.getContext('2d')!;
  const cImg = cCtx.createImageData(S, S);

  const bmpC = document.createElement('canvas');
  bmpC.width = S;
  bmpC.height = S;
  const bCtx = bmpC.getContext('2d')!;
  const bImg = bCtx.createImageData(S, S);

  // 2x2 diagonal twill carbon fiber weave
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = (y * S + x) * 4;
      const cellX = Math.floor(x / 4);
      const cellY = Math.floor(y / 4);
      const phase = (cellX + cellY) & 3;
      const warp = phase < 2;
      const u = (x % 4) / 3;
      const v = (y % 4) / 3;
      const crown = warp ? Math.sin(u * Math.PI) : Math.sin(v * Math.PI);
      const shade = warp ? 20 + crown * 28 : 13 + crown * 18;
      const bump = Math.round(92 + crown * 96 + (warp ? 16 : -12));

      cImg.data[idx] = shade;
      cImg.data[idx + 1] = shade + 1;
      cImg.data[idx + 2] = shade + 3;
      cImg.data[idx + 3] = 255;

      bImg.data[idx] = bump;
      bImg.data[idx + 1] = bump;
      bImg.data[idx + 2] = bump;
      bImg.data[idx + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  const colorTex = makeTexture(colC, true, true);
  const bumpTex = makeTexture(bmpC, false, true);
  colorTex.repeat.set(16, 16);
  bumpTex.repeat.set(16, 16);
  return { colorTex, bumpTex };
}

function buildGlowSpriteTexture(coreColor: string, midColor: string, edgeColor: string): THREE.Texture {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(S * 0.5, S * 0.5, 2, S * 0.5, S * 0.5, S * 0.5);
  grad.addColorStop(0.0, coreColor);
  grad.addColorStop(0.28, midColor);
  grad.addColorStop(0.65, edgeColor);
  grad.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildTireTextures(): { colorTex: THREE.Texture; bumpTex: THREE.Texture } {
  const W = 512;
  const H = 256;
  const colC = document.createElement('canvas');
  colC.width = W;
  colC.height = H;
  const cCtx = colC.getContext('2d')!;

  const bmpC = document.createElement('canvas');
  bmpC.width = W;
  bmpC.height = H;
  const bCtx = bmpC.getContext('2d')!;

  cCtx.fillStyle = '#1b1d20';
  cCtx.fillRect(0, 0, W, H);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, W, H);

  const treadEndPx = Math.floor(H * 0.34);

  cCtx.fillStyle = '#141619';
  cCtx.fillRect(0, 0, W, treadEndPx);
  bCtx.fillStyle = '#d8d8d8';
  bCtx.fillRect(0, 0, W, treadEndPx);

  for (const chY of [14, 34, 54, 72]) {
    cCtx.fillStyle = '#0a0b0d';
    cCtx.fillRect(0, chY, W, 5);
    bCtx.fillStyle = '#1c1c1c';
    bCtx.fillRect(0, chY, W, 5);
  }

  const blocks = 32;
  const step = W / blocks;
  cCtx.strokeStyle = '#0c0d10';
  bCtx.strokeStyle = '#242424';
  cCtx.lineWidth = 3;
  bCtx.lineWidth = 3;
  for (let i = -1; i <= blocks + 1; i++) {
    const x0 = i * step;
    cCtx.beginPath();
    cCtx.moveTo(x0, 0);
    cCtx.lineTo(x0 + step * 0.7, treadEndPx);
    cCtx.stroke();
    bCtx.beginPath();
    bCtx.moveTo(x0, 0);
    bCtx.lineTo(x0 + step * 0.7, treadEndPx);
    bCtx.stroke();
  }

  cCtx.strokeStyle = '#25282d';
  bCtx.strokeStyle = '#b0b0b0';
  cCtx.lineWidth = 2;
  bCtx.lineWidth = 2;
  for (const rY of [treadEndPx + 12, treadEndPx + 28, H * 0.62, H * 0.72]) {
    cCtx.beginPath();
    cCtx.moveTo(0, rY);
    cCtx.lineTo(W, rY);
    cCtx.stroke();
    bCtx.beginPath();
    bCtx.moveTo(0, rY);
    bCtx.lineTo(W, rY);
    bCtx.stroke();
  }
  for (let i = 0; i < blocks * 2; i++) {
    const x0 = i * (step * 0.5);
    cCtx.fillStyle = i % 2 === 0 ? '#202327' : '#16181b';
    cCtx.fillRect(x0, treadEndPx + 2, step * 0.35, 10);
    bCtx.fillStyle = i % 2 === 0 ? '#b6b6b6' : '#606060';
    bCtx.fillRect(x0, treadEndPx + 2, step * 0.35, 10);
  }

  return {
    colorTex: makeTexture(colC, true, true),
    bumpTex: makeTexture(bmpC, false, true),
  };
}

function buildLensTexture(kind: 'head' | 'tail' | 'signal'): THREE.Texture {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;

  if (kind === 'head') {
    const grad = ctx.createRadialGradient(S * 0.5, S * 0.5, 8, S * 0.5, S * 0.5, S * 0.5);
    grad.addColorStop(0.0, '#ffffff');
    grad.addColorStop(0.45, '#e8eef5');
    grad.addColorStop(0.82, '#b9c4d0');
    grad.addColorStop(1.0, '#7c8793');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, S, S);
    ctx.strokeStyle = 'rgba(255,255,255,0.48)';
    ctx.lineWidth = 2;
    for (let r = 18; r < S * 0.48; r += 16) {
      ctx.beginPath();
      ctx.arc(S * 0.5, S * 0.5, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(40,55,70,0.20)';
    ctx.lineWidth = 1;
    for (let x = 0; x < S; x += 12) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, S);
      ctx.stroke();
    }
  } else if (kind === 'tail') {
    const grad = ctx.createRadialGradient(S * 0.5, S * 0.5, 6, S * 0.5, S * 0.5, S * 0.58);
    grad.addColorStop(0.0, '#ff5d42');
    grad.addColorStop(0.55, '#cf1414');
    grad.addColorStop(1.0, '#6e0606');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, S, S);
    ctx.strokeStyle = 'rgba(255,210,190,0.38)';
    ctx.lineWidth = 2;
    for (let y = 8; y < S; y += 14) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(S, y);
      ctx.stroke();
    }
    for (let x = 12; x < S; x += 24) {
      ctx.strokeStyle = 'rgba(90,0,0,0.22)';
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, S);
      ctx.stroke();
    }
  } else {
    const grad = ctx.createRadialGradient(S * 0.5, S * 0.5, 6, S * 0.5, S * 0.5, S * 0.55);
    grad.addColorStop(0.0, '#ffe066');
    grad.addColorStop(0.55, '#ff8e0a');
    grad.addColorStop(1.0, '#964204');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, S, S);
    ctx.strokeStyle = 'rgba(255,240,180,0.36)';
    ctx.lineWidth = 2;
    for (let y = 8; y < S; y += 14) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(S, y);
      ctx.stroke();
    }
  }
  return makeTexture(c, true, true);
}

/**
 * Vivid Royal Blue Metallic (#0f47b8) with crisp twin Wimbledon White Le Mans racing stripes.
 * UVs on Cobra body paint (including front hood & rear trunk deck) are projected from world X
 * around u = 0.5 centerline, so stripes run cleanly nose-to-tail while doors remain pure royal blue.
 */
function buildCobraPaintTextures(): { colorTex: THREE.Texture; maskTex: THREE.Texture } {
  const S = 1024;
  const rand = seededRand(77213);
  const colC = document.createElement('canvas');
  colC.width = S;
  colC.height = S;
  const cCtx = colC.getContext('2d')!;

  const maskC = document.createElement('canvas');
  maskC.width = S;
  maskC.height = S;
  const mCtx = maskC.getContext('2d')!;

  // Rich Royal Blue metallic base
  const g = cCtx.createLinearGradient(0, 0, 0, S);
  g.addColorStop(0, '#0c3da3');
  g.addColorStop(0.5, '#1352cc');
  g.addColorStop(1, '#0b3896');
  cCtx.fillStyle = g;
  cCtx.fillRect(0, 0, S, S);

  // Fine metallic micro-flake shimmer across the royal blue body
  for (let i = 0; i < 6000; i++) {
    const px = Math.floor(rand() * S);
    const py = Math.floor(rand() * S);
    const a = 0.04 + rand() * 0.08;
    cCtx.fillStyle = `rgba(120,175,255,${a.toFixed(3)})`;
    cCtx.fillRect(px, py, 2, 2);
  }

  // Reflect mask: R = paint, G = glossy, B = metallic flake
  mCtx.fillStyle = 'rgb(255, 165, 255)';
  mCtx.fillRect(0, 0, S, S);

  // Twin crisp pure white Le Mans stripes symmetric around u = 0.5 (wx = 0)
  // Cobra body width ≈ 1.98m -> normalized span [-0.5, +0.5].
  // Outer door panels sit at |x| > 0.65m (|u - 0.5| > 0.33), staying 100% pure royal blue!
  const cx = S * 0.5;
  const gapHalf = S * 0.014;
  const stripeW = S * 0.094;
  cCtx.fillStyle = '#f8f9fc';
  cCtx.fillRect(cx - gapHalf - stripeW, 0, stripeW, S);
  cCtx.fillRect(cx + gapHalf, 0, stripeW, S);

  // Subtle dark pinstripe edge definition between white and royal blue
  cCtx.fillStyle = 'rgba(8,28,74,0.22)';
  cCtx.fillRect(cx - gapHalf - stripeW - 2, 0, 2, S);
  cCtx.fillRect(cx - gapHalf, 0, 2, S);
  cCtx.fillRect(cx + gapHalf - 2, 0, 2, S);
  cCtx.fillRect(cx + gapHalf + stripeW, 0, 2, S);

  // Stripes stay glossy with lower metallic flake
  mCtx.fillStyle = 'rgb(235, 175, 45)';
  mCtx.fillRect(cx - gapHalf - stripeW, 0, stripeW, S);
  mCtx.fillRect(cx + gapHalf, 0, stripeW, S);

  return {
    colorTex: makeTexture(colC, true, false),
    maskTex: makeTexture(maskC, false, false),
  };
}

// ---------------------------------------------------------------------------
// Generic High-Poly OBJ Parser with Auto-Smooth Normals, Box UVs & Light Splitting
// ---------------------------------------------------------------------------

interface SpatialWheelCorner {
  name: string;
  xMin: number;
  xMax: number;
  zMin: number;
  zMax: number;
  steerable?: boolean;
}

interface CarParseConfig {
  url: string;
  scale: number;
  centerX: number;
  minY: number;
  centerZ: number;
  wheelObjects: readonly string[];
  /** Split merged KeyShot wheel groups spatially by wheel corner bounds. */
  spatialWheels?: {
    corners: readonly SpatialWheelCorner[];
    isCenterRef: (obj: string, mtl: string) => boolean;
    mapWheelFace: (
      obj: string,
      mtl: string,
      avgX: number,
      avgY: number,
      avgZ: number,
      center: [number, number, number]
    ) => 'tire' | 'rim' | 'wheelChrome' | 'wheelBrake' | 'caliper' | null;
  };
  /** Optional procedurally built wheel rigs (e.g. Brabus 6x6 when OBJ has no wheels). */
  proceduralWheels?: ParsedWheelData[];
  /** Compute smooth averaged vertex normals when OBJ lacks `vn` lines (STL exports). */
  smoothAutoNormals?: boolean;
  /** Center UV around world X for procedural twin racing stripes (Shelby Cobra). */
  cobraTopUvHalfSpanX?: number;
  /** Generate clean planar/box world-space UVs for body paint so procedural metallic maps never stretch. */
  boxUvPaint?: boolean;
  mapFaceBucket: (
    obj: string,
    mtl: string,
    avgX: number,
    avgY: number,
    avgZ: number,
    isWheel: boolean
  ) => BucketId;
}

interface ParsedWheelData {
  pivot: [number, number, number];
  steerable?: boolean;
  buckets: Partial<Record<'tire' | 'rim' | 'wheelChrome' | 'wheelBrake' | 'caliper', THREE.BufferGeometry>>;
}

interface ParsedCarGeometry {
  bodyBuckets: Partial<
    Record<Exclude<BucketId, 'tire' | 'rim' | 'wheelChrome' | 'wheelBrake' | 'caliper' | 'skip'>, THREE.BufferGeometry>
  >;
  lightAnchors: {
    tailL: [number, number, number] | null;
    tailR: [number, number, number] | null;
    sigL: [number, number, number] | null;
    sigR: [number, number, number] | null;
  };
  wheels: ParsedWheelData[];
}

function parseHighPolyObj(text: string, cfg: CarParseConfig): ParsedCarGeometry {
  const v: [number, number, number][] = [];
  const vt: [number, number][] = [];
  const vn: [number, number, number][] = [];

  interface RawFace {
    obj: string;
    mtl: string;
    verts: [number, number, number][]; // [vi, ti, ni]
  }
  const faces: RawFace[] = [];
  const wheelSet = new Set<string>(cfg.wheelObjects);
  const wheelBounds: Record<string, { min: [number, number, number]; max: [number, number, number] }> = {};
  const corners = cfg.spatialWheels?.corners ?? [];
  const allWheelNames = [...cfg.wheelObjects, ...corners.map((c) => c.name)];

  const updateWheelBound = (name: string, pt: [number, number, number]) => {
    let b = wheelBounds[name];
    if (!b) {
      b = { min: [pt[0], pt[1], pt[2]], max: [pt[0], pt[1], pt[2]] };
      wheelBounds[name] = b;
    } else {
      if (pt[0] < b.min[0]) b.min[0] = pt[0];
      if (pt[1] < b.min[1]) b.min[1] = pt[1];
      if (pt[2] < b.min[2]) b.min[2] = pt[2];
      if (pt[0] > b.max[0]) b.max[0] = pt[0];
      if (pt[1] > b.max[1]) b.max[1] = pt[1];
      if (pt[2] > b.max[2]) b.max[2] = pt[2];
    }
  };

  let curObj = 'Body';
  let curMtl = 'Body_Paint';

  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line[0] === '#') continue;
    const p = line.split(/\s+/);
    const head = p[0];
    if (head === 'v') {
      v.push([parseFloat(p[1]), parseFloat(p[2]), parseFloat(p[3])]);
    } else if (head === 'vt') {
      vt.push([parseFloat(p[1]), parseFloat(p[2])]);
    } else if (head === 'vn') {
      vn.push([parseFloat(p[1]), parseFloat(p[2]), parseFloat(p[3])]);
    } else if (head === 'o' || head === 'g') {
      curObj = p.slice(1).join(' ') || 'Body';
    } else if (head === 'usemtl') {
      curMtl = p.slice(1).join(' ') || 'Body_Paint';
    } else if (head === 'f') {
      const n = p.length - 1;
      if (n < 3) continue;
      const verts: [number, number, number][] = [];
      const isWheel = wheelSet.has(curObj);
      const isSpatialRef = Boolean(cfg.spatialWheels?.isCenterRef(curObj, curMtl));
      let sx = 0;
      let sy = 0;
      let sz = 0;
      let pc = 0;
      for (let k = 1; k <= n; k++) {
        const sub = p[k].split('/');
        const vi = parseIndex(sub[0], v.length);
        const ti = sub[1] ? parseIndex(sub[1], vt.length) : -1;
        const ni = sub[2] ? parseIndex(sub[2], vn.length) : -1;
        verts.push([vi, ti, ni]);

        const pt = v[vi];
        if (pt) {
          if (isWheel) updateWheelBound(curObj, pt);
          if (isSpatialRef) {
            sx += pt[0];
            sy += pt[1];
            sz += pt[2];
            pc++;
          }
        }
      }
      if (isSpatialRef && pc > 0) {
        const ax = sx / pc;
        const az = sz / pc;
        for (const c of corners) {
          if (ax >= c.xMin && ax <= c.xMax && az >= c.zMin && az <= c.zMax) {
            for (const vtItem of verts) {
              const pt = v[vtItem[0]];
              if (pt) updateWheelBound(c.name, pt);
            }
            break;
          }
        }
      }
      for (let t = 1; t < n - 1; t++) {
        faces.push({
          obj: curObj,
          mtl: curMtl,
          verts: [verts[0], verts[t], verts[t + 1]],
        });
      }
    }
  }

  let smoothNorms: Float32Array | null = null;
  if (cfg.smoothAutoNormals || vn.length === 0) {
    smoothNorms = new Float32Array(v.length * 3);
    for (let fi = 0; fi < faces.length; fi++) {
      const f = faces[fi];
      const p0 = v[f.verts[0][0]];
      const p1 = v[f.verts[1][0]];
      const p2 = v[f.verts[2][0]];
      if (!p0 || !p1 || !p2) continue;
      const ax = p1[0] - p0[0];
      const ay = p1[1] - p0[1];
      const az = p1[2] - p0[2];
      const bx = p2[0] - p0[0];
      const by = p2[1] - p0[1];
      const bz = p2[2] - p0[2];
      const fnx = ay * bz - az * by;
      const fny = az * bx - ax * bz;
      const fnz = ax * by - ay * bx;
      for (let k = 0; k < 3; k++) {
        const vi = f.verts[k][0] * 3;
        smoothNorms[vi] += fnx;
        smoothNorms[vi + 1] += fny;
        smoothNorms[vi + 2] += fnz;
      }
    }
    for (let vi = 0; vi < v.length; vi++) {
      const base = vi * 3;
      const l = Math.hypot(smoothNorms[base], smoothNorms[base + 1], smoothNorms[base + 2]);
      if (l > 1e-8) {
        smoothNorms[base] /= l;
        smoothNorms[base + 1] /= l;
        smoothNorms[base + 2] /= l;
      }
    }
  }

  const wheelCenterRaw: Record<string, [number, number, number]> = {};
  const wheelMaxRadius: Record<string, number> = {};
  for (const wn of allWheelNames) {
    const b = wheelBounds[wn];
    if (b) {
      wheelCenterRaw[wn] = [
        (b.min[0] + b.max[0]) * 0.5,
        (b.min[1] + b.max[1]) * 0.5,
        (b.min[2] + b.max[2]) * 0.5,
      ];
      wheelMaxRadius[wn] = Math.max(
        (b.max[1] - b.min[1]) * 0.5,
        (b.max[2] - b.min[2]) * 0.5,
        0.2
      );
    }
  }

  type WheelBucketKey = 'tire' | 'rim' | 'wheelChrome' | 'wheelBrake' | 'caliper';
  type BodyBucketKey = Exclude<BucketId, WheelBucketKey | 'skip'>;
  const bodyBufs: Partial<Record<BodyBucketKey, RawBuf>> = {};
  const wheelBufs: Record<string, Partial<Record<WheelBucketKey, RawBuf>>> = {};
  for (const wn of allWheelNames) {
    wheelBufs[wn] = {};
  }

  const toWorld = (pt: [number, number, number]): [number, number, number] => [
    (pt[0] - cfg.centerX) * cfg.scale,
    (pt[1] - cfg.minY) * cfg.scale,
    (pt[2] - cfg.centerZ) * cfg.scale,
  ];

  for (let fi = 0; fi < faces.length; fi++) {
    const f = faces[fi];
    const p0 = v[f.verts[0][0]] || [0, 0, 0];
    const p1 = v[f.verts[1][0]] || [0, 0, 0];
    const p2 = v[f.verts[2][0]] || [0, 0, 0];
    const avgX = (p0[0] + p1[0] + p2[0]) / 3;
    const avgY = (p0[1] + p1[1] + p2[1]) / 3;
    const avgZ = (p0[2] + p1[2] + p2[2]) / 3;

    let wheelTarget: string | null = wheelSet.has(f.obj) ? f.obj : null;
    let spatialBucket: WheelBucketKey | null = null;
    if (!wheelTarget && cfg.spatialWheels) {
      for (const c of corners) {
        if (avgX >= c.xMin && avgX <= c.xMax && avgZ >= c.zMin && avgZ <= c.zMax) {
          const ctr = wheelCenterRaw[c.name];
          if (ctr) {
            spatialBucket = cfg.spatialWheels.mapWheelFace(f.obj, f.mtl, avgX, avgY, avgZ, ctr);
            if (spatialBucket) {
              wheelTarget = c.name;
            }
          }
          break;
        }
      }
    }

    const isWheel = wheelTarget !== null;
    const bucket = spatialBucket ?? cfg.mapFaceBucket(f.obj, f.mtl, avgX, avgY, avgZ, isWheel);
    if (bucket === 'skip') continue;

    const ax = p1[0] - p0[0];
    const ay = p1[1] - p0[1];
    const az = p1[2] - p0[2];
    const bx = p2[0] - p0[0];
    const by = p2[1] - p0[1];
    const bz = p2[2] - p0[2];
    let fnx = ay * bz - az * by;
    let fny = az * bx - ax * bz;
    let fnz = ax * by - ay * bx;
    const flen = Math.hypot(fnx, fny, fnz) || 1;
    fnx /= flen;
    fny /= flen;
    fnz /= flen;

    let dst: RawBuf;
    let wc: [number, number, number] | null = null;
    let wMaxR = 0.33;

    if (wheelTarget) {
      wc = wheelCenterRaw[wheelTarget] ?? [0, 0, 0];
      wMaxR = wheelMaxRadius[wheelTarget] ?? 0.33;
      const wb: WheelBucketKey =
        bucket === 'rim' || bucket === 'wheelChrome' || bucket === 'wheelBrake' || bucket === 'caliper'
          ? bucket
          : 'tire';
      const wMap = wheelBufs[wheelTarget];
      dst = wMap[wb] ?? (wMap[wb] = makeBuf());
    } else {
      const bb = (
        bucket === 'tire' || bucket === 'rim' || bucket === 'wheelChrome' || bucket === 'wheelBrake' || bucket === 'caliper'
          ? 'darkTrim'
          : bucket
      ) as BodyBucketKey;
      dst = bodyBufs[bb] ?? (bodyBufs[bb] = makeBuf());
    }

    const anx = Math.abs(fnx);
    const any = Math.abs(fny);
    const anz = Math.abs(fnz);

    for (let k = 0; k < 3; k++) {
      const [vi, ti, ni] = f.verts[k];
      const rp = v[vi] || [0, 0, 0];

      let nx = fnx;
      let ny = fny;
      let nz = fnz;
      if (ni >= 0 && vn[ni]) {
        const rn = vn[ni];
        const nl = Math.hypot(rn[0], rn[1], rn[2]);
        if (nl >= 0.05) {
          nx = rn[0] / nl;
          ny = rn[1] / nl;
          nz = rn[2] / nl;
        }
      } else if (smoothNorms) {
        const snx = smoothNorms[vi * 3];
        const sny = smoothNorms[vi * 3 + 1];
        const snz = smoothNorms[vi * 3 + 2];
        const dot = snx * fnx + sny * fny + snz * fnz;
        if (dot > 0.68) {
          nx = snx;
          ny = sny;
          nz = snz;
        }
      }

      if (wc) {
        const lx = (rp[0] - wc[0]) * cfg.scale;
        const ly = (rp[1] - wc[1]) * cfg.scale;
        const lz = (rp[2] - wc[2]) * cfg.scale;
        dst.pos.push(lx, ly, lz);
        dst.norm.push(nx, ny, nz);

        if (bucket === 'tire') {
          const theta = Math.atan2(rp[2] - wc[2], rp[1] - wc[1]);
          const u = theta / (Math.PI * 2) + 0.5;
          const rFrac = Math.min(1, Math.hypot(rp[1] - wc[1], rp[2] - wc[2]) / wMaxR);
          dst.uv.push(u, rFrac);
        } else {
          dst.uv.push(ly * 1.6 + 0.5, lz * 1.6 + 0.5);
        }
      } else {
        const wp = toWorld(rp);
        dst.pos.push(wp[0], wp[1], wp[2]);
        dst.norm.push(nx, ny, nz);

        if (cfg.cobraTopUvHalfSpanX && bucket === 'paint') {
          const u = Math.max(0.01, Math.min(0.99, wp[0] / (cfg.cobraTopUvHalfSpanX * 2) + 0.5));
          const vCoord = Math.max(0.01, Math.min(0.99, wp[2] / 4.2 + 0.5));
          dst.uv.push(u, vCoord);
        } else if (
          (cfg.boxUvPaint && bucket === 'paint') ||
          bucket === 'secondary' ||
          bucket === 'carbon' ||
          bucket === 'glossBlack' ||
          bucket === 'darkTrim' ||
          bucket === 'leather' ||
          bucket === 'chrome'
        ) {
          // Triplanar-style box UV prevents stretched STL textures on curved cars
          if (any >= anx && any >= anz) {
            dst.uv.push(wp[0] * 0.5, wp[2] * 0.5);
          } else if (anx >= anz) {
            dst.uv.push(wp[2] * 0.5, wp[1] * 0.5);
          } else {
            dst.uv.push(wp[0] * 0.5, wp[1] * 0.5);
          }
        } else if (
          bucket === 'taillightL' ||
          bucket === 'taillightR' ||
          bucket === 'signalLightL' ||
          bucket === 'signalLightR' ||
          bucket === 'headlight'
        ) {
          dst.uv.push(wp[0] * 2.2 + 0.5, wp[1] * 2.2 + 0.5);
        } else {
          const uv = ti >= 0 && vt[ti] ? vt[ti] : [wp[0] * 0.5, wp[2] * 0.5];
          dst.uv.push(uv[0], uv[1]);
        }
      }
    }
  }

  const bodyBuckets: ParsedCarGeometry['bodyBuckets'] = {};
  for (const key of Object.keys(bodyBufs) as (keyof typeof bodyBufs)[]) {
    const buf = bodyBufs[key];
    if (buf && buf.pos.length > 0) {
      bodyBuckets[key] = toGeometry(buf);
    }
  }

  const lightAnchors = {
    tailL: bufCenter(bodyBufs.taillightL),
    tailR: bufCenter(bodyBufs.taillightR),
    sigL: bufCenter(bodyBufs.signalLightL),
    sigR: bufCenter(bodyBufs.signalLightR),
  };

  const wheels: ParsedWheelData[] = [];
  const cornerSteerMap = new Map<string, boolean | undefined>();
  for (const c of corners) cornerSteerMap.set(c.name, c.steerable);
  for (const wn of allWheelNames) {
    const wc = wheelCenterRaw[wn];
    const wMap = wheelBufs[wn];
    if (!wc || !wMap) continue;
    const buckets: ParsedWheelData['buckets'] = {};
    let hasGeo = false;
    for (const bk of Object.keys(wMap) as (keyof typeof wMap)[]) {
      const b = wMap[bk];
      if (b && b.pos.length > 0) {
        buckets[bk] = toGeometry(b);
        hasGeo = true;
      }
    }
    if (hasGeo) {
      wheels.push({
        pivot: toWorld(wc),
        steerable: cornerSteerMap.get(wn),
        buckets,
      });
    }
  }
  if (cfg.proceduralWheels) {
    wheels.push(...cfg.proceduralWheels);
  }

  return { bodyBuckets, lightAnchors, wheels };
}

// ---------------------------------------------------------------------------
// Material & Rig Assembly
// ---------------------------------------------------------------------------

interface CarPaletteOptions {
  paintColor: number;
  paintMap?: THREE.Texture | null;
  paintMask?: THREE.Texture | null;
  paintRoughness?: number;
  paintMetalness?: number;
  paintClearcoat?: number;
  secondaryColor?: number;
  secondaryRoughness?: number;
  secondaryMetalness?: number;
  glassColor?: number;
  glassOpacity?: number;
  leatherColor?: number;
  chromeColor?: number;
  rimColor?: number;
  brakeColor?: number;
  caliperColor?: number;
  paintMode?: number;
  groundLightFrontZ?: number;
  groundLightRearZ?: number;
  groundLightWidthScale?: number;
  hoodBounds?: HoodClipOptions;
  underHoodBaffle?: { halfW: number; zMin: number; zMax: number; yBack: number; yFront: number };
  shared: SharedCarTextures;
}

function createHighPolyCar(parsed: ParsedCarGeometry, opts: CarPaletteOptions): HighPolyCarAssets {
  const disposables: (THREE.Material | THREE.BufferGeometry | THREE.Texture)[] = [];
  const allMirrorPairs: { normal: THREE.Material; mirror: THREE.Material }[] = [];

  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };
  const makePair = <T extends THREE.Material>(
    mat: T,
    isReflective = false,
    reflectUniforms?: CarReflectUniforms,
    isPaint = true
  ): {
    normal: T;
    mirror: T;
  } => {
    trackMat(mat);
    const mirror = mat.clone() as T;
    mirror.side = THREE.DoubleSide;
    trackMat(mirror);
    if (isReflective && reflectUniforms && mat instanceof THREE.MeshPhysicalMaterial) {
      attachCarReflectShader(mat, reflectUniforms, isPaint);
      attachCarReflectShader(mirror as unknown as THREE.MeshPhysicalMaterial, reflectUniforms, isPaint);
    }
    allMirrorPairs.push({ normal: mat, mirror });
    return { normal: mat, mirror };
  };

  for (const g of Object.values(parsed.bodyBuckets)) {
    if (g) disposables.push(g);
  }
  for (const w of parsed.wheels) {
    for (const g of Object.values(w.buckets)) {
      if (g) disposables.push(g);
    }
  }

  const paintReflectUniforms = createCarReflectUniforms(true, {
    envLod: 0.16,
    clearcoatStrength: 1.24,
    flakeStrength: 0.36,
    reflectMask: opts.paintMask ?? null,
    paintMode: opts.paintMode ?? 1,
  });
  const glassReflectUniforms = createCarReflectUniforms(false, {
    envLod: 0.02,
    clearcoatStrength: 1.38,
    flakeStrength: 0.0,
  });

  // 1. GTA-grade glossy metallic liquid clearcoat body paint (with procedural flake & clearcoat shader)
  const paintPair = makePair(
    new THREE.MeshPhysicalMaterial({
      color: opts.paintMap ? 0xffffff : opts.paintColor,
      map: opts.paintMap ?? opts.shared.paintBaseTex,
      roughnessMap: opts.shared.paintRoughTex,
      roughness: opts.paintRoughness ?? 0.14,
      metalness: opts.paintMetalness ?? 0.78,
      clearcoat: opts.paintClearcoat ?? 1.0,
      clearcoatRoughness: 0.035,
      reflectivity: 1.0,
      envMapIntensity: 1.65,
      transparent: false,
      side: THREE.DoubleSide,
      depthWrite: true,
    }),
    true,
    paintReflectUniforms,
    true
  );

  // 2. Optional two-tone cladding / secondary paint
  const secondaryPair = makePair(
    new THREE.MeshPhysicalMaterial({
      color: opts.secondaryColor ?? 0x2f353b,
      roughness: opts.secondaryRoughness ?? 0.32,
      metalness: opts.secondaryMetalness ?? 0.58,
      clearcoat: 0.85,
      clearcoatRoughness: 0.1,
      reflectivity: 0.9,
      envMapIntensity: 1.1,
      transparent: false,
      side: THREE.DoubleSide,
      depthWrite: true,
    }),
    true,
    paintReflectUniforms,
    true
  );

  // 2b. Exposed woven carbon fiber (sideblades, wide flares, hood scoop, diffuser — immune to paint picker)
  const carbonPair = makePair(
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: opts.shared.carbonColorTex,
      bumpMap: opts.shared.carbonBumpTex,
      bumpScale: 0.005,
      roughness: 0.28,
      metalness: 0.22,
      clearcoat: 0.92,
      clearcoatRoughness: 0.09,
      reflectivity: 0.95,
      envMapIntensity: 1.25,
      transparent: false,
      side: THREE.DoubleSide,
      depthWrite: true,
    })
  );

  // 2c. Deep piano gloss black window surrounds, grille trim & smoked lamp housings
  const glossBlackPair = makePair(
    new THREE.MeshPhysicalMaterial({
      color: 0x0b0d11,
      roughness: 0.08,
      metalness: 0.28,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      reflectivity: 1.0,
      envMapIntensity: 1.45,
      transparent: false,
      side: THREE.DoubleSide,
      depthWrite: true,
    })
  );

  // 3. Crisp black transparent automotive tinted cabin glass
  const glassPair = makePair(
    new THREE.MeshPhysicalMaterial({
      color: opts.glassColor ?? 0x05080d,
      roughness: 0.025,
      metalness: 0.18,
      clearcoat: 1.0,
      clearcoatRoughness: 0.015,
      reflectivity: 1.0,
      transparent: true,
      opacity: opts.glassOpacity ?? 0.6,
      envMapIntensity: 1.65,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
    true,
    glassReflectUniforms,
    false
  );

  // 3b. Crystal-clear optical lamp cover glass (lets underlying DRLs & LED bars shine crisply)
  const clearGlassPair = makePair(
    new THREE.MeshPhysicalMaterial({
      color: 0xdce6f2,
      roughness: 0.02,
      metalness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.01,
      reflectivity: 1.0,
      transparent: true,
      opacity: 0.26,
      envMapIntensity: 1.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
    true,
    glassReflectUniforms,
    false
  );

  // 4. Mirror-polished chrome trim / grilles / pipes / knockoff spinners
  const chromePair = makePair(
    new THREE.MeshPhysicalMaterial({
      color: opts.chromeColor ?? 0xf0f4f8,
      bumpMap: opts.shared.brushedMetalBumpTex,
      bumpScale: 0.001,
      roughness: 0.1,
      metalness: 0.95,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      reflectivity: 1.0,
      envMapIntensity: 1.55,
      transparent: false,
      side: THREE.DoubleSide,
      depthWrite: true,
    })
  );

  // 5. Textured satin matte black trim / wheel-arch cladding / seals / chassis
  const darkTrimPair = makePair(
    new THREE.MeshStandardMaterial({
      color: 0x16181c,
      bumpMap: opts.shared.darkTrimBumpTex,
      bumpScale: 0.008,
      roughness: 0.72,
      metalness: 0.12,
      envMapIntensity: 0.55,
      transparent: false,
      side: THREE.DoubleSide,
      depthWrite: true,
    })
  );

  // 6. Grained leather interior / seats / dashboard
  const leatherPair = makePair(
    new THREE.MeshStandardMaterial({
      color: opts.leatherColor ?? 0x26201c,
      bumpMap: opts.shared.leatherBumpTex,
      bumpScale: 0.01,
      roughness: 0.68,
      metalness: 0.04,
      envMapIntensity: 0.45,
      transparent: false,
      side: THREE.DoubleSide,
      depthWrite: true,
    })
  );

  // 7. Fluted glass headlights (glowing DRL/beam)
  const headlightPair = makePair(
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: opts.shared.headlightTex,
      emissive: new THREE.Color(0xfff4da),
      emissiveMap: opts.shared.headlightTex,
      emissiveIntensity: 0.72,
      roughness: 0.1,
      metalness: 0.16,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.35,
      transparent: false,
      side: THREE.DoubleSide,
      depthWrite: true,
    })
  );

  // 8. Dedicated front/rear amber turn signal lenses (off vs bright flashing amber emission)
  const signalOffBase = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: opts.shared.signalLightTex,
    emissive: new THREE.Color(0xff8a12),
    emissiveMap: opts.shared.signalLightTex,
    emissiveIntensity: 0.18,
    roughness: 0.14,
    metalness: 0.12,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    envMapIntensity: 1.1,
    transparent: false,
    side: THREE.DoubleSide,
    depthWrite: true,
  });
  const signalOffPair = makePair(signalOffBase);

  const sharedCarLights = getSharedCarLightAssets();
  const signalOnBase = signalOffBase.clone();
  signalOnBase.map = sharedCarLights.ledTurnMap;
  signalOnBase.emissiveMap = sharedCarLights.ledTurnEmissive;
  signalOnBase.emissive = new THREE.Color(0xffbb00);
  signalOnBase.emissiveIntensity = 3.8;
  const signalOnPair = makePair(signalOnBase);

  // 9. Rear side taillights — crisp pixelated red LED matrix (unlit dark smoked glass unless braking)
  const rearOffBase = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: sharedCarLights.ledTailMap,
    emissive: new THREE.Color(0x520402),
    emissiveMap: sharedCarLights.ledTailEmissive,
    emissiveIntensity: 0.04,
    roughness: 0.14,
    metalness: 0.12,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.05,
    transparent: false,
    side: THREE.DoubleSide,
    depthWrite: true,
  });
  const rearOffPair = makePair(rearOffBase);

  const rearBrakeBase = rearOffBase.clone();
  rearBrakeBase.emissive = new THREE.Color(0xff180c);
  rearBrakeBase.emissiveIntensity = 3.05;
  const rearBrakePair = makePair(rearBrakeBase);

  // Crisp pixelated yellow/amber LED turn signals when taking turns (never dropped even while braking!)
  const rearTurnBase = rearOffBase.clone();
  rearTurnBase.map = sharedCarLights.ledTurnMap;
  rearTurnBase.emissiveMap = sharedCarLights.ledTurnEmissive;
  rearTurnBase.emissive = new THREE.Color(0xffbb00);
  rearTurnBase.emissiveIntensity = 3.6;
  const rearTurnPair = makePair(rearTurnBase);

  const rearBrakeTurnBase = rearOffBase.clone();
  rearBrakeTurnBase.map = sharedCarLights.ledTurnMap;
  rearBrakeTurnBase.emissiveMap = sharedCarLights.ledTurnEmissive;
  rearBrakeTurnBase.emissive = new THREE.Color(0xffaa00);
  rearBrakeTurnBase.emissiveIntensity = 3.8;
  const rearBrakeTurnPair = makePair(rearBrakeTurnBase);

  let isNightActive = false;

  // 10. Brake calipers & slotted steel rotors
  const brakePair = makePair(
    new THREE.MeshStandardMaterial({
      color: opts.brakeColor ?? 0x7e848c,
      bumpMap: opts.shared.brushedMetalBumpTex,
      bumpScale: 0.004,
      roughness: 0.36,
      metalness: 0.82,
      envMapIntensity: 1.15,
      transparent: false,
      side: THREE.DoubleSide,
      depthWrite: true,
    })
  );

  // 10b. Painted performance brake calipers & suspension coil springs
  const caliperPair = makePair(
    new THREE.MeshPhysicalMaterial({
      color: opts.caliperColor ?? 0xc8141c,
      roughness: 0.24,
      metalness: 0.42,
      clearcoat: 0.95,
      clearcoatRoughness: 0.06,
      envMapIntensity: 1.25,
      transparent: false,
      side: THREE.DoubleSide,
      depthWrite: true,
    })
  );

  // 11. Textured rubber tires
  const tirePair = makePair(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: opts.shared.tireColorTex,
      bumpMap: opts.shared.tireBumpTex,
      bumpScale: 0.03,
      roughness: 0.86,
      metalness: 0.04,
      envMapIntensity: 0.45,
      transparent: false,
      side: THREE.DoubleSide,
      depthWrite: true,
    })
  );

  // 12. Brushed aluminum alloy wheel rims
  const rimPair = makePair(
    new THREE.MeshPhysicalMaterial({
      color: opts.rimColor ?? 0xdde3eb,
      bumpMap: opts.shared.brushedMetalBumpTex,
      bumpScale: 0.003,
      roughness: 0.16,
      metalness: 0.92,
      clearcoat: 0.92,
      clearcoatRoughness: 0.07,
      reflectivity: 1.0,
      envMapIntensity: 1.45,
      transparent: false,
      side: THREE.DoubleSide,
      depthWrite: true,
    })
  );

  // Night headlights and pixelated red LED taillights illuminate the road directly via ground light cones (no blurry radial glare sprites)

  type StaticBodyBucket = Exclude<
    keyof typeof parsed.bodyBuckets,
    'taillightL' | 'taillightR' | 'signalLightL' | 'signalLightR' | 'brakeLamp'
  >;

  const staticPairs: Record<StaticBodyBucket, { normal: THREE.Material; mirror: THREE.Material }> = {
    paint: paintPair,
    secondary: secondaryPair,
    carbon: carbonPair,
    glossBlack: glossBlackPair,
    glass: glassPair,
    clearGlass: clearGlassPair,
    chrome: chromePair,
    darkTrim: darkTrimPair,
    leather: leatherPair,
    headlight: headlightPair,
    brake: brakePair,
  };

  const setLiveReflections = (enabled: boolean) => {
    const pEnv = enabled ? 1.15 : 1.65;
    const sEnv = enabled ? 0.95 : 1.35;
    const gEnv = enabled ? 1.05 : 1.65;
    paintPair.normal.envMapIntensity = pEnv;
    paintPair.mirror.envMapIntensity = pEnv;
    secondaryPair.normal.envMapIntensity = sEnv;
    secondaryPair.mirror.envMapIntensity = sEnv;
    glassPair.normal.envMapIntensity = gEnv;
    glassPair.mirror.envMapIntensity = gEnv;
  };

  const setCustomColor = (hex: string | null) => {
    if (hex) {
      paintReflectUniforms.uCustomColor.value.set(hex);
      paintReflectUniforms.uUseCustomColor.value = 1.0;
    } else {
      paintReflectUniforms.uUseCustomColor.value = 0.0;
    }
  };

  const setNightMode = (isNight: boolean) => {
    isNightActive = isNight;
    const headEm = isNight ? 2.2 : 0.45;
    // Keep rear red LEDs dark/unlit when NOT braking even at night (only glow bright red on brakes!)
    headlightPair.normal.emissiveIntensity = headEm;
    headlightPair.mirror.emissiveIntensity = headEm;
    rearOffPair.normal.emissiveIntensity = 0.04;
    rearOffPair.mirror.emissiveIntensity = 0.04;
    rearOffPair.normal.emissive.set(0x520402);
    rearOffPair.mirror.emissive.set(0x520402);
  };

  const pickRearPair = (braking: boolean, turning: boolean) => {
    if (turning && braking) return rearBrakeTurnPair;
    if (turning) return rearTurnPair;
    if (braking) return rearBrakePair;
    return rearOffPair;
  };

  const hoodSpecs: { geo: THREE.BufferGeometry; pair: { normal: THREE.Material; mirror: THREE.Material } }[] = [];
  if (opts.hoodBounds) {
    const hoodCandidateBuckets: [keyof typeof parsed.bodyBuckets, { normal: THREE.Material; mirror: THREE.Material }][] = [
      ['paint', paintPair],
      ['secondary', secondaryPair],
      ['carbon', carbonPair],
      ['glossBlack', glossBlackPair],
      ['darkTrim', darkTrimPair],
      ['chrome', chromePair],
    ];
    for (const [bk, pair] of hoodCandidateBuckets) {
      const hg = extractHoodGeometry(parsed.bodyBuckets[bk], opts.hoodBounds);
      if (hg) {
        disposables.push(hg);
        hoodSpecs.push({ geo: hg, pair });
      }
    }
  }

  let baffleGeo: THREE.BufferGeometry | null = null;
  let bafflePair: { normal: THREE.Material; mirror: THREE.Material } | null = null;
  if (opts.underHoodBaffle) {
    const bf = opts.underHoodBaffle;
    baffleGeo = new THREE.BufferGeometry();
    const hw = bf.halfW;
    baffleGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [
          -hw, bf.yBack, bf.zMin,
          hw, bf.yBack, bf.zMin,
          hw, bf.yFront, bf.zMax,
          -hw, bf.yBack, bf.zMin,
          hw, bf.yFront, bf.zMax,
          -hw, bf.yFront, bf.zMax,
        ],
        3
      )
    );
    baffleGeo.computeVertexNormals();
    baffleGeo.computeBoundingSphere();
    disposables.push(baffleGeo);
    bafflePair = makePair(
      new THREE.MeshStandardMaterial({
        color: 0x090b0e,
        roughness: 0.92,
        metalness: 0.08,
        side: THREE.DoubleSide,
      })
    );
  }

  const createRig = (): HighPolyCarRig => {
    const root = new THREE.Group();
    root.rotation.order = 'YXZ';
    root.visible = false;

    const chassisGroup = new THREE.Group();
    chassisGroup.rotation.order = 'ZXY';
    root.add(chassisGroup);

    const bodyMeshes: {
      mesh: THREE.Mesh;
      pair: { normal: THREE.Material; mirror: THREE.Material };
      castsShadow: boolean;
      receivesShadow: boolean;
    }[] = [];

    for (const bk of Object.keys(parsed.bodyBuckets) as (keyof typeof parsed.bodyBuckets)[]) {
      const geo = parsed.bodyBuckets[bk];
      if (
        !geo ||
        bk === 'taillightL' ||
        bk === 'taillightR' ||
        bk === 'signalLightL' ||
        bk === 'signalLightR' ||
        bk === 'brakeLamp'
      ) {
        continue;
      }
      const pair = staticPairs[bk];
      const mesh = new THREE.Mesh(geo, pair.normal);
      mesh.frustumCulled = true;
      const isGlass = bk === 'glass' || bk === 'clearGlass';
      const isLight = bk === 'headlight';
      // Only solid exterior shell casts shadow (skips high-poly chrome trims, leather, glass & lenses)
      const castsShadow = bk === 'paint' || bk === 'secondary' || bk === 'carbon' || bk === 'darkTrim';
      const receivesShadow = !isGlass;
      if (isGlass) mesh.renderOrder = bk === 'clearGlass' ? 3 : 2;
      chassisGroup.add(mesh);
      bodyMeshes.push({ mesh, pair, castsShadow, receivesShadow });
      if (isLight) {
        mesh.castShadow = false;
      }
    }

    const baffleMesh = baffleGeo && bafflePair ? new THREE.Mesh(baffleGeo, bafflePair.normal) : null;
    if (baffleMesh) {
      baffleMesh.frustumCulled = false;
      baffleMesh.castShadow = false;
      baffleMesh.receiveShadow = false;
      chassisGroup.add(baffleMesh);
    }

    const hoodMeshes: { mesh: THREE.Mesh; pair: { normal: THREE.Material; mirror: THREE.Material } }[] = [];
    for (let hi = 0; hi < hoodSpecs.length; hi++) {
      const hs = hoodSpecs[hi];
      const hm = new THREE.Mesh(hs.geo, hs.pair.normal);
      hm.frustumCulled = false;
      hm.castShadow = false;
      hm.receiveShadow = false;
      hm.visible = false;
      chassisGroup.add(hm);
      hoodMeshes.push({ mesh: hm, pair: hs.pair });
    }

    const tailLMesh = parsed.bodyBuckets.taillightL
      ? new THREE.Mesh(parsed.bodyBuckets.taillightL, rearOffPair.normal)
      : null;
    if (tailLMesh) {
      tailLMesh.frustumCulled = true;
      tailLMesh.castShadow = false;
      chassisGroup.add(tailLMesh);
    }

    const tailRMesh = parsed.bodyBuckets.taillightR
      ? new THREE.Mesh(parsed.bodyBuckets.taillightR, rearOffPair.normal)
      : null;
    if (tailRMesh) {
      tailRMesh.frustumCulled = true;
      tailRMesh.castShadow = false;
      chassisGroup.add(tailRMesh);
    }

    const brakeLampMesh = parsed.bodyBuckets.brakeLamp
      ? new THREE.Mesh(parsed.bodyBuckets.brakeLamp, rearOffPair.normal)
      : null;
    if (brakeLampMesh) {
      brakeLampMesh.frustumCulled = true;
      brakeLampMesh.castShadow = false;
      chassisGroup.add(brakeLampMesh);
    }

    const sigLMesh = parsed.bodyBuckets.signalLightL
      ? new THREE.Mesh(parsed.bodyBuckets.signalLightL, signalOffPair.normal)
      : null;
    if (sigLMesh) {
      sigLMesh.frustumCulled = true;
      sigLMesh.castShadow = false;
      chassisGroup.add(sigLMesh);
    }

    const sigRMesh = parsed.bodyBuckets.signalLightR
      ? new THREE.Mesh(parsed.bodyBuckets.signalLightR, signalOffPair.normal)
      : null;
    if (sigRMesh) {
      sigRMesh.frustumCulled = true;
      sigRMesh.castShadow = false;
      chassisGroup.add(sigRMesh);
    }

    // Ground headlight dual-beam cone & rear red LED road spill (flat on asphalt)
    const frontZ =
      opts.groundLightFrontZ ??
      Math.max(parsed.lightAnchors.sigL?.[2] ?? 2.15, parsed.lightAnchors.sigR?.[2] ?? 2.15, 2.0);
    const rearZ =
      opts.groundLightRearZ ??
      Math.min(parsed.lightAnchors.tailL?.[2] ?? -2.15, parsed.lightAnchors.tailR?.[2] ?? -2.15, -2.0);
    const groundLights = createCarGroundLightRig(frontZ, rearZ, opts.groundLightWidthScale ?? 0.98);
    root.add(groundLights.group);

    const wheelPairs = {
      tire: tirePair,
      rim: rimPair,
      wheelChrome: chromePair,
      wheelBrake: brakePair,
      caliper: caliperPair,
    };

    const steerGroups: THREE.Group[] = [];
    const wheelGroups: THREE.Group[] = [];
    const nonSpinMeshes: THREE.Mesh[] = [];
    const wheelMeshes: {
      mesh: THREE.Mesh;
      pair: { normal: THREE.Material; mirror: THREE.Material };
    }[] = [];

    for (const w of parsed.wheels) {
      const wg = new THREE.Group();
      let caliperMesh: THREE.Mesh | null = null;
      for (const bk of Object.keys(w.buckets) as (keyof typeof w.buckets)[]) {
        const geo = w.buckets[bk];
        if (!geo) continue;
        const pair = wheelPairs[bk];
        const wm = new THREE.Mesh(geo, pair.normal);
        wm.frustumCulled = true;
        // High-poly wheels skip shadow map since body shell already casts grounded shadow
        wm.castShadow = false;
        wm.receiveShadow = false;
        if (bk === 'caliper') {
          caliperMesh = wm;
          nonSpinMeshes.push(wm);
        } else {
          wg.add(wm);
        }
        wheelMeshes.push({ mesh: wm, pair });
      }
      const isSteerable = w.steerable ?? w.pivot[2] > 0;
      if (isSteerable) {
        const sg = new THREE.Group();
        sg.position.set(w.pivot[0], w.pivot[1], w.pivot[2]);
        sg.add(wg);
        if (caliperMesh) sg.add(caliperMesh);
        root.add(sg);
        steerGroups.push(sg);
      } else {
        wg.position.set(w.pivot[0], w.pivot[1], w.pivot[2]);
        root.add(wg);
        if (caliperMesh) {
          caliperMesh.position.set(w.pivot[0], w.pivot[1], w.pivot[2]);
          root.add(caliperMesh);
        }
      }
      wheelGroups.push(wg);
    }

    let prevMirrored: boolean | null = null;
    let prevCast: boolean | null = null;
    let prevRecv: boolean | null = null;
    let prevHoodOnly: boolean | null = null;
    let prevBrake = false;
    let prevBlinkL = false;
    let prevBlinkR = false;

    const setAllBodyVisible = (vis: boolean) => {
      for (let i = 0; i < bodyMeshes.length; i++) bodyMeshes[i].mesh.visible = vis;
      if (tailLMesh) tailLMesh.visible = vis;
      if (tailRMesh) tailRMesh.visible = vis;
      if (brakeLampMesh) brakeLampMesh.visible = vis;
      if (sigLMesh) sigLMesh.visible = vis;
      if (sigRMesh) sigRMesh.visible = vis;
      for (let i = 0; i < wheelGroups.length; i++) wheelGroups[i].visible = vis;
      for (let i = 0; i < nonSpinMeshes.length; i++) nonSpinMeshes[i].visible = vis;
      if (!vis) {
        groundLights.update(false, false, false);
      }
    };

    return {
      root,
      setState: (x, z, yawRad, spinRad, braking, mirrored, castShadow, receiveShadow, lights, hoodOnly = false, rig) => {
        root.visible = true;
        root.position.set(x, 0, z);
        root.rotation.set(0, yawRad, 0);
        if (rig && rig.enabled) {
          chassisGroup.position.set(0, rig.heaveY, 0);
          chassisGroup.rotation.set(rig.pitchRad, 0, rig.rollRad);
        } else {
          chassisGroup.position.set(0, 0, 0);
          chassisGroup.rotation.set(0, 0, 0);
        }

        if (hoodOnly) {
          if (prevHoodOnly !== true) {
            prevHoodOnly = true;
            setAllBodyVisible(false);
            for (let hi = 0; hi < hoodMeshes.length; hi++) hoodMeshes[hi].mesh.visible = true;
          }
          if (baffleMesh) baffleMesh.visible = true;
          const headOn = !mirrored && (lights?.headlightsOn ?? isNightActive);
          groundLights.update(headOn, false, false, 1.0);
          return;
        }

        const isBraking = lights ? lights.braking : braking;
        const blinkL = Boolean(lights && lights.turnLeft && lights.blinkOn);
        const blinkR = Boolean(lights && lights.turnRight && lights.blinkOn);
        const headOn = !mirrored && (lights?.headlightsOn ?? isNightActive);
        // Red taillights & red ground wash glow ONLY during braking
        const tailOn = !mirrored && isBraking;

        if (prevHoodOnly !== false) {
          prevHoodOnly = false;
          setAllBodyVisible(true);
          for (let hi = 0; hi < hoodMeshes.length; hi++) hoodMeshes[hi].mesh.visible = false;
        }
        if (baffleMesh && bafflePair) {
          baffleMesh.visible = true;
          baffleMesh.material = mirrored ? bafflePair.mirror : bafflePair.normal;
        }

        groundLights.update(headOn, tailOn, isBraking, 0.58);

        const steerAngle = rig && rig.enabled ? rig.steerRad : 0;
        for (let i = 0; i < steerGroups.length; i++) {
          steerGroups[i].rotation.y = steerAngle;
        }
        for (let i = 0; i < wheelGroups.length; i++) {
          wheelGroups[i].rotation.x = spinRad;
        }

        if (
          prevMirrored === mirrored &&
          prevCast === castShadow &&
          prevRecv === receiveShadow &&
          prevBrake === isBraking &&
          prevBlinkL === blinkL &&
          prevBlinkR === blinkR
        ) {
          return;
        }
        prevMirrored = mirrored;
        prevCast = castShadow;
        prevRecv = receiveShadow;
        prevBrake = isBraking;
        prevBlinkL = blinkL;
        prevBlinkR = blinkR;

        for (let i = 0; i < bodyMeshes.length; i++) {
          const b = bodyMeshes[i];
          b.mesh.material = mirrored ? b.pair.mirror : b.pair.normal;
          b.mesh.castShadow = false;
          b.mesh.receiveShadow = b.receivesShadow && receiveShadow;
        }

        const pairL = pickRearPair(isBraking, blinkL);
        const pairR = pickRearPair(isBraking, blinkR);
        if (tailLMesh) {
          tailLMesh.material = mirrored ? pairL.mirror : pairL.normal;
          tailLMesh.receiveShadow = receiveShadow;
        }
        if (tailRMesh) {
          tailRMesh.material = mirrored ? pairR.mirror : pairR.normal;
          tailRMesh.receiveShadow = receiveShadow;
        }
        if (brakeLampMesh) {
          const bp = isBraking ? rearBrakePair : rearOffPair;
          brakeLampMesh.material = mirrored ? bp.mirror : bp.normal;
          brakeLampMesh.receiveShadow = receiveShadow;
        }

        if (sigLMesh) {
          const spL = blinkL ? signalOnPair : signalOffPair;
          sigLMesh.material = mirrored ? spL.mirror : spL.normal;
          sigLMesh.receiveShadow = receiveShadow;
        }
        if (sigRMesh) {
          const spR = blinkR ? signalOnPair : signalOffPair;
          sigRMesh.material = mirrored ? spR.mirror : spR.normal;
          sigRMesh.receiveShadow = receiveShadow;
        }

        for (let i = 0; i < wheelMeshes.length; i++) {
          const wm = wheelMeshes[i];
          wm.mesh.material = mirrored ? wm.pair.mirror : wm.pair.normal;
        }
      },
    };
  };

  const applyAnisotropy = (_maxAnisotropy: number) => {
    // Handled by shared texture registry
  };

  const dispose = () => {
    for (const d of disposables) {
      d.dispose();
    }
  };

  return {
    paintReflectUniforms,
    glassReflectUniforms,
    setLiveReflections,
    setCustomColor,
    setNightMode,
    createRig,
    applyAnisotropy,
    dispose,
  };
}

// ---------------------------------------------------------------------------
// Load all High-Poly Cars (indices 2..6; returns null gracefully if an OBJ is missing)
// ---------------------------------------------------------------------------

export async function loadHighPolyCars(onTick?: () => void): Promise<(HighPolyCarAssets | null)[]> {
  const tickP = <T>(p: Promise<T>): Promise<T> =>
    p.then((v) => {
      onTick?.();
      return v;
    });

  const [benz300Text, benz560Text, mustangText, jeepText, cobraText, r8Text, brabusText] = await Promise.all([
    tickP(loadOptionalText('/new-cars/Mercedes-Benz 300 SEL.obj')),
    tickP(loadOptionalText('/new-cars/Mercedes Benz 560 SEL.obj')),
    tickP(loadOptionalText('/new-cars/c-4/Mustang.obj')),
    tickP(loadOptionalText('/new-cars/c-5/Jeep_Compass_2021.obj')),
    tickP(loadOptionalText('/new-cars/c-6/Cobra.obj')),
    tickP(loadOptionalText('/new-cars/c-3/r8.obj')),
    tickP(loadOptionalText('/new-cars/c-7/brabus g63 6x62.obj')),
  ]);

  const { colorTex: tireColorTex, bumpTex: tireBumpTex } = buildTireTextures();
  const {
    baseTex: paintBaseTex,
    bumpTex: paintFlakeBumpTex,
    roughTex: paintRoughTex,
  } = buildMetallicPaintTextures();
  const { colorTex: carbonColorTex, bumpTex: carbonBumpTex } = buildCarbonFiberTextures();
  const leatherBumpTex = buildGrainBumpTexture(11821, 56, 5);
  const darkTrimBumpTex = buildGrainBumpTexture(30917, 44, 6);
  const brushedMetalBumpTex = buildBrushedMetalBumpTexture();
  const headlightTex = buildLensTexture('head');
  const taillightTex = buildLensTexture('tail');
  const signalLightTex = buildLensTexture('signal');
  const { colorTex: cobraPaintTex, maskTex: cobraReflectMaskTex } = buildCobraPaintTextures();
  const glowRedTex = buildGlowSpriteTexture(
    'rgba(255,220,210,1)',
    'rgba(255,40,20,0.75)',
    'rgba(200,0,0,0.22)'
  );
  const glowAmberTex = buildGlowSpriteTexture(
    'rgba(255,248,195,1)',
    'rgba(255,155,0,0.8)',
    'rgba(220,90,0,0.25)'
  );

  const sharedTextures = [
    tireColorTex,
    tireBumpTex,
    paintBaseTex,
    paintFlakeBumpTex,
    paintRoughTex,
    carbonColorTex,
    carbonBumpTex,
    leatherBumpTex,
    darkTrimBumpTex,
    brushedMetalBumpTex,
    headlightTex,
    taillightTex,
    signalLightTex,
    cobraPaintTex,
    cobraReflectMaskTex,
    glowRedTex,
    glowAmberTex,
  ];

  const shared: SharedCarTextures = {
    tireColorTex,
    tireBumpTex,
    paintFlakeBumpTex,
    paintRoughTex,
    paintBaseTex,
    carbonColorTex,
    carbonBumpTex,
    leatherBumpTex,
    darkTrimBumpTex,
    brushedMetalBumpTex,
    headlightTex,
    taillightTex,
    signalLightTex,
    cobraPaintTex,
    cobraReflectMaskTex,
    glowRedTex,
    glowAmberTex,
    applyAnisotropy: (aniso: number) => {
      for (const t of sharedTextures) {
        t.anisotropy = aniso;
        t.needsUpdate = true;
      }
    },
    dispose: () => {
      for (const t of sharedTextures) t.dispose();
    },
  };

  // 1) Car 2: Mercedes-Benz 300 SEL (1972 W109 Classic Sedan)
  let benz300: HighPolyCarAssets | null = null;
  if (benz300Text) {
    const parsed = parseHighPolyObj(benz300Text, {
      url: '/new-cars/Mercedes-Benz 300 SEL.obj',
      scale: 0.86,
      centerX: 0,
      minY: -0.913,
      centerZ: -0.1205,
      boxUvPaint: true,
      wheelObjects: [
        'Front-Left_Wheel_Cube.007',
        'Front-Right_Wheel_Cube.006',
        'Rear-Left_Wheel_Cube.005',
        'Rear-Right_Wheel_Cube.004',
      ],
      mapFaceBucket: (_obj, mtl, avgX, _avgY, avgZ, isWheel) => {
        if (isWheel) {
          if (mtl === 'Wheel_Disk') return 'wheelBrake';
          if (mtl === 'Rim_0' || mtl === 'Rim_1') return 'rim';
          return 'tire';
        }
        if (mtl === 'Body_Paint' || mtl === 'Kapo') return 'paint';
        if (mtl === 'Glass_Window') return 'glass';
        if (mtl === 'Chroome' || mtl === 'Mirror.001') return 'chrome';
        if (mtl === 'Plate') return 'darkTrim';
        if (mtl === 'Lights.001' || mtl === 'Interior_Lights') {
          if (avgZ >= -0.1205) return 'headlight';
          if (Math.abs(avgX) < 0.34) return 'darkTrim';
          return avgX >= 0 ? 'taillightL' : 'taillightR';
        }
        if (
          mtl === 'Interior_1' ||
          mtl === 'Interior_2' ||
          mtl === 'Interior_3' ||
          mtl === 'Interior_4' ||
          mtl === 'Interior_Paint' ||
          mtl === 'Dashboard_0'
        ) {
          return 'leather';
        }
        return 'darkTrim';
      },
    });
    benz300 = createHighPolyCar(parsed, {
      paintColor: 0x9aa6b0, // Astral Silver Metallic
      paintRoughness: 0.18,
      paintMetalness: 0.78,
      leatherColor: 0x4f2c19,
      glassColor: 0x0a1218,
      glassOpacity: 0.56,
      hoodBounds: { minZ: 0.52, maxY: 1.05, minY: 0.68, maxAbsX: 0.94, minNormalY: 0.15 },
      shared,
    });
  }

  // 2) Car 3: Mercedes-Benz 560 SEL (W126 S-Class Flagship)
  let benz560: HighPolyCarAssets | null = null;
  if (benz560Text) {
    const parsed = parseHighPolyObj(benz560Text, {
      url: '/new-cars/Mercedes Benz 560 SEL.obj',
      scale: 0.84,
      centerX: 0,
      minY: -0.002,
      centerZ: -0.0335,
      boxUvPaint: true,
      wheelObjects: ['FL_chrome.009', 'FR_chrome.004', 'BL_chrome.001', 'BR_chrome.003'],
      mapFaceBucket: (obj, mtl, avgX, _avgY, avgZ, isWheel) => {
        if (isWheel) {
          return mtl === 'Rim' ? 'rim' : 'tire';
        }
        if (mtl === 'primary' || mtl === 'primary_2') return 'paint';
        if (mtl === 'secondary') return 'secondary';
        if (mtl === 'Glass' || mtl === 'Mirror') return 'glass';
        if (mtl === 'chassis.0' || (obj === 'Exhaust_exhaust_ok' && mtl === 'Rim')) {
          return 'chrome';
        }
        if (mtl === 'Plate.001' || mtl === 'Object267.3') return 'darkTrim';
        if (mtl === 'Lights' || mtl === 'Lights_Body') {
          if (avgZ >= -0.0335) return 'headlight';
          if (Math.abs(avgX) < 0.34) return 'darkTrim';
          return avgX >= 0 ? 'taillightL' : 'taillightR';
        }
        if (
          mtl === 'chassis.7' ||
          mtl === 'chassis.8' ||
          mtl === 'chassis.9' ||
          mtl === 'chassis.10' ||
          mtl === 'chassis.12' ||
          mtl === 'chassis.13' ||
          mtl === 'chassis.21'
        ) {
          return 'leather';
        }
        return 'darkTrim';
      },
    });
    benz560 = createHighPolyCar(parsed, {
      paintColor: 0x164234, // Malachite Emerald Pearl Metallic
      paintRoughness: 0.18,
      paintMetalness: 0.74,
      secondaryColor: 0x3b4548,
      secondaryRoughness: 0.3,
      secondaryMetalness: 0.58,
      leatherColor: 0x2a221e,
      glassColor: 0x091116,
      glassOpacity: 0.58,
      hoodBounds: { minZ: 0.50, maxY: 1.02, minY: 0.65, maxAbsX: 0.94, minNormalY: 0.12 },
      shared,
    });
  }

  // 3) Car 4: Shelby Mustang GT (removes red brake discs poking out behind wheels!)
  let mustang: HighPolyCarAssets | null = null;
  if (mustangText) {
    const parsed = parseHighPolyObj(mustangText, {
      url: '/new-cars/c-4/Mustang.obj',
      scale: 1.0,
      centerX: 0,
      minY: 0,
      centerZ: 0,
      boxUvPaint: true,
      wheelObjects: ['FL', 'FR', 'RL', 'RR'],
      mapFaceBucket: (_obj, mtl, avgX, _avgY, _avgZ, isWheel) => {
        if (isWheel) {
          return mtl === 'Rim' ? 'rim' : 'tire';
        }
        switch (mtl) {
          case 'Body_Paint':
            return 'paint';
          case 'Glass':
            return 'glass';
          case 'Chrome':
            return 'chrome';
          case 'Headlight':
            return 'headlight';
          case 'SignalLight':
            return avgX >= 0 ? 'signalLightL' : 'signalLightR';
          case 'Taillight':
            if (Math.abs(avgX) < 0.34) return 'darkTrim';
            return avgX >= 0 ? 'taillightL' : 'taillightR';
          case 'Brake':
            // Removed: red brake disc was poking out behind the Mustang's wheels
            return 'skip';
          default:
            return 'darkTrim';
        }
      },
    });
    mustang = createHighPolyCar(parsed, {
      paintColor: 0xc8121b, // Metallic Candy Race Red
      paintRoughness: 0.16,
      paintMetalness: 0.72,
      paintClearcoat: 1.0,
      glassColor: 0x05070a,
      glassOpacity: 0.62,
      rimColor: 0x353b44,
      hoodBounds: { minZ: 0.54, maxY: 1.06, minY: 0.62, maxAbsX: 0.90, minNormalY: 0.06 },
      underHoodBaffle: { halfW: 0.54, zMin: 0.72, zMax: 1.84, yBack: 0.86, yFront: 0.79 },
      shared,
    });
  }

  // 4) Car 5: Jeep Compass 2021 — Rich Metallic Emerald Green + Black Transparent Tinted Windows
  let jeep: HighPolyCarAssets | null = null;
  if (jeepText) {
    const parsed = parseHighPolyObj(jeepText, {
      url: '/new-cars/c-5/Jeep_Compass_2021.obj',
      scale: 1.0,
      centerX: 0,
      minY: 0,
      centerZ: 0,
      boxUvPaint: true,
      wheelObjects: ['FL', 'FR', 'RL', 'RR'],
      smoothAutoNormals: true,
      mapFaceBucket: (_obj, mtl, avgX, avgY, avgZ, isWheel) => {
        if (isWheel) {
          return mtl === 'Rim' ? 'rim' : 'tire';
        }
        // Strip the floating rearview mirror & stalk obstructing the windshield view
        if (
          mtl === 'Body_Paint' &&
          Math.abs(avgX) < 0.15 &&
          avgY > 1.35 &&
          avgY < 1.5 &&
          avgZ > 0.34 &&
          avgZ < 0.58
        ) {
          return 'skip';
        }
        switch (mtl) {
          case 'Body_Paint':
            return 'paint';
          case 'Glass':
            return 'glass';
          case 'Chrome':
            return 'chrome';
          case 'Headlight':
            return 'headlight';
          case 'Taillight':
            if (Math.abs(avgX) < 0.34) return 'darkTrim';
            return avgX >= 0 ? 'taillightL' : 'taillightR';
          case 'Brake':
            return 'brake';
          default:
            return 'darkTrim';
        }
      },
    });
    jeep = createHighPolyCar(parsed, {
      paintColor: 0x166438, // Rich Glossy Metallic Emerald Green
      paintRoughness: 0.16,
      paintMetalness: 0.72,
      paintClearcoat: 1.0,
      glassColor: 0x04070c, // Deep black transparent tinted windows
      glassOpacity: 0.56,
      rimColor: 0xcad2dc,
      brakeColor: 0x6c737d,
      hoodBounds: { minZ: 0.30, maxY: 1.32, minY: 0.80, maxAbsX: 0.98, minNormalY: 0.12 },
      shared,
    });
  }

  // 5) Car 6: Shelby Cobra 427 — Royal Blue Metallic + Twin White Stripes on Hood/Body/Trunk, Solid Royal Blue Doors
  let cobra: HighPolyCarAssets | null = null;
  if (cobraText) {
    const parsed = parseHighPolyObj(cobraText, {
      url: '/new-cars/c-6/Cobra.obj',
      scale: 1.0,
      centerX: 0,
      minY: 0,
      centerZ: 0,
      wheelObjects: ['FL', 'FR', 'RL', 'RR'],
      smoothAutoNormals: true,
      cobraTopUvHalfSpanX: 0.99,
      mapFaceBucket: (_obj, mtl, avgX, avgY, avgZ, isWheel) => {
        if (isWheel) {
          if (mtl === 'Chrome') return 'wheelChrome';
          if (mtl === 'Rim') return 'rim';
          return 'tire';
        }

        // Remove cream/light-reflecting wind-wing slabs attached to the sides of the windshield glass
        if (
          mtl === 'Chrome' &&
          Math.abs(avgX) > 0.56 &&
          avgY > 0.76 &&
          avgZ > -0.38 &&
          avgZ < -0.05
        ) {
          return 'skip';
        }
        // Remove the protruding tan/cream steering wheel / hub object beside the windshield glass
        if (mtl === 'Leather' && avgX > 0.18 && avgY > 0.56 && avgZ > -0.21) {
          return 'skip';
        }

        // Reclassify Cobra's missing-texture black DarkTrim exterior body panels to royal blue Body_Paint:
        if (mtl === 'DarkTrim') {
          // 1. Front hood / bonnet (receives matching royal blue + twin white stripes!)
          if (avgZ > 0.26 && avgZ < 1.58 && Math.abs(avgX) < 0.59 && avgY > 0.58) {
            return 'paint';
          }
          // 2. Outer door panels (outside stripe band -> pure solid royal blue!)
          if (Math.abs(avgX) > 0.65 && avgZ > -0.8 && avgZ < 0.32 && avgY > 0.22 && avgY < 0.85) {
            return 'paint';
          }
          // 3. Rear trunk lid / deck (matching royal blue + twin white stripes!)
          if (avgZ < -1.4 && avgZ > -2.01 && Math.abs(avgX) < 0.39 && avgY > 0.32 && avgY < 0.8) {
            return 'paint';
          }
        }

        switch (mtl) {
          case 'Body_Paint':
            return 'paint';
          case 'Glass':
            return 'glass';
          case 'Chrome':
            return 'chrome';
          case 'Headlight':
            return 'headlight';
          case 'SignalLight':
            return avgX >= 0 ? 'signalLightL' : 'signalLightR';
          case 'Taillight':
            if (Math.abs(avgX) < 0.34) return 'darkTrim';
            return avgX >= 0 ? 'taillightL' : 'taillightR';
          case 'Brake':
            return 'brake';
          case 'Leather':
            return 'leather';
          default:
            return 'darkTrim';
        }
      },
    });
    cobra = createHighPolyCar(parsed, {
      paintColor: 0xffffff,
      paintMap: cobraPaintTex,
      paintMask: cobraReflectMaskTex,
      paintMode: 3, // Locks twin Wimbledon white racing stripes while Royal Blue body changes color
      paintRoughness: 0.13,
      paintMetalness: 0.78,
      paintClearcoat: 1.0,
      leatherColor: 0x3b2214, // Rich dark saddle leather (never washed-out cream)
      glassColor: 0x0c1822,
      glassOpacity: 0.42,
      rimColor: 0xd8dee6,
      hoodBounds: { minZ: 0.25, maxY: 0.99, minY: 0.50, maxAbsX: 0.96, minNormalY: 0.06 },
      shared,
    });
  }

  // 6) Car 7: Audi R8 V10 — Suzuka Metallic Silver + Exposed Carbon Sideblades + Clear Optical Lenses + Red Calipers
  let audiR8: HighPolyCarAssets | null = null;
  if (r8Text) {
    const parsed = parseHighPolyObj(r8Text, {
      url: '/new-cars/c-3/r8.obj',
      scale: 0.00102,
      centerX: 0,
      minY: 0,
      centerZ: 0,
      boxUvPaint: true,
      wheelObjects: [],
      spatialWheels: {
        corners: [
          { name: 'FL', xMin: 580, xMax: 1020, zMin: 800, zMax: 1620, steerable: true },
          { name: 'FR', xMin: -1020, xMax: -580, zMin: 800, zMax: 1620, steerable: true },
          { name: 'RL', xMin: 580, xMax: 1020, zMin: -1820, zMax: -1020, steerable: false },
          { name: 'RR', xMin: -1020, xMax: -580, zMin: -1820, zMax: -1020, steerable: false },
        ],
        isCenterRef: (obj) => obj === 'tyre' || obj === 'rims 1',
        mapWheelFace: (obj, _mtl, _avgX, avgY, avgZ, center) => {
          if (obj === 'tyre') return 'tire';
          if (obj === 'rims 1') return 'rim';
          const rDist = Math.hypot(avgY - center[1], avgZ - center[2]);
          if (rDist > 212) return null; // Keep stationary fender liners on body!
          if (obj === 'metal 1') return 'caliper'; // Red performance brake calipers (non-spinning)
          if (obj === 'metal 2' || obj === 'chrome') return 'wheelBrake'; // Ventilated rotors, hats & lug hubs
          if (obj === 'Aluminium 1' || obj === 'Aluminum 2') return 'rim';
          return null;
        },
      },
      mapFaceBucket: (obj, mtl, avgX, _avgY, avgZ, _isWheel) => {
        switch (obj) {
          case 'body color':
            return 'paint';
          case 'black matt':
            return 'carbon'; // Carbon fiber sideblades, front splitter & rear diffuser
          case 'black gloss':
          case 'trim':
            return 'glossBlack';
          case 'glass window':
            return 'glass';
          case 'glass lamp':
            return 'clearGlass';
          case 'glass projector':
          case 'light':
            return 'headlight';
          case 'tail light red 1':
            if (avgZ > -1000 || Math.abs(avgX) < 340) return 'brakeLamp';
            return avgX >= 0 ? 'taillightL' : 'taillightR';
          case 'tail light red 3':
            if (mtl.includes('Carbon Fiber')) return 'glossBlack';
            if (Math.abs(avgX) < 340) return 'brakeLamp';
            return avgX >= 0 ? 'taillightL' : 'taillightR';
          case 'tail light red 2':
            return 'glossBlack';
          case 'logo red':
            return 'brakeLamp';
          case 'chrome':
          case 'Aluminium 1':
          case 'Aluminum 2':
            return 'chrome';
          case 'interior 2':
            return 'leather';
          case 'interior 1':
          case 'interior roof':
          case 'grille':
          case 'metal 1':
          case 'metal 2':
          default:
            return 'darkTrim';
        }
      },
    });
    audiR8 = createHighPolyCar(parsed, {
      paintColor: 0xc8ced8, // Suzuka Metallic Silver
      paintRoughness: 0.14,
      paintMetalness: 0.80,
      paintClearcoat: 1.0,
      glassColor: 0x05080d,
      glassOpacity: 0.56,
      rimColor: 0x7c8490, // Titanium Forged R8 10-spoke Y-rims
      brakeColor: 0x8a919b,
      caliperColor: 0xc8121b,
      leatherColor: 0x73523a,
      groundLightFrontZ: 2.15,
      groundLightRearZ: -2.15,
      groundLightWidthScale: 0.98,
      hoodBounds: { minZ: 0.78, maxY: 0.86, minY: 0.52, maxAbsX: 0.88, minNormalY: 0.14 },
      underHoodBaffle: { halfW: 0.68, zMin: 0.68, zMax: 1.95, yBack: 0.76, yFront: 0.64 },
      shared,
    });
  }

  // 7) Car 8: Brabus G63 6x6 — Obsidian Metallic + Carbon Flares/Scoop + Procedural 6x6 Portal Wheels + Roof LED Bar
  let brabus6x6: HighPolyCarAssets | null = null;
  if (brabusText) {
    const S = 0.87;
    const CZ = -0.02;
    const wheelRadius = 0.460;
    const frontZ = (2.3835 - CZ) * S;
    const midZ = (-1.2530 - CZ) * S;
    const rearZ = (-2.4400 - CZ) * S;
    const procedural6x6 = buildBrabus6x6WheelSet([
      { name: 'FL', pivot: [0.932, wheelRadius, frontZ], sideSign: 1, steerable: true, outerRadius: wheelRadius, width: 0.30, rimRadius: 0.238, caliperAngleRad: Math.PI * 0.82 },
      { name: 'FR', pivot: [-0.932, wheelRadius, frontZ], sideSign: -1, steerable: true, outerRadius: wheelRadius, width: 0.30, rimRadius: 0.238, caliperAngleRad: Math.PI * 0.82 },
      { name: 'ML', pivot: [0.942, wheelRadius, midZ], sideSign: 1, steerable: false, outerRadius: wheelRadius, width: 0.30, rimRadius: 0.238, caliperAngleRad: Math.PI * 0.18 },
      { name: 'MR', pivot: [-0.942, wheelRadius, midZ], sideSign: -1, steerable: false, outerRadius: wheelRadius, width: 0.30, rimRadius: 0.238, caliperAngleRad: Math.PI * 0.18 },
      { name: 'RL', pivot: [0.942, wheelRadius, rearZ], sideSign: 1, steerable: false, outerRadius: wheelRadius, width: 0.30, rimRadius: 0.238, caliperAngleRad: Math.PI * 0.18 },
      { name: 'RR', pivot: [-0.942, wheelRadius, rearZ], sideSign: -1, steerable: false, outerRadius: wheelRadius, width: 0.30, rimRadius: 0.238, caliperAngleRad: Math.PI * 0.18 },
    ]);

    const parsed = parseHighPolyObj(brabusText, {
      url: '/new-cars/c-7/brabus g63 6x62.obj',
      scale: S,
      centerX: 0,
      minY: 0,
      centerZ: CZ,
      boxUvPaint: true,
      wheelObjects: [],
      proceduralWheels: procedural6x6.wheels,
      mapFaceBucket: (obj, mtl, avgX, _avgY, _avgZ, _isWheel) => {
        if (mtl === 'Material.010') return 'glass';

        if (obj === 'front_fender.001_Plane.005') {
          if (mtl === 'Material.001' || mtl === 'Material.002' || mtl === 'Material.004') return 'headlight';
          if (mtl === 'Material.003') return 'glossBlack';
          return 'carbon';
        }

        if (obj === 'front_shell_Plane') {
          if (mtl === 'Material') return 'paint';
          if (mtl === 'Material.002' || mtl === 'Material.004' || mtl === 'Material.022') return 'headlight';
          if (mtl === 'Material.001' || mtl === 'Material.003' || mtl === 'Material.007') return 'glossBlack';
          return 'darkTrim';
        }

        if (obj === 'Roof_Plane.011') {
          if (mtl === 'Material') return 'paint';
          if (mtl === 'Material.002' || mtl === 'Material.004') return avgX >= 0 ? 'signalLightL' : 'signalLightR';
          if (mtl === 'Material.001') return 'chrome';
          if (mtl === 'Material.005') return 'carbon';
          return 'darkTrim';
        }

        if (obj === 'SMirrors_Plane.030') {
          if (mtl === 'Material') return 'paint';
          if (mtl === 'Material.002') return avgX >= 0 ? 'signalLightL' : 'signalLightR';
          if (mtl === 'Material.001') return 'glass';
          return 'carbon';
        }

        if (obj === 'RLights_Plane.027') {
          if (mtl === 'Material.003') return 'glossBlack';
          if (mtl === 'Material.002') return avgX >= 0 ? 'signalLightL' : 'signalLightR';
          if (mtl === 'Material.015') return 'chrome';
          return avgX >= 0 ? 'taillightL' : 'taillightR';
        }

        if (obj === 'RBumper_Plane.008') {
          if (mtl === 'Material') return 'paint';
          if (mtl === 'Material.002' || mtl === 'Material.014') return 'brakeLamp';
          if (mtl === 'Material.001') return 'chrome';
          return 'darkTrim';
        }

        if (
          obj === 'Brabus_Logo_Plane.019' ||
          obj === 'BLogo2_Plane.023' ||
          obj === 'RLogo_Plane.044' ||
          obj === 'Silancers_Circle.001' ||
          obj === 'FBPlate_Plane.022' ||
          obj === 'FNet_Plane.017' ||
          obj === 'BezierCurve'
        ) {
          if (mtl === 'Material.001' || mtl === 'Material.011' || obj === 'BezierCurve' || obj === 'FBPlate_Plane.022' || obj === 'FNet_Plane.017' || obj === 'RLogo_Plane.044') {
            return 'chrome';
          }
          return 'glossBlack';
        }

        if (obj === 'CSprings_Circle.003') return 'brake'; // Metallic springs; anodized gloss comes from caliper/brake
        if (obj === 'front_fender_Plane.004' && mtl === 'Material.006') return 'chrome';
        if (obj === 'FBNet_Plane.043') return 'glossBlack';
        if (obj === 'Axels_Cylinder.001' || obj === 'VFloor_Plane.020') return 'darkTrim';

        if (mtl === 'Material') return 'paint';
        if (mtl === 'Material.005') return 'carbon';
        if (mtl === 'Material.001' || mtl === 'Material.011') return 'chrome';
        if (mtl === 'Material.007' || mtl === 'Material.003') return 'glossBlack';
        return 'darkTrim';
      },
    });
    brabus6x6 = createHighPolyCar(parsed, {
      paintColor: 0x14161a, // Brabus Obsidian Metallic Black
      paintRoughness: 0.14,
      paintMetalness: 0.78,
      paintClearcoat: 1.0,
      glassColor: 0x04070c,
      glassOpacity: 0.58,
      rimColor: 0x262a30, // Forged Satin Black Brabus Monoblock-Y Spokes
      brakeColor: 0x8c929a,
      caliperColor: 0xd0161f,
      groundLightFrontZ: 2.80,
      groundLightRearZ: -2.90,
      groundLightWidthScale: 1.08,
      hoodBounds: { minZ: 1.38, maxY: 1.62, minY: 1.25, maxAbsX: 0.90, minNormalY: 0.14 },
      underHoodBaffle: { halfW: 0.72, zMin: 1.20, zMax: 2.55, yBack: 1.44, yFront: 1.38 },
      shared,
    });
  }

  const cars: (HighPolyCarAssets | null)[] = [benz300, benz560, mustang, jeep, cobra, audiR8, brabus6x6];
  const firstCar = cars.find((c): c is HighPolyCarAssets => c !== null);
  for (const car of cars) {
    if (car) car.applyAnisotropy = (aniso: number) => shared.applyAnisotropy(aniso);
  }
  if (firstCar) {
    const origDispose = firstCar.dispose;
    firstCar.dispose = () => {
      origDispose();
      shared.dispose();
    };
  }
  return cars;
}
