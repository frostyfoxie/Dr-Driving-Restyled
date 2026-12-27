import * as THREE from 'three';
import { loadImage } from './assetLoader';
import { attachEnvPbrShader, createEnvGlobalUniforms, EnvGlobalUniforms } from './envPbrShader';

type Vec3 = [number, number, number];
type Vec2 = [number, number];

export type RoofKind = 'clay' | 'slate' | 'metal';

interface FacadeDef {
  id: string;
  albedo: string;
  normal: string;
  ao: string;
  roughness: string;
  displacement: string;
  storeys: 1 | 2 | 3;
  /** Natural width / height ratio of the source texture */
  aspect: number;
  sideColor: string;
  normalStrength: number;
  /** CPU-baked edge-pinned vertex relief (meters, safe with shadow maps) */
  reliefMeters: number;
  /** True for roughness_*.png assets that were exported inverted (walls black, glass white) */
  roughnessInverted: boolean;
  roughMin: number;
  roughMax: number;
  roof: RoofKind;
  roofPitch: number;
  /** Optional subtle ground-floor-only warm night emissive */
  nightGlow?: boolean;
}

/**
 * Exact 1-to-1 matched PBR facade sets from /public/new/
 * (verified by aspect ratio + Sobel gradient, luminance, and histogram checks).
 */
export const FACADE_DEFS: FacadeDef[] = [
  {
    id: 'cafe',
    albedo: '/new/albedo_a1a7e9b3.png',
    normal: '/new/normal_f5dea06f.png',
    ao: '/new/ao_a068b1df.png',
    roughness: '/new/roughness_16ea1d52.png',
    displacement: '/new/displacement_16ea1d52.png',
    storeys: 1,
    aspect: 1024 / 576,
    sideColor: '#b56858',
    normalStrength: 1.15,
    reliefMeters: 0.09,
    roughnessInverted: false,
    roughMin: 0.68,
    roughMax: 0.92,
    roof: 'clay',
    roofPitch: 1.75,
    nightGlow: true,
  },
  {
    id: 'sage_villa',
    albedo: '/new/albedo_bd19892e.png',
    normal: '/new/normal_cfe1142a.png',
    ao: '/new/ao_50c08032.png',
    roughness: '/new/roughness_72569743.png',
    displacement: '/new/displacement_72569743.png',
    storeys: 2,
    aspect: 1024 / 768,
    sideColor: '#9cad9a',
    normalStrength: 1.15,
    reliefMeters: 0.10,
    roughnessInverted: false,
    roughMin: 0.70,
    roughMax: 0.93,
    roof: 'clay',
    roofPitch: 2.1,
  },
  {
    id: 'palazzo',
    albedo: '/new/albedo_8bbc7696.png',
    normal: '/new/normal_da8fc9f0.png',
    ao: '/new/ao_4156b33c.png',
    roughness: '/new/roughness_9dde8ace.png',
    displacement: '/new/displacement_9dde8ace.png',
    storeys: 2,
    aspect: 1024 / 576,
    sideColor: '#cfc8b8',
    normalStrength: 1.2,
    reliefMeters: 0.10,
    roughnessInverted: false,
    roughMin: 0.68,
    roughMax: 0.92,
    roof: 'slate',
    roofPitch: 2.0,
    nightGlow: true,
  },
  {
    id: 'alimentari',
    albedo: '/new/albedo_38113d3f.png',
    normal: '/new/normal_754e7c2d.png',
    ao: '/new/ao_c534688c.png',
    roughness: '/new/roughness_dcfa676c.png',
    displacement: '/new/displacement_9b8a4dde.png',
    storeys: 3,
    aspect: 1024 / 768,
    sideColor: '#9cb3a6',
    normalStrength: 1.2,
    reliefMeters: 0.10,
    roughnessInverted: true,
    roughMin: 0.62,
    roughMax: 0.94,
    roof: 'slate',
    roofPitch: 2.3,
  },
  {
    id: 'ochre',
    albedo: '/new/albedo_586737ea.png',
    normal: '/new/normal_86c28a6f.png',
    ao: '/new/ao_c7fe4f3a.png',
    roughness: '/new/roughness_33f0563f.png',
    displacement: '/new/displacement_65756345.png',
    storeys: 3,
    aspect: 1024 / 768,
    sideColor: '#d1aa78',
    normalStrength: 1.2,
    reliefMeters: 0.10,
    roughnessInverted: true,
    roughMin: 0.62,
    roughMax: 0.94,
    roof: 'metal',
    roofPitch: 2.2,
  },
  {
    id: 'enoteca',
    albedo: '/new/albedo_4b8f3ba8.png',
    normal: '/new/normal_258d8645.png',
    ao: '/new/ao_8751ce65.png',
    roughness: '/new/roughness_ae60d8c8.png',
    displacement: '/new/displacement_ae60d8c8.png',
    storeys: 3,
    aspect: 1024 / 768,
    sideColor: '#ab9178',
    normalStrength: 1.25,
    reliefMeters: 0.11,
    roughnessInverted: false,
    roughMin: 0.70,
    roughMax: 0.93,
    roof: 'clay',
    roofPitch: 2.35,
  },
  {
    id: 'cream_stone',
    albedo: '/new/albedo_a9a2e39a.png',
    normal: '/new/normal_4823ac3d.png',
    ao: '/new/ao_4ba89aaf.png',
    roughness: '/new/roughness_39d23591.png',
    displacement: '/new/displacement_60c96efb.png',
    storeys: 3,
    aspect: 1024 / 768,
    sideColor: '#dcd2bc',
    normalStrength: 1.2,
    reliefMeters: 0.10,
    roughnessInverted: true,
    roughMin: 0.62,
    roughMax: 0.94,
    roof: 'metal',
    roofPitch: 2.25,
    nightGlow: true,
  },
  {
    id: 'libreria',
    albedo: '/new/albedo_6a7e8017.png',
    normal: '/new/normal_9b9e00a7.png',
    ao: '/new/ao_a8b548cb.png',
    roughness: '/new/roughness_626c0ced.png',
    displacement: '/new/displacement_626c0ced.png',
    storeys: 3,
    aspect: 1024 / 576,
    sideColor: '#9bb5aa',
    normalStrength: 1.2,
    reliefMeters: 0.10,
    roughnessInverted: false,
    roughMin: 0.68,
    roughMax: 0.92,
    roof: 'slate',
    roofPitch: 2.2,
    nightGlow: true,
  },
  {
    id: 'polizia',
    albedo: '/new/albedo_e09c480a.png',
    normal: '/new/normal_7f3b894c.png',
    ao: '/new/ao_290cad58.png',
    roughness: '/new/roughness_29b3a8a5.png',
    displacement: '/new/displacement_1e0ff5cc.png',
    storeys: 3,
    aspect: 1024 / 576,
    sideColor: '#c2796a',
    normalStrength: 1.2,
    reliefMeters: 0.10,
    roughnessInverted: true,
    roughMin: 0.62,
    roughMax: 0.94,
    roof: 'clay',
    roofPitch: 2.25,
  },
  {
    id: 'colonnade',
    albedo: '/new/albedo_4014628e.png',
    normal: '/new/normal_7e2360c2.png',
    ao: '/new/ao_9df4938d.png',
    roughness: '/new/roughness_c51c2edb.png',
    displacement: '/new/displacement_c51c2edb.png',
    storeys: 3,
    aspect: 768 / 1024,
    sideColor: '#dfd7ca',
    normalStrength: 1.25,
    reliefMeters: 0.11,
    roughnessInverted: false,
    roughMin: 0.66,
    roughMax: 0.92,
    roof: 'slate',
    roofPitch: 2.15,
  },
  {
    id: 'ornate_hall',
    albedo: '/new/albedo_04d022ef.png',
    normal: '/new/normal_370ed0a0.png',
    ao: '/new/ao_e0dd38a4.png',
    roughness: '/new/roughness_715912d6.png',
    displacement: '/new/displacement_715912d6.png',
    storeys: 3,
    aspect: 768 / 1024,
    sideColor: '#d4c5af',
    normalStrength: 1.25,
    reliefMeters: 0.11,
    roughnessInverted: false,
    roughMin: 0.66,
    roughMax: 0.92,
    roof: 'clay',
    roofPitch: 2.25,
  },
];

const ROOF_DEFS: Record<
  RoofKind,
  {
    albedo: string;
    normal: string;
    ao: string;
    roughness?: string;
    scalarRoughness: number;
    metalness: number;
    isDirectXNormal: boolean;
    normalStrength: number;
    tileMeters: number;
    liftDarkAlbedo?: boolean;
  }
