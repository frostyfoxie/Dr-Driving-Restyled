/**
 * Converts the 7 high-poly car OBJ models into compact, indexed glTF 2.0 binary (.glb)
 * files with zero visible changes, preserving exact bucket assignments, wheel pivots,
 * normals, UVs, and light anchors.
 *
 * Also replaces the Brabus G63 6x6's excessively dense front/hood extruded wire grilles
 * (77,942 micro-triangles of 0.6–1.5mm wires) with exact-fit curved/planar lattice cards
 * (~22 triangles) mapped to crisp procedural diamond-mesh alpha-cutout textures.
 *
 * Usage: npx tsx scripts/convert-cars-to-glb.ts
 */

import fs from 'node:fs';
import path from 'node:path';

type BucketId =
  | 'paint'
  | 'secondary'
  | 'carbon'
  | 'glossBlack'
  | 'glass'
  | 'clearGlass'
  | 'chrome'
  | 'grilleChrome'
  | 'grilleBlack'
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

type WheelBucketKey = 'tire' | 'rim' | 'wheelChrome' | 'wheelBrake' | 'caliper';
type BodyBucketKey = Exclude<BucketId, WheelBucketKey | 'skip'>;

interface RawBuf {
  pos: number[];
  norm: number[];
  uv: number[];
}

interface IndexedMeshData {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint16Array | Uint32Array;
  posMin: [number, number, number];
  posMax: [number, number, number];
}

interface WheelDef {
  pivot: [number, number, number];
  steerable?: boolean;
  buckets: Partial<Record<WheelBucketKey, IndexedMeshData>>;
}

interface ParsedCarData {
  bodyBuckets: Partial<Record<BodyBucketKey, IndexedMeshData>>;
  lightAnchors: {
    tailL: [number, number, number] | null;
    tailR: [number, number, number] | null;
    sigL: [number, number, number] | null;
    sigR: [number, number, number] | null;
  };
  wheels: WheelDef[];
}

interface SpatialWheelCorner {
  name: string;
  xMin: number;
  xMax: number;
  zMin: number;
  zMax: number;
  steerable?: boolean;
}

interface CarParseConfig {
  scale: number;
  centerX: number;
  minY: number;
  centerZ: number;
  wheelObjects: string[];
  boxUvPaint?: boolean;
  smoothAutoNormals?: boolean;
  cobraTopUvHalfSpanX?: number;
  spatialWheels?: {
    corners: SpatialWheelCorner[];
    isCenterRef: (obj: string, mtl: string) => boolean;
    mapWheelFace: (
      obj: string,
      mtl: string,
      avgX: number,
      avgY: number,
      avgZ: number,
      center: [number, number, number]
    ) => WheelBucketKey | null;
  };
  skipObjects?: Set<string>;
  postBuildBody?: (
    bodyBufs: Partial<Record<BodyBucketKey, RawBuf>>,
    toWorld: (pt: [number, number, number]) => [number, number, number]
  ) => void;
  mapFaceBucket: (
    obj: string,
    mtl: string,
    avgX: number,
    avgY: number,
    avgZ: number,
    isWheel: boolean
  ) => BucketId;
}

function makeBuf(): RawBuf {
  return { pos: [], norm: [], uv: [] };
}