> = {
  clay: {
    albedo: '/new/clay-shingles1_albedo_8081292a.png',
    normal: '/new/clay-shingles1_normal-ogl_33850986.png',
    ao: '/new/clay-shingles1_ao_b3675efd.png',
    scalarRoughness: 0.74,
    metalness: 0.02,
    isDirectXNormal: false,
    normalStrength: 1.35,
    tileMeters: 3.6,
  },
  slate: {
    albedo: '/new/tapered-asphalt-shingle_albedo_538c6e2f.png',
    normal: '/new/tapered-asphalt-shingle_normal-dx_436639d4.png',
    ao: '/new/tapered-asphalt-shingle_ao_7289d22f.png',
    roughness: '/new/tapered-asphalt-shingle_roughness_606fd2d0.png',
    scalarRoughness: 1.0,
    metalness: 0.02,
    isDirectXNormal: true,
    normalStrength: 1.2,
    tileMeters: 3.4,
    liftDarkAlbedo: true,
  },
  metal: {
    albedo: '/new/metal-roof_albedo_f91a1edd.png',
    normal: '/new/metal-roof_normal-ogl_a3509d18.png',
    ao: '/new/metal-roof_ao_f3566f5b.png',
    scalarRoughness: 0.40,
    metalness: 0.52,
    isDirectXNormal: false,
    normalStrength: 1.2,
    tileMeters: 3.8,
  },
};

const COLOSSEUM_FLOOR_DEF = {
  albedo: '/new/albedo_ccfb0ae0.png',
  normal: '/new/normal_b5beecc8.png',
  ao: '/new/ao_9992dc45.png',
  roughness: '/new/roughness_95948d6e.png',
  tileMeters: 6.5,
};

interface MeshBuf {
  pos: number[];
  norm: number[];
  uv: number[];
  col?: number[];
}

interface HeightSampler {
  w: number;
  h: number;
  data: Float32Array;
}

function makeBuf(withColor = false): MeshBuf {
  return {
    pos: [],
    norm: [],
    uv: [],
    ...(withColor ? { col: [] } : {}),
  };
}

function pushVertex(
  buf: MeshBuf,
  p: Vec3,
  n: Vec3,
  uv: Vec2,
  color?: [number, number, number]
): void {
  buf.pos.push(p[0], p[1], p[2]);
  buf.norm.push(n[0], n[1], n[2]);
  buf.uv.push(uv[0], uv[1]);
  if (buf.col && color) buf.col.push(color[0], color[1], color[2]);
}

function ensureCCW(a: Vec3, b: Vec3, c: Vec3, outN: Vec3): boolean {
  const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
  const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
  const nx = e1y * e2z - e1z * e2y;
  const ny = e1z * e2x - e1x * e2z;
  const nz = e1x * e2y - e1y * e2x;
  return nx * outN[0] + ny * outN[1] + nz * outN[2] >= 0;
}

function pushQuad(
  buf: MeshBuf,
  a: Vec3,
  b: Vec3,
  c: Vec3,
  d: Vec3,
  ua: Vec2,
  ub: Vec2,
  uc: Vec2,
  ud: Vec2,
  normal: Vec3,
  color?: [number, number, number]
): void {
  const ccw = ensureCCW(a, b, d, normal);
  if (ccw) {
    pushVertex(buf, a, normal, ua, color);
    pushVertex(buf, b, normal, ub, color);
    pushVertex(buf, c, normal, uc, color);
    pushVertex(buf, a, normal, ua, color);
    pushVertex(buf, c, normal, uc, color);
    pushVertex(buf, d, normal, ud, color);
  } else {
    pushVertex(buf, a, normal, ua, color);
    pushVertex(buf, d, normal, ud, color);
    pushVertex(buf, c, normal, uc, color);
    pushVertex(buf, a, normal, ua, color);
    pushVertex(buf, c, normal, uc, color);
    pushVertex(buf, b, normal, ub, color);
  }
}

function sampleHeightBilinear(s: HeightSampler, u: number, v: number): number {
  const fx = Math.max(0, Math.min(1, u)) * (s.w - 1);
  // Textures use flipY = true, so UV v=1 maps to canvas row y=0 (top of image)
  const fy = Math.max(0, Math.min(1, 1 - v)) * (s.h - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(s.w - 1, x0 + 1);
  const y1 = Math.min(s.h - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const a = s.data[y0 * s.w + x0];
  const b = s.data[y0 * s.w + x1];
  const c = s.data[y1 * s.w + x0];
  const d = s.data[y1 * s.w + x1];
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

/**
 * Adds a subdivided rectangular facade with CPU-baked edge-pinned 3D vertex relief
 * directly into vertex positions. Because there is no GPU displacementMap shader
 * override, MeshDepthMaterial shadow maps match the rendered 3D geometry 100%,
 * preventing self-shadowing black walls while preserving watertight corners.
 */
function pushSubdividedFacade(
  buf: MeshBuf,
  bl: Vec3,
  br: Vec3,
  tr: Vec3,
  tl: Vec3,
  normal: Vec3,
  segU: number,
  segV: number,
  sampler: HeightSampler | undefined,
  reliefMeters: number
): void {
  const smoothstep = (e0: number, e1: number, x: number): number => {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };
  const pinAt = (u: number, v: number): number =>
    smoothstep(0.0, 0.08, u) *
    smoothstep(1.0, 0.92, u) *
    smoothstep(0.0, 0.07, v) *
    smoothstep(1.0, 0.92, v);

  const posAt = (u: number, v: number): Vec3 => {
    const bx = bl[0] + (br[0] - bl[0]) * u;
    const by = bl[1] + (br[1] - bl[1]) * u;
    const bz = bl[2] + (br[2] - bl[2]) * u;
    const tx = tl[0] + (tr[0] - tl[0]) * u;
    const ty = tl[1] + (tr[1] - tl[1]) * u;
    const tz = tl[2] + (tr[2] - tl[2]) * u;
    let x = bx + (tx - bx) * v;
    let y = by + (ty - by) * v;
    let z = bz + (tz - bz) * v;
    if (sampler && reliefMeters > 0) {
      const h = sampleHeightBilinear(sampler, u, v);
      // Keep relief strictly >= 0 outward so facades can never recess behind adjacent edges/shadows
      const off = Math.max(0.0, Math.min(0.11, (h + 0.28) * reliefMeters)) * pinAt(u, v);
      x += normal[0] * off;
      y += normal[1] * off;
      z += normal[2] * off;
    }
    return [x, y, z];
  };

  for (let iv = 0; iv < segV; iv++) {
    const v0 = iv / segV;
    const v1 = (iv + 1) / segV;
    for (let iu = 0; iu < segU; iu++) {
      const u0 = iu / segU;
      const u1 = (iu + 1) / segU;
      const p00 = posAt(u0, v0);
      const p10 = posAt(u1, v0);
      const p11 = posAt(u1, v1);
      const p01 = posAt(u0, v1);
      pushQuad(
        buf,
        p00, p10, p11, p01,
        [u0, v0], [u1, v0], [u1, v1], [u0, v1],
        normal
      );
    }
  }
}

function finalizeGeometry(buf: MeshBuf): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(buf.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(buf.norm, 3));
  const uvAttr = new THREE.Float32BufferAttribute(buf.uv, 2);
  geo.setAttribute('uv', uvAttr);
  // Three.js r151+ reads aoMap from `uv1`
  geo.setAttribute('uv1', new THREE.Float32BufferAttribute(buf.uv.slice(), 2));
  if (buf.col) {
    geo.setAttribute('color', new THREE.Float32BufferAttribute(buf.col, 3));
  }
  geo.computeBoundingSphere();
  return geo;
}

function hexToRgb(hex: string): [number, number, number] {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}

function makeTextureFromSource(
  source: HTMLImageElement | HTMLCanvasElement,
  isColor: boolean,
  repeat: boolean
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

/**
 * Calibrates raw/inverted/height-packed roughness maps into physically believable
 * PBR roughness ranges so stucco walls stay matte instead of mirror-black.
 */
function buildCalibratedRoughnessTexture(
  img: HTMLImageElement,
  inverted: boolean,
  minR: number,
  maxR: number,
  repeat: boolean
): THREE.Texture {
  const w = Math.min(512, img.naturalWidth || img.width || 256);
  const h = Math.min(512, img.naturalHeight || img.height || 256);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0, w, h);
  const id = ctx.getImageData(0, 0, w, h);
  const d = id.data;
  const span = maxR - minR;
  for (let i = 0; i < d.length; i += 4) {
    let v = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / 255;
    if (inverted) v = 1.0 - v;
    const r = Math.max(0, Math.min(255, Math.round((minR + v * span) * 255)));
    d[i] = r;
    d[i + 1] = r;
    d[i + 2] = r;
    d[i + 3] = 255;
  }
  ctx.putImageData(id, 0, 0);
  return makeTextureFromSource(c, false, repeat);
}

/**
 * Slightly lifts dark charcoal asphalt shingle albedo so roof texture detail stays
 * legible in sunset/shadow lighting instead of crushing to pure black.
 */
function buildLiftedAlbedoTexture(
  img: HTMLImageElement,
  gamma: number,
  repeat: boolean
): THREE.Texture {
  const w = Math.min(1024, img.naturalWidth || img.width || 512);
  const h = Math.min(1024, img.naturalHeight || img.height || 512);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0, w, h);
  const id = ctx.getImageData(0, 0, w, h);
  const d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = Math.min(255, Math.round(Math.pow(d[i] / 255, gamma) * 255));
    d[i + 1] = Math.min(255, Math.round(Math.pow(d[i + 1] / 255, gamma) * 255));
    d[i + 2] = Math.min(255, Math.round(Math.pow(d[i + 2] / 255, gamma) * 255));
  }
  ctx.putImageData(id, 0, 0);
  return makeTextureFromSource(c, true, repeat);
}

/**
 * Builds a small centered CPU height sampler from a facade displacement PNG.
 */
function buildHeightSampler(img: HTMLImageElement): HeightSampler {
  const w = 64;
  const aspect = (img.naturalWidth || 64) / Math.max(1, img.naturalHeight || 64);
  const h = Math.max(32, Math.min(96, Math.round(w / aspect)));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const lum = new Float32Array(w * h);
  let sum = 0;
  let minV = 1;
  let maxV = 0;
  for (let i = 0; i < w * h; i++) {
    const v = (d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114) / 255;
    lum[i] = v;
    sum += v;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const mean = sum / (w * h);
  const norm = Math.max(0.25, maxV - minV);
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    out[i] = Math.max(-0.5, Math.min(0.5, (lum[i] - mean) / norm));
  }
  return { w, h, data: out };
}

// Exact verified normalized window-pane rects [x0, y0, x1, y1] (image top-left origin 0..1)
// ONLY assigned to facades with clean unobstructed glass windows; stone arcades, shuttered & rough brick
// facades stay 100% pure unlit PBR so they never get blotchy emissive artifacts.
type WinRect = readonly [number, number, number, number, boolean?]; // optional archTop flag

const VERIFIED_FACADE_WINDOWS: Record<string, readonly WinRect[]> = {
  cafe: [
    [0.095, 0.43, 0.215, 0.80, true],
    [0.238, 0.43, 0.352, 0.80, true],
    [0.422, 0.44, 0.578, 0.72, true],
    [0.648, 0.43, 0.762, 0.80, true],
    [0.785, 0.43, 0.905, 0.80, true],
  ],
  libreria: [
    // Ground-floor warm wood-paneled bookstore windows
    [0.065, 0.75, 0.178, 0.95, true],
    [0.252, 0.75, 0.365, 0.95, true],
    [0.442, 0.75, 0.558, 0.95, true],
    [0.635, 0.75, 0.748, 0.95, true],
    [0.822, 0.75, 0.935, 0.95, true],
    // Floor 2 windows
    [0.100, 0.42, 0.150, 0.60],
    [0.287, 0.42, 0.337, 0.60],
    [0.475, 0.42, 0.525, 0.60],
    [0.663, 0.42, 0.713, 0.60],
    [0.850, 0.42, 0.900, 0.60],
    // Floor 3 windows
    [0.102, 0.12, 0.148, 0.26],
    [0.289, 0.12, 0.335, 0.26],
    [0.477, 0.12, 0.523, 0.26],
    [0.665, 0.12, 0.711, 0.26],
    [0.852, 0.12, 0.898, 0.26],
  ],
  cream_stone: [
    // Floor 4
    [0.106, 0.075, 0.158, 0.215],
    [0.291, 0.075, 0.343, 0.215],
    [0.474, 0.075, 0.526, 0.215],
    [0.657, 0.075, 0.709, 0.215],
    [0.839, 0.075, 0.891, 0.215],
    // Floor 3
    [0.106, 0.330, 0.158, 0.465],
    [0.291, 0.330, 0.343, 0.465],
    [0.474, 0.330, 0.526, 0.465],
    [0.657, 0.330, 0.709, 0.465],
    [0.839, 0.330, 0.891, 0.465],
    // Floor 2
    [0.106, 0.555, 0.158, 0.685],
    [0.291, 0.555, 0.343, 0.685],
    [0.474, 0.555, 0.526, 0.685],
    [0.657, 0.555, 0.709, 0.685],
    [0.839, 0.555, 0.891, 0.685],
    // Ground-floor shopfront & side window
    [0.055, 0.795, 0.125, 0.920],
    [0.285, 0.795, 0.365, 0.920],
    [0.435, 0.795, 0.545, 0.920],
    [0.828, 0.785, 0.888, 0.920],
  ],
  palazzo: [
    // Upper recessed windows
    [0.088, 0.295, 0.144, 0.465],
    [0.280, 0.295, 0.336, 0.465],
    [0.472, 0.295, 0.528, 0.465],
    [0.664, 0.295, 0.720, 0.465],
    [0.856, 0.295, 0.912, 0.465],
    // Ground-floor arched barred windows
    [0.083, 0.680, 0.147, 0.875, true],
    [0.276, 0.680, 0.340, 0.875, true],
    [0.660, 0.680, 0.724, 0.875, true],
    [0.853, 0.680, 0.917, 0.875, true],
  ],
};

/**
 * Generates surgical window-only night emissive + glossy glass roughness maps strictly for the
 * 4 facades verified to have clean unobstructed glass windows (cafe, libreria, cream_stone, palazzo).
 * Walls remain 100% RGB(0,0,0) unlit & matte (0.80–0.96); ~40% of panes stay dark (except cozy ground-floor cafe/bookshop bays).
 */
function buildVerifiedWindowNightMaps(
  facadeId: string,
  albedoImg: HTMLImageElement,
  roughImg: HTMLImageElement,
  roughnessInverted: boolean,
  roughMin: number,
  roughMax: number,
  facadeSeed: number
): { emissiveMap: THREE.Texture; roughnessMap: THREE.Texture } {
  const rects = VERIFIED_FACADE_WINDOWS[facadeId] || [];
  const maxDim = 512;
  const srcW = albedoImg.naturalWidth || albedoImg.width || 512;
  const srcH = albedoImg.naturalHeight || albedoImg.height || 512;
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const w = Math.max(32, Math.round(srcW * scale));
  const h = Math.max(32, Math.round(srcH * scale));

  const readPixels = (img: HTMLImageElement) => {
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const cx = cv.getContext('2d')!;
    cx.drawImage(img, 0, 0, w, h);
    return cx.getImageData(0, 0, w, h).data;
  };

  const alb = readPixels(albedoImg);
  const rgh = readPixels(roughImg);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const oCtx = outCanvas.getContext('2d')!;
  const outImg = oCtx.createImageData(w, h);
  const out = outImg.data;

  const rCanvas = document.createElement('canvas');
  rCanvas.width = w;
  rCanvas.height = h;
  const rCtx = rCanvas.getContext('2d')!;
  const rOutImg = rCtx.createImageData(w, h);
  const rOut = rOutImg.data;

  const hash = (idx: number) => {
    const n = Math.sin((idx + 1 + facadeSeed * 17.3) * 127.1 + facadeSeed * 311.7) * 43758.5453;
    return n - Math.floor(n);
  };

  const wallMin = Math.max(0.78, roughMin);
  const wallMax = Math.max(wallMin + 0.06, Math.min(0.96, roughMax));

  // Default every pixel to pure matte wall + zero emission
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    let rv = (rgh[o] * 0.299 + rgh[o + 1] * 0.587 + rgh[o + 2] * 0.114) / 255;
    if (roughnessInverted) rv = 1.0 - rv;
    const rByte = Math.max(198, Math.min(248, Math.round((wallMin + rv * (wallMax - wallMin)) * 255)));
    rOut[o] = rByte;
    rOut[o + 1] = rByte;
    rOut[o + 2] = rByte;
    rOut[o + 3] = 255;
    out[o] = 0;
    out[o + 1] = 0;
    out[o + 2] = 0;
    out[o + 3] = 255;
  }

  // Paint ONLY verified window-pane rects (glossy glass on ALL panes; ~40% dark, rest soft inhabited glow)
  for (let ri = 0; ri < rects.length; ri++) {
    const [fx0, fy0, fx1, fy1, archTop] = rects[ri];
    const px0 = Math.max(0, Math.floor(fx0 * w));
    const px1 = Math.min(w - 1, Math.ceil(fx1 * w));
    const py0 = Math.max(0, Math.floor(fy0 * h));
    const py1 = Math.min(h - 1, Math.ceil(fy1 * h));
    const rw = Math.max(1, px1 - px0);
    const rh = Math.max(1, py1 - py0);

    const roomRnd = hash(ri * 3 + 1);
    const isCafeOrShop = (facadeId === 'cafe') || (facadeId === 'libreria' && fy0 > 0.7);
    const occupied = isCafeOrShop ? roomRnd > 0.10 : roomRnd > 0.40;
    const colorPick = hash(ri * 5 + 11);
    const brightVar = hash(ri * 7 + 23);

    let tR = 1.0;
    let tG = 0.84;
    let tB = 0.56;
    let roomGain = isCafeOrShop ? 0.62 + brightVar * 0.28 : 0.48 + brightVar * 0.36;
    let isTv = false;

    if (!isCafeOrShop) {
      if (colorPick < 0.48) {
        // Soft tungsten yellow
        tR = 1.0; tG = 0.84; tB = 0.54;
      } else if (colorPick < 0.86) {
        // Warm orange
        tR = 1.0; tG = 0.62; tB = 0.30;
        roomGain *= 0.92;
      } else {
        // Subtle cool blue TV-screen glow
        tR = 0.56; tG = 0.74; tB = 1.0;
        roomGain = 0.36 + brightVar * 0.22;
        isTv = true;
      }
    }

    const glassByte = Math.round((0.80 + hash(ri + 41) * 0.10) * 255);
    const curtainPhase = hash(ri * 11 + 7) * Math.PI * 2;

    for (let y = py0; y <= py1; y++) {
      const ly = (y - py0) / rh;
      for (let x = px0; x <= px1; x++) {
        const lx = (x - px0) / rw;
        // Soft arch trim at top if window has an arched frame
        if (archTop && ly < 0.26) {
          const dx = (lx - 0.5) * 2.0;
          const dy = (0.26 - ly) / 0.26;
          if (dx * dx + dy * dy > 1.0) continue;
        }
        // Subtle feather right along inner frame edges so glow tucks behind stone/wood mullions
        const eX = Math.min(1, lx / 0.12, (1 - lx) / 0.12);
        const eY = Math.min(1, ly / 0.10, (1 - ly) / 0.10);
        const m = Math.max(0, Math.min(1, eX * eY));
        if (m <= 0.02) continue;

        const i = y * w + x;
        const o = i * 4;
        // Keep window panes matte (no heavy reflections) while preserving interior emissive glow
        const blendR = Math.round(rOut[o] * (1 - m) + glassByte * m);
        rOut[o] = blendR;
        rOut[o + 1] = blendR;
        rOut[o + 2] = blendR;

        if (!occupied) continue;

        // Subtle curtain pleats + vertical interior shade + lifted original albedo wood/curtain detail
        const pleat = 0.88 + 0.12 * Math.sin(lx * Math.PI * 10 + curtainPhase);
        const sideFade = 1.0 - Math.pow(Math.abs(lx - 0.5) * 2.0, 2.4) * 0.28;
        const topShade = 0.72 + 0.28 * Math.min(1, Math.max(0, (ly - 0.06) / 0.52));
        const tvFalloff = isTv ? 0.65 + 0.35 * (1 - Math.min(1, Math.hypot(lx - 0.5, ly - 0.6) * 1.4)) : 1.0;

        const r = alb[o] / 255;
        const g = alb[o + 1] / 255;
        const b = alb[o + 2] / 255;
        const sceneR = Math.pow(Math.max(0.08, r), 0.72);
        const sceneG = Math.pow(Math.max(0.07, g), 0.72);
        const sceneB = Math.pow(Math.max(0.06, b), 0.72);

        const mod = roomGain * pleat * sideFade * topShade * tvFalloff * m;
        out[o] = Math.min(255, Math.round((sceneR * 0.78 + 0.22) * tR * mod * 255));
        out[o + 1] = Math.min(255, Math.round((sceneG * 0.76 + 0.20) * tG * mod * 255));
        out[o + 2] = Math.min(255, Math.round((sceneB * 0.72 + 0.16) * tB * mod * 255));
      }
    }
  }

  oCtx.putImageData(outImg, 0, 0);
  rCtx.putImageData(rOutImg, 0, 0);
  return {
    emissiveMap: makeTextureFromSource(outCanvas, true, false),
    roughnessMap: makeTextureFromSource(rCanvas, false, false),
  };
}