function parseIndex(tok: string, count: number): number {
  const i = parseInt(tok, 10) || 1;
  return i < 0 ? count + i : i - 1;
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

function quant(v: number, scale: number): number {
  return Math.round(v * scale);
}

/**
 * Deduplicates identical (position, normal, uv) vertices into an indexed buffer
 * to shrink GLB size dramatically and improve GPU post-transform vertex cache hit rate.
 */
function indexBuffer(buf: RawBuf): IndexedMeshData {
  const vertCount = buf.pos.length / 3;
  const map = new Map<string, number>();
  const outPos: number[] = [];
  const outNorm: number[] = [];
  const outUv: number[] = [];
  const outIdx: number[] = [];

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (let i = 0; i < vertCount; i++) {
    const px = buf.pos[i * 3];
    const py = buf.pos[i * 3 + 1];
    const pz = buf.pos[i * 3 + 2];
    const nx = buf.norm[i * 3];
    const ny = buf.norm[i * 3 + 1];
    const nz = buf.norm[i * 3 + 2];
    const u = buf.uv[i * 2];
    const v = buf.uv[i * 2 + 1];

    // Quantize to 0.01mm position / 0.001 normal / 0.0001 UV for safe lossless welding
    const key = `${quant(px, 1e5)},${quant(py, 1e5)},${quant(pz, 1e5)}|${quant(nx, 1e3)},${quant(ny, 1e3)},${quant(nz, 1e3)}|${quant(u, 1e4)},${quant(v, 1e4)}`;
    let idx = map.get(key);
    if (idx === undefined) {
      idx = outPos.length / 3;
      map.set(key, idx);
      outPos.push(px, py, pz);
      outNorm.push(nx, ny, nz);
      outUv.push(u, v);
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (pz < minZ) minZ = pz;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
      if (pz > maxZ) maxZ = pz;
    }
    outIdx.push(idx);
  }

  const uniqueCount = outPos.length / 3;
  const indices = uniqueCount <= 65534 ? new Uint16Array(outIdx) : new Uint32Array(outIdx);
  return {
    positions: new Float32Array(outPos),
    normals: new Float32Array(outNorm),
    uvs: new Float32Array(outUv),
    indices,
    posMin: [minX, minY, minZ],
    posMax: [maxX, maxY, maxZ],
  };
}

function pushQuad(
  buf: RawBuf,
  p0: [number, number, number],
  p1: [number, number, number],
  p2: [number, number, number],
  p3: [number, number, number],
  uv0: [number, number],
  uv1: [number, number],
  uv2: [number, number],
  uv3: [number, number]
): void {
  const ax = p1[0] - p0[0], ay = p1[1] - p0[1], az = p1[2] - p0[2];
  const bx = p2[0] - p0[0], by = p2[1] - p0[1], bz = p2[2] - p0[2];
  let nx = ay * bz - az * by;
  let ny = az * bx - ax * bz;
  let nz = ax * by - ay * bx;
  const l = Math.hypot(nx, ny, nz) || 1;
  nx /= l; ny /= l; nz /= l;

  const verts: [[number, number, number], [number, number]][] = [
    [p0, uv0], [p1, uv1], [p2, uv2],
    [p0, uv0], [p2, uv2], [p3, uv3],
  ];
  for (const [p, uv] of verts) {
    buf.pos.push(p[0], p[1], p[2]);
    buf.norm.push(nx, ny, nz);
    buf.uv.push(uv[0], uv[1]);
  }
}

function addBrabusGrilleCards(
  bodyBufs: Partial<Record<BodyBucketKey, RawBuf>>,
  toWorld: (pt: [number, number, number]) => [number, number, number]
): void {
  // Original wire diamond pitch in raw model meters (~0.022m wide x ~0.013m tall)
  const tileW = 0.044;
  const tileH = 0.026;

  // 1. Main upper chrome grille (FNet_Plane.017: 33,436 tris -> 2 tris)
  const chromeGrille = bodyBufs.grilleChrome ?? (bodyBufs.grilleChrome = makeBuf());
  {
    const x0 = -0.501, x1 = 0.501, y0 = 1.194, y1 = 1.477, z = 3.194;
    const uSpan = (x1 - x0) / tileW;
    const vSpan = (y1 - y0) / tileH;
    pushQuad(
      chromeGrille,
      toWorld([x0, y0, z]), toWorld([x1, y0, z]),
      toWorld([x1, y1, z]), toWorld([x0, y1, z]),
      [0, 0], [uSpan, 0], [uSpan, vSpan], [0, vSpan]
    );
  }

  // 2. Hood vent grille (HNet_Plane.045: 4,346 tris -> 2 tris)
  const blackGrille = bodyBufs.grilleBlack ?? (bodyBufs.grilleBlack = makeBuf());
  {
    const x0 = -0.236, x1 = 0.237, y0 = 1.679, y1 = 1.755, z = 2.879;
    const uSpan = (x1 - x0) / tileW;
    const vSpan = (y1 - y0) / tileH;
    pushQuad(
      blackGrille,
      toWorld([x0, y0, z]), toWorld([x1, y0, z]),
      toWorld([x1, y1, z]), toWorld([x0, y1, z]),
      [0, 0], [uSpan, 0], [uSpan, vSpan], [0, vSpan]
    );
  }

  // 3. Front bumper lower intakes (FBNet_Plane.043: 40,160 tris -> 18 tris curved exact-fit strips)
  const addCurvedStrip = (ptsXZ: [number, number][], y0: number, y1: number) => {
    let uAccum = 0;
    const vSpan = (y1 - y0) / tileH;
    for (let i = 0; i < ptsXZ.length - 1; i++) {
      const [xa, za] = ptsXZ[i];
      const [xb, zb] = ptsXZ[i + 1];
      const segLen = Math.hypot(xb - xa, zb - za);
      const uNext = uAccum + segLen / tileW;
      pushQuad(
        blackGrille,
        toWorld([xa, y0, za]), toWorld([xb, y0, zb]),
        toWorld([xb, y1, zb]), toWorld([xa, y1, za]),
        [uAccum, 0], [uNext, 0], [uNext, vSpan], [uAccum, vSpan]
      );
      uAccum = uNext;
    }
  };

  // Left bumper intake (curves smoothly forward from X=-0.91 to X=-0.55)
  addCurvedStrip(
    [
      [-0.911, 3.188],
      [-0.800, 3.242],
      [-0.680, 3.285],
      [-0.550, 3.313],
    ],
    0.819,
    1.035
  );

  // Center bumper intake (flat center + slight outer chamfer)
  {
    const x0 = -0.475, x1 = 0.475, y0 = 0.853, y1 = 1.149, z = 3.335;
    const uSpan = (x1 - x0) / tileW;
    const vSpan = (y1 - y0) / tileH;
    pushQuad(
      blackGrille,
      toWorld([x0, y0, z]), toWorld([x1, y0, z]),
      toWorld([x1, y1, z]), toWorld([x0, y1, z]),
      [0, 0], [uSpan, 0], [uSpan, vSpan], [0, vSpan]
    );
    // Tiny outer lower flanks (X in ±[0.475, 0.505])
    const flankU = 0.03 / tileW;
    const flankV = (1.054 - 0.853) / tileH;
    pushQuad(
      blackGrille,
      toWorld([-0.505, 0.853, 3.331]), toWorld([-0.475, 0.853, 3.335]),
      toWorld([-0.475, 1.054, 3.335]), toWorld([-0.505, 1.054, 3.331]),
      [0, 0], [flankU, 0], [flankU, flankV], [0, flankV]
    );
    pushQuad(
      blackGrille,
      toWorld([0.475, 0.853, 3.335]), toWorld([0.505, 0.853, 3.331]),
      toWorld([0.505, 1.054, 3.331]), toWorld([0.475, 1.054, 3.335]),
      [0, 0], [flankU, 0], [flankU, flankV], [0, flankV]
    );
  }

  // Right bumper intake (mirrored)
  addCurvedStrip(
    [
      [0.550, 3.313],
      [0.680, 3.285],
      [0.800, 3.242],
      [0.910, 3.188],
    ],
    0.819,
    1.035
  );
}

function parseObjToData(text: string, cfg: CarParseConfig): { data: ParsedCarData; origTris: number; optTris: number } {
  const v: [number, number, number][] = [];
  const vt: [number, number][] = [];
  const vn: [number, number, number][] = [];

  interface RawFace {
    obj: string;
    mtl: string;
    verts: [number, number, number][];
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
  let origTris = 0;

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
      origTris += n - 2;
      if (cfg.skipObjects?.has(curObj)) continue;
      const verts: [number, number, number][] = [];
      const isWheel = wheelSet.has(curObj);
      const isSpatialRef = Boolean(cfg.spatialWheels?.isCenterRef(curObj, curMtl));
      let sx = 0, sy = 0, sz = 0, pc = 0;
      for (let k = 1; k <= n; k++) {
        const sub = p[k].split('/');
        const vi = parseIndex(sub[0], v.length);
        const ti = sub[1] ? parseIndex(sub[1], vt.length) : -1;
        const ni = sub[2] ? parseIndex(sub[2], vn.length) : -1;
        verts.push([vi, ti, ni]);
        const pt = v[vi];
        if (pt) {
          if (isWheel) updateWheelBound(curObj, pt);
          if (isSpatialRef) { sx += pt[0]; sy += pt[1]; sz += pt[2]; pc++; }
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
      const ax = p1[0] - p0[0], ay = p1[1] - p0[1], az = p1[2] - p0[2];
      const bx = p2[0] - p0[0], by = p2[1] - p0[1], bz = p2[2] - p0[2];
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
      wheelMaxRadius[wn] = Math.max((b.max[1] - b.min[1]) * 0.5, (b.max[2] - b.min[2]) * 0.5, 0.2);
    }
  }

  const bodyBufs: Partial<Record<BodyBucketKey, RawBuf>> = {};
  const wheelBufs: Record<string, Partial<Record<WheelBucketKey, RawBuf>>> = {};
  for (const wn of allWheelNames) wheelBufs[wn] = {};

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
            if (spatialBucket) wheelTarget = c.name;
          }
          break;
        }
      }
    }

    const isWheel = wheelTarget !== null;
    const bucket = spatialBucket ?? cfg.mapFaceBucket(f.obj, f.mtl, avgX, avgY, avgZ, isWheel);
    if (bucket === 'skip') continue;

    const ax = p1[0] - p0[0], ay = p1[1] - p0[1], az = p1[2] - p0[2];
    const bx = p2[0] - p0[0], by = p2[1] - p0[1], bz = p2[2] - p0[2];
    let fnx = ay * bz - az * by;
    let fny = az * bx - ax * bz;
    let fnz = ax * by - ay * bx;
    const flen = Math.hypot(fnx, fny, fnz) || 1;
    fnx /= flen; fny /= flen; fnz /= flen;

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

    const anx = Math.abs(fnx), any = Math.abs(fny), anz = Math.abs(fnz);

    for (let k = 0; k < 3; k++) {
      const [vi, ti, ni] = f.verts[k];
      const rp = v[vi] || [0, 0, 0];
      let nx = fnx, ny = fny, nz = fnz;
      if (ni >= 0 && vn[ni]) {
        const rn = vn[ni];
        const nl = Math.hypot(rn[0], rn[1], rn[2]);
        if (nl >= 0.05) { nx = rn[0] / nl; ny = rn[1] / nl; nz = rn[2] / nl; }
      } else if (smoothNorms) {
        const snx = smoothNorms[vi * 3], sny = smoothNorms[vi * 3 + 1], snz = smoothNorms[vi * 3 + 2];
        if (snx * fnx + sny * fny + snz * fnz > 0.68) {
          nx = snx; ny = sny; nz = snz;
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
          const vc = Math.max(0.01, Math.min(0.99, wp[2] / 4.2 + 0.5));
          dst.uv.push(u, vc);
        } else if (
          (cfg.boxUvPaint && bucket === 'paint') ||
          bucket === 'secondary' ||
          bucket === 'carbon' ||
          bucket === 'glossBlack' ||
          bucket === 'darkTrim' ||
          bucket === 'leather' ||
          bucket === 'chrome'
        ) {
          if (any >= anx && any >= anz) dst.uv.push(wp[0] * 0.5, wp[2] * 0.5);
          else if (anx >= anz) dst.uv.push(wp[2] * 0.5, wp[1] * 0.5);
          else dst.uv.push(wp[0] * 0.5, wp[1] * 0.5);
        } else if (
          bucket === 'taillightL' || bucket === 'taillightR' ||
          bucket === 'signalLightL' || bucket === 'signalLightR' ||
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

  cfg.postBuildBody?.(bodyBufs, toWorld);

  const bodyBuckets: ParsedCarData['bodyBuckets'] = {};
  let optTris = 0;
  for (const key of Object.keys(bodyBufs) as BodyBucketKey[]) {
    const buf = bodyBufs[key];
    if (buf && buf.pos.length > 0) {
      const idxData = indexBuffer(buf);
      bodyBuckets[key] = idxData;
      optTris += idxData.indices.length / 3;
    }
  }

  const lightAnchors = {
    tailL: bufCenter(bodyBufs.taillightL),
    tailR: bufCenter(bodyBufs.taillightR),
    sigL: bufCenter(bodyBufs.signalLightL),
    sigR: bufCenter(bodyBufs.signalLightR),
  };

  const wheels: WheelDef[] = [];
  const cornerSteerMap = new Map<string, boolean | undefined>();
  for (const c of corners) cornerSteerMap.set(c.name, c.steerable);
  for (const wn of allWheelNames) {
    const wc = wheelCenterRaw[wn];
    const wMap = wheelBufs[wn];
    if (!wc || !wMap) continue;
    const buckets: WheelDef['buckets'] = {};
    let hasGeo = false;
    for (const bk of Object.keys(wMap) as WheelBucketKey[]) {
      const b = wMap[bk];
      if (b && b.pos.length > 0) {
        const idxData = indexBuffer(b);
        buckets[bk] = idxData;
        optTris += idxData.indices.length / 3;
        hasGeo = true;
      }
    }
    if (hasGeo) {
      wheels.push({ pivot: toWorld(wc), steerable: cornerSteerMap.get(wn), buckets });
    }
  }

  return { data: { bodyBuckets, lightAnchors, wheels }, origTris, optTris };
}

/**
 * Packs a ParsedCarData into a spec-compliant binary glTF 2.0 (.glb) buffer.
 */
function encodeGlb(data: ParsedCarData): Buffer {
  const binParts: Buffer[] = [];
  let binOffset = 0;

  const bufferViews: object[] = [];
  const accessors: object[] = [];
  const meshes: object[] = [];
  const nodes: object[] = [];
  const sceneNodeIndices: number[] = [];

  const appendTypedArray = (arr: Float32Array | Uint16Array | Uint32Array, target: number): number => {
    const raw = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength);
    const padLen = (4 - (raw.byteLength % 4)) % 4;
    const bvIdx = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset: binOffset,
      byteLength: raw.byteLength,
      target,
    });
    binParts.push(raw);
    if (padLen > 0) binParts.push(Buffer.alloc(padLen));
    binOffset += raw.byteLength + padLen;
    return bvIdx;
  };

  const addIndexedMesh = (name: string, m: IndexedMeshData, extras?: object): number => {
    const posBv = appendTypedArray(m.positions, 34962); // ARRAY_BUFFER
    const normBv = appendTypedArray(m.normals, 34962);
    const uvBv = appendTypedArray(m.uvs, 34962);
    const idxBv = appendTypedArray(m.indices, 34963); // ELEMENT_ARRAY_BUFFER

    const vCount = m.positions.length / 3;
    const posAcc = accessors.length;
    accessors.push({
      bufferView: posBv,
      componentType: 5126, // FLOAT
      count: vCount,
      type: 'VEC3',
      min: m.posMin,
      max: m.posMax,
    });
    const normAcc = accessors.length;
    accessors.push({
      bufferView: normBv,
      componentType: 5126,
      count: vCount,
      type: 'VEC3',
    });
    const uvAcc = accessors.length;
    accessors.push({
      bufferView: uvBv,
      componentType: 5126,
      count: vCount,
      type: 'VEC2',
    });
    const idxAcc = accessors.length;
    accessors.push({
      bufferView: idxBv,
      componentType: m.indices instanceof Uint16Array ? 5123 : 5125, // UNSIGNED_SHORT / UNSIGNED_INT
      count: m.indices.length,
      type: 'SCALAR',
    });

    const meshIdx = meshes.length;
    meshes.push({
      name,
      primitives: [
        {
          attributes: { POSITION: posAcc, NORMAL: normAcc, TEXCOORD_0: uvAcc },
          indices: idxAcc,
          mode: 4, // TRIANGLES
        },
      ],
    });
    const nodeIdx = nodes.length;
    const node: Record<string, unknown> = { name, mesh: meshIdx };
    if (extras) node.extras = extras;
    nodes.push(node);
    sceneNodeIndices.push(nodeIdx);
    return nodeIdx;
  };

  for (const [bucket, meshData] of Object.entries(data.bodyBuckets)) {
    if (!meshData) continue;
    addIndexedMesh(`body__${bucket}`, meshData, { kind: 'body', bucket });
  }

  for (let wi = 0; wi < data.wheels.length; wi++) {
    const w = data.wheels[wi];
    for (const [bucket, meshData] of Object.entries(w.buckets)) {
      if (!meshData) continue;
      addIndexedMesh(`wheel_${wi}__${bucket}`, meshData, {
        kind: 'wheel',
        wheelIndex: wi,
        bucket,
        pivot: w.pivot,
        steerable: Boolean(w.steerable),
      });
    }
  }

  const gltf = {
    asset: { version: '2.0', generator: 'convert-cars-to-glb' },
    scene: 0,
    scenes: [
      {
        name: 'Car',
        nodes: sceneNodeIndices,
        extras: { lightAnchors: data.lightAnchors },
      },
    ],
    nodes,
    meshes,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binOffset }],
  };

  const jsonRaw = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = (4 - (jsonRaw.byteLength % 4)) % 4;
  const jsonChunkLen = jsonRaw.byteLength + jsonPad;
  const binChunkLen = binOffset;

  const totalLen = 12 + 8 + jsonChunkLen + 8 + binChunkLen;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // 'glTF'
  header.writeUInt32LE(2, 4); // version 2
  header.writeUInt32LE(totalLen, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonChunkLen, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4); // 'JSON'

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binChunkLen, 0);
  binHeader.writeUInt32LE(0x004e4942, 4); // 'BIN\0'

  const jsonPadBuf = jsonPad > 0 ? Buffer.alloc(jsonPad, 0x20) : Buffer.alloc(0);
  return Buffer.concat([header, jsonHeader, jsonRaw, jsonPadBuf, binHeader, ...binParts]);
}