function createSideWallTextures(): {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const S = 256;
  const col = document.createElement('canvas');
  const nrm = document.createElement('canvas');
  const rgh = document.createElement('canvas');
  for (const c of [col, nrm, rgh]) {
    c.width = S;
    c.height = S;
  }
  const cCtx = col.getContext('2d')!;
  const nCtx = nrm.getContext('2d')!;
  const rCtx = rgh.getContext('2d')!;
  const cImg = cCtx.createImageData(S, S);
  const nImg = nCtx.createImageData(S, S);
  const rImg = rCtx.createImageData(S, S);
  const h = new Float32Array(S * S);

  const hash = (x: number, y: number) => {
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      const g = (hash(x, y) - 0.5) * 0.12;
      const b = (hash(Math.floor(x / 8), Math.floor(y / 8)) - 0.5) * 0.08;
      const course = (y % 32) < 2 ? -0.10 : 0;
      const v = Math.max(0.68, Math.min(1.0, 0.92 + g * 0.45 + b * 0.35 + course * 0.35));
      h[y * S + x] = 0.5 + g * 0.3 + b * 0.25 + course;
      const val = Math.round(v * 255);
      cImg.data[i] = val;
      cImg.data[i + 1] = val;
      cImg.data[i + 2] = Math.round(val * 0.97);
      cImg.data[i + 3] = 255;
      const rv = Math.round(Math.max(0.76, Math.min(0.95, 0.87 + g * 0.25)) * 255);
      rImg.data[i] = rv;
      rImg.data[i + 1] = rv;
      rImg.data[i + 2] = rv;
      rImg.data[i + 3] = 255;
    }
  }
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      const dx = (h[y * S + ((x + 1) % S)] - h[y * S + ((x - 1 + S) % S)]) * 1.9;
      const dy = (h[((y + 1) % S) * S + x] - h[((y - 1 + S) % S) * S + x]) * 1.9;
      const inv = 1 / Math.hypot(dx, dy, 1);
      nImg.data[i] = Math.round(((-dx * inv) * 0.5 + 0.5) * 255);
      nImg.data[i + 1] = Math.round(((-dy * inv) * 0.5 + 0.5) * 255);
      nImg.data[i + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      nImg.data[i + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const mk = (canvas: HTMLCanvasElement, isColor: boolean) => {
    const t = new THREE.CanvasTexture(canvas);
    t.flipY = true;
    t.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  };
  return {
    map: mk(col, true),
    normalMap: mk(nrm, false),
    roughnessMap: mk(rgh, false),
  };
}

interface HousePlacement {
  facadeId: string;
  /** Front-left corner in local quadrant coords (u, v) where u,v >= 0 map to |x|>=12.8, |z|>=12.8 */
  u0: number;
  v0: number;
  /** Front-right corner */
  u1: number;
  v1: number;
  /** House height (matches 1, 2, or 3 storeys!) */
  height: number;
  /** Building depth into the block */
  depth: number;
  /** Roof pitch override */
  roofPitch?: number;
  /** Optional roof kind override */
  roof?: RoofKind;
  /** When true, the street-facing side wall at u=0 is also textured as a full PBR facade */
  wrapCornerZ?: boolean;
}

type QuadrantKind = 'tightA' | 'tightB' | 'piazzaA' | 'piazzaB' | 'courtyard';

const BASE_Y = 0.130;
const QUAD_START = 12.8; // Leaves a ~2.2m Colosseum marble promenade inside the 10.58m short wall
const FLOOR_START = 10.56; // Strictly outside the road (10.00) and curb (10.00..10.56)
const QUAD_END = 70.0;

/**
 * 5 quadrant archetypes so corner piazzas are varied/random instead of appearing at every corner:
 * - tightA / tightB: buildings wrap right up to the square street corner (u=0, v=0) with dual facades
 * - piazzaA / piazzaB: angled chamfer opening onto a triangular Colosseum marble corner piazza
 * - courtyard: tight corner plus a recessed mid-block marble pocket courtyard
 * Every row spans flush to 57.2m (12.8 + 57.2 = 70.0m tile boundary).
 */
function getQuadrantPlacements(kind: QuadrantKind): HousePlacement[] {
  switch (kind) {
    case 'tightA':
      return [
        // Square corner wrap building: Ochre plaster (H=9.6, W=12.8, D=12.4 -> ~4:3 on BOTH streets!)
        { facadeId: 'ochre', u0: 0.0, v0: 0.0, u1: 12.8, v1: 0.0, height: 9.6, depth: 12.4, roof: 'metal', roofPitch: 2.25, wrapCornerZ: true },
        // X-street row (u: 12.8 -> 57.2 = 8.5 + 10.8 + 14.0 + 11.1 = 44.4m)
        { facadeId: 'cafe', u0: 12.8, v0: 0.0, u1: 21.3, v1: 0.0, height: 4.8, depth: 11.0, roof: 'clay', roofPitch: 1.75 },
        { facadeId: 'sage_villa', u0: 21.3, v0: 0.0, u1: 32.1, v1: 0.0, height: 8.1, depth: 11.8, roof: 'clay', roofPitch: 2.15 },
        { facadeId: 'alimentari', u0: 32.1, v0: 0.0, u1: 46.1, v1: 0.0, height: 10.5, depth: 12.6, roof: 'slate', roofPitch: 2.3 },
        { facadeId: 'colonnade', u0: 46.1, v0: 0.0, u1: 57.2, v1: 0.0, height: 12.0, depth: 12.6, roof: 'slate', roofPitch: 2.25 },
        // Z-street row (v: 12.4 -> 57.2 = 15.5 + 14.9 + 14.4 = 44.8m)
        { facadeId: 'enoteca', u0: 0.0, v0: 57.2, u1: 0.0, v1: 42.8, height: 10.8, depth: 12.6, roof: 'clay', roofPitch: 2.35 },
        { facadeId: 'palazzo', u0: 0.0, v0: 42.8, u1: 0.0, v1: 27.9, height: 8.4, depth: 12.0, roof: 'slate', roofPitch: 2.05 },
        { facadeId: 'cream_stone', u0: 0.0, v0: 27.9, u1: 0.0, v1: 12.4, height: 11.2, depth: 12.6, roof: 'metal', roofPitch: 2.3 },
      ];

    case 'tightB':
      return [
        // Square corner wrap building: Cream Parisian stone (H=10.2, W=13.6, D=12.8 -> ~4:3 on BOTH streets!)
        { facadeId: 'cream_stone', u0: 0.0, v0: 0.0, u1: 13.6, v1: 0.0, height: 10.2, depth: 12.8, roof: 'metal', roofPitch: 2.3, wrapCornerZ: true },
        // X-street row (u: 13.6 -> 57.2 = 14.6 + 9.4 + 8.7 + 10.9 = 43.6m)
        { facadeId: 'palazzo', u0: 13.6, v0: 0.0, u1: 28.2, v1: 0.0, height: 8.2, depth: 12.0, roof: 'slate', roofPitch: 2.05 },
        { facadeId: 'ornate_hall', u0: 28.2, v0: 0.0, u1: 37.6, v1: 0.0, height: 12.2, depth: 12.8, roof: 'clay', roofPitch: 2.35 },
        { facadeId: 'cafe', u0: 37.6, v0: 0.0, u1: 46.3, v1: 0.0, height: 4.9, depth: 11.0, roof: 'clay', roofPitch: 1.8 },
        { facadeId: 'sage_villa', u0: 46.3, v0: 0.0, u1: 57.2, v1: 0.0, height: 8.2, depth: 11.8, roof: 'clay', roofPitch: 2.15 },
        // Z-street row (v: 12.8 -> 57.2 = 17.4 + 13.6 + 13.4 = 44.4m)
        { facadeId: 'libreria', u0: 0.0, v0: 57.2, u1: 0.0, v1: 39.8, height: 9.8, depth: 12.4, roof: 'slate', roofPitch: 2.25 },
        { facadeId: 'enoteca', u0: 0.0, v0: 39.8, u1: 0.0, v1: 26.2, height: 10.2, depth: 12.6, roof: 'clay', roofPitch: 2.3 },
        { facadeId: 'alimentari', u0: 0.0, v0: 26.2, u1: 0.0, v1: 12.8, height: 10.0, depth: 12.6, roof: 'slate', roofPitch: 2.25 },
      ];

    case 'courtyard':
      return [
        // Square corner wrap building: Sage green villa (2-storey!)
        { facadeId: 'sage_villa', u0: 0.0, v0: 0.0, u1: 11.2, v1: 0.0, height: 8.1, depth: 10.8, roof: 'clay', roofPitch: 2.1, wrapCornerZ: true },
        // X-street row with open marble pocket courtyard at u: 26.0 -> 34.4
        { facadeId: 'palazzo', u0: 11.2, v0: 0.0, u1: 26.0, v1: 0.0, height: 8.4, depth: 12.0, roof: 'slate', roofPitch: 2.05 },
        { facadeId: 'colonnade', u0: 26.0, v0: 11.8, u1: 34.4, v1: 11.8, height: 11.2, depth: 10.5, roof: 'slate', roofPitch: 2.2 },
        { facadeId: 'ochre', u0: 34.4, v0: 0.0, u1: 47.4, v1: 0.0, height: 9.6, depth: 12.2, roof: 'metal', roofPitch: 2.2 },
        { facadeId: 'cafe', u0: 47.4, v0: 0.0, u1: 57.2, v1: 0.0, height: 5.2, depth: 11.2, roof: 'clay', roofPitch: 1.8 },
        // Z-street row (v: 10.8 -> 57.2 = 17.0 + 14.0 + 15.4 = 46.4m)
        { facadeId: 'polizia', u0: 0.0, v0: 57.2, u1: 0.0, v1: 40.2, height: 9.6, depth: 12.4, roof: 'clay', roofPitch: 2.25 },
        { facadeId: 'alimentari', u0: 0.0, v0: 40.2, u1: 0.0, v1: 26.2, height: 10.4, depth: 12.6, roof: 'slate', roofPitch: 2.3 },
        { facadeId: 'enoteca', u0: 0.0, v0: 26.2, u1: 0.0, v1: 10.8, height: 10.8, depth: 12.6, roof: 'clay', roofPitch: 2.35 },
      ];

    case 'piazzaA':
      return [
        // Angled corner building facing the Colosseum marble mosaic piazza (16.97m wide = 16:9 @ H=9.5m)
        { facadeId: 'libreria', u0: 0.0, v0: 12.0, u1: 12.0, v1: 0.0, height: 9.5, depth: 12.5, roof: 'slate', roofPitch: 2.3 },
        // X-street row (u: 12.0 -> 57.2 = 8.2 + 10.4 + 14.4 + 12.2 = 45.2m)
        { facadeId: 'cafe', u0: 12.0, v0: 0.0, u1: 20.2, v1: 0.0, height: 4.6, depth: 11.2, roof: 'clay', roofPitch: 1.75 },
        { facadeId: 'sage_villa', u0: 20.2, v0: 0.0, u1: 30.6, v1: 0.0, height: 7.8, depth: 12.0, roof: 'clay', roofPitch: 2.15 },
        { facadeId: 'alimentari', u0: 30.6, v0: 0.0, u1: 45.0, v1: 0.0, height: 10.8, depth: 12.8, roof: 'slate', roofPitch: 2.35 },
        { facadeId: 'ochre', u0: 45.0, v0: 0.0, u1: 57.2, v1: 0.0, height: 9.15, depth: 12.2, roof: 'metal', roofPitch: 2.2 },
        // Z-street row (v: 12.0 -> 57.2 = 14.9 + 14.9 + 15.4 = 45.2m)
        { facadeId: 'enoteca', u0: 0.0, v0: 57.2, u1: 0.0, v1: 42.3, height: 11.1, depth: 12.6, roof: 'clay', roofPitch: 2.4 },
        { facadeId: 'palazzo', u0: 0.0, v0: 42.3, u1: 0.0, v1: 27.4, height: 8.4, depth: 12.2, roof: 'slate', roofPitch: 2.05 },
        { facadeId: 'cream_stone', u0: 0.0, v0: 27.4, u1: 0.0, v1: 12.0, height: 11.5, depth: 12.8, roof: 'metal', roofPitch: 2.3 },
      ];

    case 'piazzaB':
      return [
        // Angled corner building: Terracotta Polizia (16.97m wide = 16:9 @ H=9.5m)
        { facadeId: 'polizia', u0: 0.0, v0: 12.0, u1: 12.0, v1: 0.0, height: 9.5, depth: 12.5, roof: 'clay', roofPitch: 2.3 },
        // X-street row (u: 12.0 -> 57.2 = 17.4 + 9.3 + 9.3 + 9.2 = 45.2m)
        { facadeId: 'libreria', u0: 12.0, v0: 0.0, u1: 29.4, v1: 0.0, height: 9.8, depth: 12.4, roof: 'slate', roofPitch: 2.25 },
        { facadeId: 'ornate_hall', u0: 29.4, v0: 0.0, u1: 38.7, v1: 0.0, height: 12.4, depth: 13.0, roof: 'clay', roofPitch: 2.35 },
        { facadeId: 'colonnade', u0: 38.7, v0: 0.0, u1: 48.0, v1: 0.0, height: 12.4, depth: 13.0, roof: 'slate', roofPitch: 2.25 },
        { facadeId: 'cafe', u0: 48.0, v0: 0.0, u1: 57.2, v1: 0.0, height: 5.15, depth: 11.2, roof: 'metal', roofPitch: 1.85 },
        // Z-street row (v: 12.0 -> 57.2 = 15.3 + 15.2 + 14.7 = 45.2m)
        { facadeId: 'palazzo', u0: 0.0, v0: 57.2, u1: 0.0, v1: 41.9, height: 8.6, depth: 12.2, roof: 'slate', roofPitch: 2.1 },
        { facadeId: 'cream_stone', u0: 0.0, v0: 41.9, u1: 0.0, v1: 26.7, height: 11.4, depth: 12.8, roof: 'metal', roofPitch: 2.3 },
        { facadeId: 'enoteca', u0: 0.0, v0: 26.7, u1: 0.0, v1: 12.0, height: 11.0, depth: 12.6, roof: 'clay', roofPitch: 2.35 },
      ];
  }
}

/**
 * 4 asymmetric tile variants mixing tight corners, pocket courtyards, and corner piazzas.
 * Combined with deterministic 90° rotations per tile in SceneRenderer, intersections feel organic.
 */
const TILE_VARIANT_QUADRANTS: [QuadrantKind, QuadrantKind, QuadrantKind, QuadrantKind][] = [
  // Variant 0: All tight corners + 1 mid-block marble pocket courtyard (no corner piazzas)
  ['tightA', 'tightB', 'courtyard', 'tightA'],
  // Variant 1: 1 corner piazza + 2 tight corners + 1 courtyard
  ['piazzaA', 'tightA', 'tightB', 'courtyard'],
  // Variant 2: 1 corner piazza + 2 tight corners + 1 courtyard (mirrored mix)
  ['tightB', 'piazzaB', 'courtyard', 'tightA'],
  // Variant 3: 2 diagonal corner piazzas + 2 tight corners
  ['piazzaA', 'tightB', 'tightA', 'piazzaB'],
];

export interface DistrictBatch {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  materialMirror: THREE.MeshStandardMaterial;
  castShadow: boolean;
  receiveShadow: boolean;
}

export interface RomanDistrictAssets {
  envGlobals: EnvGlobalUniforms;
  floorBatch: DistrictBatch;
  variants: DistrictBatch[][];
  applyAnisotropy: (maxAnisotropy: number) => void;
  setNightEmissive: (strength: number) => void;
  setCameraOcclusion: (
    active: boolean,
    camPos?: [number, number, number],
    targetPos?: [number, number, number]
  ) => void;
  dispose: () => void;
}

function buildDistrictGeometries(
  quadKinds: [QuadrantKind, QuadrantKind, QuadrantKind, QuadrantKind],
  facadeMap: Map<string, FacadeDef>,
  samplers: Map<string, HeightSampler>,
  facadeMats: Map<string, THREE.MeshStandardMaterial>,
  facadeMatsMirror: Map<string, THREE.MeshStandardMaterial>,
  roofMats: Record<RoofKind, THREE.MeshStandardMaterial>,
  roofMatsMirror: Record<RoofKind, THREE.MeshStandardMaterial>,
  sideMat: THREE.MeshStandardMaterial,
  sideMatMirror: THREE.MeshStandardMaterial
): DistrictBatch[] {
  const facadeBufs = new Map<string, MeshBuf>();
  const roofBufs: Record<RoofKind, MeshBuf> = {
    clay: makeBuf(false),
    slate: makeBuf(false),
    metal: makeBuf(false),
  };
  const sideBuf = makeBuf(true);

  const eaveOverhang = 0.56;
  const corniceH = 0.24;
  const signs: [number, number][] = [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ];

  for (let qi = 0; qi < 4; qi++) {
    const [sx, sz] = signs[qi];
    const placements = getQuadrantPlacements(quadKinds[qi]);

    for (const p of placements) {
      const def = facadeMap.get(p.facadeId)!;
      const sampler = samplers.get(def.id);
      let fBuf = facadeBufs.get(def.id);
      if (!fBuf) {
        fBuf = makeBuf(false);
        facadeBufs.set(def.id, fBuf);
      }

      // Convert quadrant coords (u,v) -> world tile coords (x, z)
      const ax = sx * (QUAD_START + p.u0);
      const az = sz * (QUAD_START + p.v0);
      const bx = sx * (QUAD_START + p.u1);
      const bz = sz * (QUAD_START + p.v1);

      const txRaw = bx - ax;
      const tzRaw = bz - az;
      const width = Math.hypot(txRaw, tzRaw);
      const tx = txRaw / width;
      const tz = tzRaw / width;

      // Outward normal pointing toward intersection / road center
      let nx = -tz;
      let nz = tx;
      const midX = (ax + bx) * 0.5;
      const midZ = (az + bz) * 0.5;
      if (nx * -midX + nz * -midZ < 0) {
        nx = -nx;
        nz = -nz;
      }

      // Standard right-handed basis looking at the facade from the street: cross(u, up) = outward normal
      const rx = nz;
      const rz = -nx;
      const flipLR = rx * tx + rz * tz < 0;
      const lx = flipLR ? bx : ax;
      const lz = flipLR ? bz : az;
      const rxp = flipLR ? ax : bx;
      const rzp = flipLR ? az : bz;
      const ux = (rxp - lx) / width;
      const uz = (rzp - lz) / width;

      const y0 = BASE_Y;
      const y1 = BASE_Y + p.height;
      const backX = -nx * p.depth;
      const backZ = -nz * p.depth;

      const bl: Vec3 = [lx, y0, lz];
      const br: Vec3 = [rxp, y0, rzp];
      const tr: Vec3 = [rxp, y1, rzp];
      const tl: Vec3 = [lx, y1, lz];

      const blB: Vec3 = [lx + backX, y0, lz + backZ];
      const brB: Vec3 = [rxp + backX, y0, rzp + backZ];
      const trB: Vec3 = [rxp + backX, y1, rzp + backZ];
      const tlB: Vec3 = [lx + backX, y1, lz + backZ];

      // 1. Subdivided front facade with CPU-baked edge-pinned 3D relief
      const segU = Math.max(6, Math.round(width / 1.6));
      const segV = Math.max(4, def.storeys * 3);
      pushSubdividedFacade(fBuf, bl, br, tr, tl, [nx, 0, nz], segU, segV, sampler, def.reliefMeters);

      // 2. Side walls, rear wall, and cornice soffit
      const wallRgb = hexToRgb(def.sideColor);
      const trimRgb: [number, number, number] = [wallRgb[0] * 0.84, wallRgb[1] * 0.82, wallRgb[2] * 0.78];
      const sideU = p.depth / 4.2;
      const wallV = p.height / 4.2;

      const leftIsCorner = Boolean(p.wrapCornerZ) && Math.abs(lx) < Math.abs(rxp);
      const rightIsCorner = Boolean(p.wrapCornerZ) && Math.abs(rxp) < Math.abs(lx);

      if (leftIsCorner) {
        const sideSegU = Math.max(6, Math.round(p.depth / 1.6));
        pushSubdividedFacade(fBuf, blB, bl, tl, tlB, [-ux, 0, -uz], sideSegU, segV, sampler, def.reliefMeters);
      } else {
        pushQuad(sideBuf, blB, bl, tl, tlB, [0, 0], [sideU, 0], [sideU, wallV], [0, wallV], [-ux, 0, -uz], wallRgb);
      }

      if (rightIsCorner) {
        const sideSegU = Math.max(6, Math.round(p.depth / 1.6));
        pushSubdividedFacade(fBuf, br, brB, trB, tr, [ux, 0, uz], sideSegU, segV, sampler, def.reliefMeters);
      } else {
        pushQuad(sideBuf, br, brB, trB, tr, [0, 0], [sideU, 0], [sideU, wallV], [0, wallV], [ux, 0, uz], wallRgb);
      }

      // Back wall
      pushQuad(sideBuf, brB, blB, tlB, trB, [0, 0], [width / 4.2, 0], [width / 4.2, wallV], [0, wallV], [-nx, 0, -nz], wallRgb);

      // Projecting cornice/soffit overhang under eaves (flush on attached sides, overhanging on street corners!)
      const ovF = eaveOverhang;
      const ovL = leftIsCorner ? eaveOverhang : 0.0;
      const ovR = rightIsCorner ? eaveOverhang : 0.0;
      const fL: Vec3 = [lx + nx * ovF - ux * ovL, y1, lz + nz * ovF - uz * ovL];
      const fR: Vec3 = [rxp + nx * ovF + ux * ovR, y1, rzp + nz * ovF + uz * ovR];
      const bL: Vec3 = [lx + backX - nx * ovF - ux * ovL, y1, lz + backZ - nz * ovF - uz * ovL];
      const bR: Vec3 = [rxp + backX - nx * ovF + ux * ovR, y1, rzp + backZ - nz * ovF + uz * ovR];

      // Front soffit underside + fascia board
      pushQuad(sideBuf, fL, fR, tr, tl, [0, 0], [width / 4, 0], [width / 4, 0.2], [0, 0.2], [0, -1, 0], trimRgb);
      pushQuad(
        sideBuf,
        fL,
        fR,
        [fR[0], y1 + corniceH, fR[2]],
        [fL[0], y1 + corniceH, fL[2]],
        [0, 0],
        [width / 4, 0],
        [width / 4, 0.2],
        [0, 0.2],
        [nx, 0, nz],
        trimRgb
      );
      if (leftIsCorner) {
        pushQuad(sideBuf, bL, fL, tl, tlB, [0, 0], [p.depth / 4, 0], [p.depth / 4, 0.2], [0, 0.2], [0, -1, 0], trimRgb);
        pushQuad(
          sideBuf,
          bL,
          fL,
          [fL[0], y1 + corniceH, fL[2]],
          [bL[0], y1 + corniceH, bL[2]],
          [0, 0],
          [p.depth / 4, 0],
          [p.depth / 4, 0.2],
          [0, 0.2],
          [-ux, 0, -uz],
          trimRgb
        );
      }
      if (rightIsCorner) {
        pushQuad(sideBuf, fR, bR, trB, tr, [0, 0], [p.depth / 4, 0], [p.depth / 4, 0.2], [0, 0.2], [0, -1, 0], trimRgb);
        pushQuad(
          sideBuf,
          fR,
          bR,
          [bR[0], y1 + corniceH, bR[2]],
          [fR[0], y1 + corniceH, fR[2]],
          [0, 0],
          [p.depth / 4, 0],
          [p.depth / 4, 0.2],
          [0, 0.2],
          [ux, 0, uz],
          trimRgb
        );
      }

      // 3. Pitched hipped roof with authentic PBR roof textures
      const roofKind = p.roof ?? def.roof;
      const rDef = ROOF_DEFS[roofKind];
      const rBuf = roofBufs[roofKind];
      const pitch = p.roofPitch ?? def.roofPitch;
      const eaveY = y1 + corniceH;
      const ridgeY = eaveY + pitch;
      const hipInset = Math.min(width * 0.22, p.depth * 0.35);
      const ridgeHalfDepth = p.depth * 0.5;
      const rL: Vec3 = [
        lx - nx * ridgeHalfDepth + ux * hipInset,
        ridgeY,
        lz - nz * ridgeHalfDepth + uz * hipInset,
      ];
      const rR: Vec3 = [
        rxp - nx * ridgeHalfDepth - ux * hipInset,
        ridgeY,
        rzp - nz * ridgeHalfDepth - uz * hipInset,
      ];

      const rfL: Vec3 = [fL[0], eaveY, fL[2]];
      const rfR: Vec3 = [fR[0], eaveY, fR[2]];
      const rbL: Vec3 = [bL[0], eaveY, bL[2]];
      const rbR: Vec3 = [bR[0], eaveY, bR[2]];

      const slopeLen = Math.hypot(ridgeHalfDepth + ovF, pitch);
      const tileM = rDef.tileMeters;
      const ru = (width + ovL + ovR) / tileM;
      const rv = slopeLen / tileM;
      const insetUL = (hipInset + ovL) / tileM;
      const insetUR = (hipInset + ovR) / tileM;

      const fnLen = Math.hypot(pitch, ridgeHalfDepth + ovF);
      const fSlopeN: Vec3 = [
        (nx * pitch) / fnLen,
        (ridgeHalfDepth + ovF) / fnLen,
        (nz * pitch) / fnLen,
      ];
      const bSlopeN: Vec3 = [-fSlopeN[0], fSlopeN[1], -fSlopeN[2]];
      const lSlopeLen = Math.hypot(pitch, hipInset + ovL);
      const lSlopeN: Vec3 = [
        (-ux * pitch) / lSlopeLen,
        (hipInset + ovL) / lSlopeLen,
        (-uz * pitch) / lSlopeLen,
      ];
      const rSlopeLen = Math.hypot(pitch, hipInset + ovR);
      const rSlopeN: Vec3 = [
        (ux * pitch) / rSlopeLen,
        (hipInset + ovR) / rSlopeLen,
        (uz * pitch) / rSlopeLen,
      ];

      // Front & back roof slopes
      pushQuad(rBuf, rfL, rfR, rR, rL, [0, 0], [ru, 0], [ru - insetUR, rv], [insetUL, rv], fSlopeN);
      pushQuad(rBuf, rbR, rbL, rL, rR, [0, 0], [ru, 0], [ru - insetUL, rv], [insetUR, rv], bSlopeN);

      // Left & right hipped triangles
      const hipRun = (p.depth + ovF * 2) / tileM;
      const hipSlopeL = Math.hypot(hipInset + ovL, pitch) / tileM;
      const hipSlopeR = Math.hypot(hipInset + ovR, pitch) / tileM;
      if (ensureCCW(rbL, rfL, rL, lSlopeN)) {
        pushVertex(rBuf, rbL, lSlopeN, [0, 0]);
        pushVertex(rBuf, rfL, lSlopeN, [hipRun, 0]);
        pushVertex(rBuf, rL, lSlopeN, [hipRun * 0.5, hipSlopeL]);
      } else {
        pushVertex(rBuf, rfL, lSlopeN, [hipRun, 0]);
        pushVertex(rBuf, rbL, lSlopeN, [0, 0]);
        pushVertex(rBuf, rL, lSlopeN, [hipRun * 0.5, hipSlopeL]);
      }
      if (ensureCCW(rfR, rbR, rR, rSlopeN)) {
        pushVertex(rBuf, rfR, rSlopeN, [0, 0]);
        pushVertex(rBuf, rbR, rSlopeN, [hipRun, 0]);
        pushVertex(rBuf, rR, rSlopeN, [hipRun * 0.5, hipSlopeR]);
      } else {
        pushVertex(rBuf, rbR, rSlopeN, [hipRun, 0]);
        pushVertex(rBuf, rfR, rSlopeN, [0, 0]);
        pushVertex(rBuf, rR, rSlopeN, [hipRun * 0.5, hipSlopeR]);
      }
    }
  }

  const batches: DistrictBatch[] = [];
  for (const [id, buf] of facadeBufs) {
    if (buf.pos.length === 0) continue;
    batches.push({
      geometry: finalizeGeometry(buf),
      material: facadeMats.get(id)!,
      materialMirror: facadeMatsMirror.get(id)!,
      castShadow: true,
      receiveShadow: false,
    });
  }
  for (const rk of ['clay', 'slate', 'metal'] as RoofKind[]) {
    const buf = roofBufs[rk];
    if (buf.pos.length === 0) continue;
    batches.push({
      geometry: finalizeGeometry(buf),
      material: roofMats[rk],
      materialMirror: roofMatsMirror[rk],
      castShadow: true,
      receiveShadow: false,
    });
  }
  if (sideBuf.pos.length > 0) {
    batches.push({
      geometry: finalizeGeometry(sideBuf),
      material: sideMat,
      materialMirror: sideMatMirror,
      castShadow: true,
      receiveShadow: false,
    });
  }
  return batches;
}

/**
 * Builds the Colosseum Marble Mosaic PBR floor across all 4 building quadrants
 * strictly outside the Dr. Driving road & curb (`|x| >= 10.56 && |z| >= 10.56` to `±70.0`).
 */
function buildColosseumFloorGeometry(): THREE.BufferGeometry {
  const buf = makeBuf(false);
  const t = COLOSSEUM_FLOOR_DEF.tileMeters;
  const y = 0.128; // cleanly above road_road sidewalk corner (0.112), below house base (0.130)
  const span = QUAD_END - FLOOR_START;
  const uvSpan = span / t;

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x0 = Math.min(sx * FLOOR_START, sx * QUAD_END);
      const x1 = Math.max(sx * FLOOR_START, sx * QUAD_END);
      const z0 = Math.min(sz * FLOOR_START, sz * QUAD_END);
      const z1 = Math.max(sz * FLOOR_START, sz * QUAD_END);
      pushQuad(
        buf,
        [x0, y, z0],
        [x0, y, z1],
        [x1, y, z1],
        [x1, y, z0],
        [0, 0],
        [0, uvSpan],
        [uvSpan, uvSpan],
        [uvSpan, 0],
        [0, 1, 0]
      );
    }
  }
  return finalizeGeometry(buf);
}

interface OcclusionUniforms {
  uOccActive: { value: number };
  uOccCamPos: { value: THREE.Vector3 };
  uOccTargetPos: { value: THREE.Vector3 };
}

export async function loadRomanDistrict(
  onTick?: () => void
): Promise<RomanDistrictAssets> {
  const envGlobals = createEnvGlobalUniforms('sunset');
  const loadedTextures: THREE.Texture[] = [];
  const occUniforms: OcclusionUniforms = {
    uOccActive: { value: 0.0 },
    uOccCamPos: { value: new THREE.Vector3() },
    uOccTargetPos: { value: new THREE.Vector3() },
  };
  const trackImg = (url: string) =>
    loadImage(url).then((img) => {
      onTick?.();
      return img;
    });

  const facadeMap = new Map<string, FacadeDef>();
  const samplers = new Map<string, HeightSampler>();
  const facadeMats = new Map<string, THREE.MeshStandardMaterial>();
  const facadeMatsMirror = new Map<string, THREE.MeshStandardMaterial>();
  const emissiveMats: THREE.MeshStandardMaterial[] = [];

  // Load 11 facades (11 * 5 = 55 ticks)
  await Promise.all(
    FACADE_DEFS.map(async (def, fIdx) => {
      facadeMap.set(def.id, def);
      const [albedoImg, normalImg, aoImg, roughImg, dispImg] = await Promise.all([
        trackImg(def.albedo),
        trackImg(def.normal),
        trackImg(def.ao),
        trackImg(def.roughness),
        trackImg(def.displacement),
      ]);

      const map = makeTextureFromSource(albedoImg, true, false);
      const normalMap = makeTextureFromSource(normalImg, false, false);
      const aoMap = makeTextureFromSource(aoImg, false, false);
      const heightMap = makeTextureFromSource(dispImg, false, false);
      const hasVerifiedWindows = Boolean(def.nightGlow && VERIFIED_FACADE_WINDOWS[def.id]);
      let roughnessMap: THREE.Texture;
      let windowEmissiveMap: THREE.Texture | null = null;
      if (hasVerifiedWindows) {
        const maps = buildVerifiedWindowNightMaps(
          def.id,
          albedoImg,
          roughImg,
          def.roughnessInverted,
          def.roughMin,
          def.roughMax,
          fIdx + 1
        );
        windowEmissiveMap = maps.emissiveMap;
        roughnessMap = maps.roughnessMap;
        loadedTextures.push(map, normalMap, aoMap, heightMap, roughnessMap, windowEmissiveMap);
      } else {
        roughnessMap = buildCalibratedRoughnessTexture(
          roughImg,
          def.roughnessInverted,
          def.roughMin,
          def.roughMax,
          false
        );
        loadedTextures.push(map, normalMap, aoMap, heightMap, roughnessMap);
      }
      samplers.set(def.id, buildHeightSampler(dispImg));

      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map,
        normalMap,
        normalScale: new THREE.Vector2(def.normalStrength, def.normalStrength),
        aoMap,
        aoMapIntensity: 0.45,
        roughnessMap,
        roughness: 1.0,
        metalness: 0.0,
        envMapIntensity: 0.72,
        side: THREE.FrontSide,
        shadowSide: THREE.FrontSide,
        depthWrite: true,
        ...(windowEmissiveMap
          ? {
              emissive: new THREE.Color(0xffffff),
              emissiveMap: windowEmissiveMap,
              emissiveIntensity: 0.0,
            }
          : {}),
      });
      attachEnvPbrShader(mat, envGlobals, {
        cacheTag: hasVerifiedWindows ? 'roman-facade-glow' : 'roman-facade-pure',
        heightMap,
        enablePom: true,
        pomScale: 0.028,
        wrapUv: false,
        procRoughMin: 0.65,
        procRoughMax: 0.95,
        procRoughBlend: 0.72,
        cavityStrength: 0.52,
        bounceScale: 1.05,
        albedoMaxLuma: 0.75,
        shiftEmissiveUv: hasVerifiedWindows,
        occlusion: {
          uniforms: occUniforms,
          radiusCam: 6.8,
          radiusCar: 4.0,
          tMax: 0.90,
        },
      });
      if (hasVerifiedWindows) emissiveMats.push(mat);

      const matMirror = mat.clone();
      matMirror.side = THREE.DoubleSide;
      if (hasVerifiedWindows) emissiveMats.push(matMirror);

      facadeMats.set(def.id, mat);
      facadeMatsMirror.set(def.id, matMirror);
    })
  );

  // Load 3 PBR roof texture sets (clay 3 + slate 4 + metal 3 = 10 ticks)
  const roofMats = {} as Record<RoofKind, THREE.MeshStandardMaterial>;
  const roofMatsMirror = {} as Record<RoofKind, THREE.MeshStandardMaterial>;
  await Promise.all(
    (['clay', 'slate', 'metal'] as RoofKind[]).map(async (rk) => {
      const rDef = ROOF_DEFS[rk];
      const [albedoImg, normalImg, aoImg, roughImg] = await Promise.all([
        trackImg(rDef.albedo),
        trackImg(rDef.normal),
        trackImg(rDef.ao),
        rDef.roughness ? trackImg(rDef.roughness) : Promise.resolve(null),
      ]);

      const map = rDef.liftDarkAlbedo
        ? buildLiftedAlbedoTexture(albedoImg, 0.78, true)
        : makeTextureFromSource(albedoImg, true, true);
      const normalMap = makeTextureFromSource(normalImg, false, true);
      const aoMap = makeTextureFromSource(aoImg, false, true);
      const roughnessMap = roughImg
        ? buildCalibratedRoughnessTexture(roughImg, false, 0.70, 0.92, true)
        : null;
      loadedTextures.push(map, normalMap, aoMap);
      if (roughnessMap) loadedTextures.push(roughnessMap);

      const ny = rDef.isDirectXNormal ? -rDef.normalStrength : rDef.normalStrength;
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map,
        normalMap,
        normalScale: new THREE.Vector2(rDef.normalStrength, ny),
        aoMap,
        aoMapIntensity: 0.42,
        roughnessMap,
        roughness: rDef.scalarRoughness,
        metalness: rDef.metalness,
        envMapIntensity: rk === 'metal' ? 1.08 : 0.82,
        side: THREE.FrontSide,
        shadowSide: THREE.FrontSide,
        depthWrite: true,
      });
      attachEnvPbrShader(mat, envGlobals, {
        cacheTag: `roman-roof-${rk}`,
        wrapUv: true,
        procRoughMin: rk === 'metal' ? 0.38 : 0.65,
        procRoughMax: rk === 'metal' ? 0.68 : 0.95,
        procRoughBlend: rk === 'metal' ? 0.48 : 0.72,
        cavityStrength: 0.42,
        bounceScale: 0.90,
        albedoMaxLuma: 0.74,
        occlusion: {
          uniforms: occUniforms,
          radiusCam: 7.2,
          radiusCar: 4.6,
          tMax: 0.96,
        },
      });
      const matMirror = mat.clone();
      matMirror.side = THREE.DoubleSide;
      roofMats[rk] = mat;
      roofMatsMirror[rk] = matMirror;
    })
  );

  // Load Colosseum Marble Mosaic Floor PBR (4 ticks; total = 55 + 10 + 4 = 69)
  const [fAlbedoImg, fNormalImg, fAoImg, fRoughImg] = await Promise.all([
    trackImg(COLOSSEUM_FLOOR_DEF.albedo),
    trackImg(COLOSSEUM_FLOOR_DEF.normal),
    trackImg(COLOSSEUM_FLOOR_DEF.ao),
    trackImg(COLOSSEUM_FLOOR_DEF.roughness),
  ]);
  const fMap = makeTextureFromSource(fAlbedoImg, true, true);
  const fNormal = makeTextureFromSource(fNormalImg, false, true);
  const fAo = makeTextureFromSource(fAoImg, false, true);
  const fRough = buildCalibratedRoughnessTexture(fRoughImg, false, 0.36, 0.64, true);
  loadedTextures.push(fMap, fNormal, fAo, fRough);

  const floorMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: fMap,
    normalMap: fNormal,
    normalScale: new THREE.Vector2(1.05, 1.05),
    aoMap: fAo,
    aoMapIntensity: 0.55,
    roughnessMap: fRough,
    roughness: 1.0,
    metalness: 0.05,
    envMapIntensity: 0.94,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    side: THREE.FrontSide,
    shadowSide: THREE.FrontSide,
    depthWrite: true,
  });
  attachEnvPbrShader(floorMat, envGlobals, {
    cacheTag: 'roman-floor',
    wrapUv: true,
    procRoughMin: 0.38,
    procRoughMax: 0.70,
    procRoughBlend: 0.55,
    cavityStrength: 0.36,
    bounceScale: 0.85,
    albedoMaxLuma: 0.72,
  });
  const floorMatMirror = floorMat.clone();
  floorMatMirror.side = THREE.DoubleSide;

  // Vertex-tinted side/rear Roman stucco PBR material
  const sideTex = createSideWallTextures();
  loadedTextures.push(sideTex.map, sideTex.normalMap, sideTex.roughnessMap);
  const sideMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: sideTex.map,
    normalMap: sideTex.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: sideTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.0,
    vertexColors: true,
    envMapIntensity: 0.68,
    side: THREE.FrontSide,
    shadowSide: THREE.FrontSide,
    depthWrite: true,
  });
  attachEnvPbrShader(sideMat, envGlobals, {
    cacheTag: 'roman-side',
    wrapUv: true,
    procRoughMin: 0.68,
    procRoughMax: 0.95,
    procRoughBlend: 0.78,
    cavityStrength: 0.45,
    bounceScale: 1.08,
    albedoMaxLuma: 0.72,
    occlusion: {
      uniforms: occUniforms,
      radiusCam: 6.8,
      radiusCar: 4.0,
      tMax: 0.90,
    },
  });
  const sideMatMirror = sideMat.clone();
  sideMatMirror.side = THREE.DoubleSide;

  const floorBatch: DistrictBatch = {
    geometry: buildColosseumFloorGeometry(),
    material: floorMat,
    materialMirror: floorMatMirror,
    castShadow: false,
    receiveShadow: true,
  };

  const variants = TILE_VARIANT_QUADRANTS.map((quadKinds) =>
    buildDistrictGeometries(
      quadKinds,
      facadeMap,
      samplers,
      facadeMats,
      facadeMatsMirror,
      roofMats,
      roofMatsMirror,
      sideMat,
      sideMatMirror
    )
  );

  const applyAnisotropy = (maxAnisotropy: number) => {
    const aniso = Math.max(1, Math.min(8, maxAnisotropy));
    for (const t of loadedTextures) {
      t.anisotropy = aniso;
      t.needsUpdate = true;
    }
  };

  const setNightEmissive = (strength: number) => {
    const isNight = strength > 0.05;
    for (const m of emissiveMats) {
      m.emissiveIntensity = strength * 1.05;
      m.envMapIntensity = isNight ? 1.18 : 0.72;
    }
  };

  const dispose = () => {
    floorBatch.geometry.dispose();
    floorMat.dispose();
    floorMatMirror.dispose();
    for (const v of variants) {
      for (const b of v) b.geometry.dispose();
    }
    for (const m of facadeMats.values()) m.dispose();
    for (const m of facadeMatsMirror.values()) m.dispose();
    for (const rk of ['clay', 'slate', 'metal'] as RoofKind[]) {
      roofMats[rk].dispose();
      roofMatsMirror[rk].dispose();
    }
    sideMat.dispose();
    sideMatMirror.dispose();
    for (const t of loadedTextures) t.dispose();
  };

  const setCameraOcclusion = (
    active: boolean,
    camPos?: [number, number, number],
    targetPos?: [number, number, number]
  ) => {
    occUniforms.uOccActive.value = active ? 1.0 : 0.0;
    if (active && camPos && targetPos) {
      occUniforms.uOccCamPos.value.set(camPos[0], camPos[1], camPos[2]);
      occUniforms.uOccTargetPos.value.set(targetPos[0], targetPos[1], targetPos[2]);
    }
  };

  return {
    envGlobals,
    floorBatch,
    variants,
    applyAnisotropy,
    setNightEmissive,
    setCameraOcclusion,
    dispose,
  };
}