const OUT_DIR = path.resolve('public/new-cars/glb');
fs.mkdirSync(OUT_DIR, { recursive: true });

const JOBS: { name: string; src: string; out: string; cfg: CarParseConfig }[] = [
  {
    name: 'Mercedes-Benz 300 SEL',
    src: 'public/new-cars/Mercedes-Benz 300 SEL.obj',
    out: path.join(OUT_DIR, 'benz300.glb'),
    cfg: {
      scale: 0.86, centerX: 0, minY: -0.913, centerZ: -0.1205, boxUvPaint: true,
      wheelObjects: ['Front-Left_Wheel_Cube.007', 'Front-Right_Wheel_Cube.006', 'Rear-Left_Wheel_Cube.005', 'Rear-Right_Wheel_Cube.004'],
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
        if (mtl === 'Interior_1' || mtl === 'Interior_2' || mtl === 'Interior_3' || mtl === 'Interior_4' || mtl === 'Interior_Paint' || mtl === 'Dashboard_0') return 'leather';
        return 'darkTrim';
      },
    },
  },
  {
    name: 'Mercedes-Benz 560 SEL',
    src: 'public/new-cars/Mercedes Benz 560 SEL.obj',
    out: path.join(OUT_DIR, 'benz560.glb'),
    cfg: {
      scale: 0.84, centerX: 0, minY: -0.002, centerZ: -0.0335, boxUvPaint: true,
      wheelObjects: ['FL_chrome.009', 'FR_chrome.004', 'BL_chrome.001', 'BR_chrome.003'],
      mapFaceBucket: (obj, mtl, avgX, _avgY, avgZ, isWheel) => {
        if (isWheel) return mtl === 'Rim' ? 'rim' : 'tire';
        if (mtl === 'primary' || mtl === 'primary_2') return 'paint';
        if (mtl === 'secondary') return 'secondary';
        if (mtl === 'Glass' || mtl === 'Mirror') return 'glass';
        if (mtl === 'chassis.0' || (obj === 'Exhaust_exhaust_ok' && mtl === 'Rim')) return 'chrome';
        if (mtl === 'Plate.001' || mtl === 'Object267.3') return 'darkTrim';
        if (mtl === 'Lights' || mtl === 'Lights_Body') {
          if (avgZ >= -0.0335) return 'headlight';
          if (Math.abs(avgX) < 0.34) return 'darkTrim';
          return avgX >= 0 ? 'taillightL' : 'taillightR';
        }
        if (mtl === 'chassis.7' || mtl === 'chassis.8' || mtl === 'chassis.9' || mtl === 'chassis.10' || mtl === 'chassis.12' || mtl === 'chassis.13' || mtl === 'chassis.21') return 'leather';
        return 'darkTrim';
      },
    },
  },
  {
    name: 'Mustang GT',
    src: 'public/new-cars/c-4/Mustang.obj',
    out: path.join(OUT_DIR, 'mustang.glb'),
    cfg: {
      scale: 1.0, centerX: 0, minY: 0, centerZ: 0, boxUvPaint: true,
      wheelObjects: ['FL', 'FR', 'RL', 'RR'],
      mapFaceBucket: (_obj, mtl, avgX, _avgY, _avgZ, isWheel) => {
        if (isWheel) return mtl === 'Rim' ? 'rim' : 'tire';
        switch (mtl) {
          case 'Body_Paint': return 'paint';
          case 'Glass': return 'glass';
          case 'Chrome': return 'chrome';
          case 'Headlight': return 'headlight';
          case 'SignalLight': return avgX >= 0 ? 'signalLightL' : 'signalLightR';
          case 'Taillight': return Math.abs(avgX) < 0.34 ? 'darkTrim' : avgX >= 0 ? 'taillightL' : 'taillightR';
          case 'Brake': return 'skip';
          default: return 'darkTrim';
        }
      },
    },
  },
  {
    name: 'Jeep Compass 2021',
    src: 'public/new-cars/c-5/Jeep_Compass_2021.obj',
    out: path.join(OUT_DIR, 'jeep.glb'),
    cfg: {
      scale: 1.0, centerX: 0, minY: 0, centerZ: 0, boxUvPaint: true,
      wheelObjects: ['FL', 'FR', 'RL', 'RR'],
      smoothAutoNormals: true,
      mapFaceBucket: (_obj, mtl, avgX, avgY, avgZ, isWheel) => {
        if (isWheel) return mtl === 'Rim' ? 'rim' : 'tire';
        if (mtl === 'Body_Paint' && Math.abs(avgX) < 0.15 && avgY > 1.35 && avgY < 1.5 && avgZ > 0.34 && avgZ < 0.58) return 'skip';
        switch (mtl) {
          case 'Body_Paint': return 'paint';
          case 'Glass': return 'glass';
          case 'Chrome': return 'chrome';
          case 'Headlight': return 'headlight';
          case 'Taillight': return Math.abs(avgX) < 0.34 ? 'darkTrim' : avgX >= 0 ? 'taillightL' : 'taillightR';
          case 'Brake': return 'brake';
          default: return 'darkTrim';
        }
      },
    },
  },
  {
    name: 'Shelby Cobra 427',
    src: 'public/new-cars/c-6/Cobra.obj',
    out: path.join(OUT_DIR, 'cobra.glb'),
    cfg: {
      scale: 1.0, centerX: 0, minY: 0, centerZ: 0,
      wheelObjects: ['FL', 'FR', 'RL', 'RR'],
      smoothAutoNormals: true,
      cobraTopUvHalfSpanX: 0.99,
      mapFaceBucket: (_obj, mtl, avgX, avgY, avgZ, isWheel) => {
        if (isWheel) {
          if (mtl === 'Chrome') return 'wheelChrome';
          if (mtl === 'Rim') return 'rim';
          return 'tire';
        }
        if (mtl === 'Chrome' && Math.abs(avgX) > 0.56 && avgY > 0.76 && avgZ > -0.38 && avgZ < -0.05) return 'skip';
        if (mtl === 'Leather' && avgX > 0.18 && avgY > 0.56 && avgZ > -0.21) return 'skip';
        if (mtl === 'DarkTrim') {
          if (avgZ > 0.26 && avgZ < 1.58 && Math.abs(avgX) < 0.59 && avgY > 0.58) return 'paint';
          if (Math.abs(avgX) > 0.65 && avgZ > -0.8 && avgZ < 0.32 && avgY > 0.22 && avgY < 0.85) return 'paint';
          if (avgZ < -1.4 && avgZ > -2.01 && Math.abs(avgX) < 0.39 && avgY > 0.32 && avgY < 0.8) return 'paint';
        }
        switch (mtl) {
          case 'Body_Paint': return 'paint';
          case 'Glass': return 'glass';
          case 'Chrome': return 'chrome';
          case 'Headlight': return 'headlight';
          case 'SignalLight': return avgX >= 0 ? 'signalLightL' : 'signalLightR';
          case 'Taillight': return Math.abs(avgX) < 0.34 ? 'darkTrim' : avgX >= 0 ? 'taillightL' : 'taillightR';
          case 'Brake': return 'brake';
          case 'Leather': return 'leather';
          default: return 'darkTrim';
        }
      },
    },
  },
  {
    name: 'Audi R8 V10',
    src: 'public/new-cars/c-3/r8.obj',
    out: path.join(OUT_DIR, 'r8.glb'),
    cfg: {
      scale: 0.00102, centerX: 0, minY: 0, centerZ: 0, boxUvPaint: true,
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
          if (rDist > 212) return null;
          if (obj === 'metal 1') return 'caliper';
          if (obj === 'metal 2' || obj === 'chrome') return 'wheelBrake';
          if (obj === 'Aluminium 1' || obj === 'Aluminum 2') return 'rim';
          return null;
        },
      },
      mapFaceBucket: (obj, mtl, avgX, _avgY, avgZ) => {
        switch (obj) {
          case 'body color': return 'paint';
          case 'black matt': return 'carbon';
          case 'black gloss':
          case 'trim': return 'glossBlack';
          case 'glass window': return 'glass';
          case 'glass lamp': return 'clearGlass';
          case 'glass projector':
          case 'light': return 'headlight';
          case 'tail light red 1':
            if (avgZ > -1000 || Math.abs(avgX) < 340) return 'brakeLamp';
            return avgX >= 0 ? 'taillightL' : 'taillightR';
          case 'tail light red 3':
            if (mtl.includes('Carbon Fiber')) return 'glossBlack';
            if (Math.abs(avgX) < 340) return 'brakeLamp';
            return avgX >= 0 ? 'taillightL' : 'taillightR';
          case 'tail light red 2': return 'glossBlack';
          case 'logo red': return 'brakeLamp';
          case 'chrome':
          case 'Aluminium 1':
          case 'Aluminum 2': return 'chrome';
          case 'interior 2': return 'leather';
          default: return 'darkTrim';
        }
      },
    },
  },
  {
    name: 'Brabus G63 6x6',
    src: 'public/new-cars/c-7/brabus g63 6x62.obj',
    out: path.join(OUT_DIR, 'brabus6x6.glb'),
    cfg: {
      scale: 0.87, centerX: 0, minY: 0, centerZ: -0.02, boxUvPaint: true,
      wheelObjects: [],
      // Skip ultra-dense extruded wire grilles (77,942 micro-tris) and replace with exact-fit diamond-mesh cards (22 tris)
      skipObjects: new Set(['FNet_Plane.017', 'FBNet_Plane.043', 'HNet_Plane.045']),
      postBuildBody: addBrabusGrilleCards,
      mapFaceBucket: (obj, mtl, avgX) => {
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
          obj === 'BezierCurve'
        ) {
          if (mtl === 'Material.001' || mtl === 'Material.011' || obj === 'BezierCurve' || obj === 'FBPlate_Plane.022' || obj === 'RLogo_Plane.044') {
            return 'chrome';
          }
          return 'glossBlack';
        }
        if (obj === 'CSprings_Circle.003') return 'brake';
        if (obj === 'front_fender_Plane.004' && mtl === 'Material.006') return 'chrome';
        if (obj === 'Axels_Cylinder.001' || obj === 'VFloor_Plane.020') return 'darkTrim';
        if (mtl === 'Material') return 'paint';
        if (mtl === 'Material.005') return 'carbon';
        if (mtl === 'Material.001' || mtl === 'Material.011') return 'chrome';
        if (mtl === 'Material.007' || mtl === 'Material.003') return 'glossBlack';
        return 'darkTrim';
      },
    },
  },
];

let totalSrcBytes = 0;
let totalOutBytes = 0;

for (const job of JOBS) {
  const t0 = performance.now();
  const text = fs.readFileSync(job.src, 'utf8');
  const srcBytes = Buffer.byteLength(text, 'utf8');
  const { data, origTris, optTris } = parseObjToData(text, job.cfg);
  const glb = encodeGlb(data);
  fs.writeFileSync(job.out, glb);
  totalSrcBytes += srcBytes;
  totalOutBytes += glb.byteLength;
  const ms = Math.round(performance.now() - t0);
  console.log(
    `${job.name.padEnd(22)} | OBJ ${(srcBytes / 1e6).toFixed(2).padStart(5)} MB -> GLB ${(glb.byteLength / 1e6).toFixed(2).padStart(5)} MB | tris ${origTris.toLocaleString().padStart(7)} -> ${optTris.toLocaleString().padStart(7)} | ${ms}ms`
  );
}

console.log(
  `TOTAL                  | OBJ ${(totalSrcBytes / 1e6).toFixed(2)} MB -> GLB ${(totalOutBytes / 1e6).toFixed(2)} MB (${Math.round((1 - totalOutBytes / totalSrcBytes) * 100)}% smaller)`
);
