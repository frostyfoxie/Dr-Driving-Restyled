import * as THREE from 'three';
import { loadText } from './assetLoader';

const STREET_LAMP_OBJ_URL = '/assets/envi/Street_Lamp.obj';

/**
 * Uniform scale factor converting Street_Lamp.obj (height 4.225m, arm reach 1.75m)
 * to tall realistic avenue/highway proportions (~9.08m tall, ~3.76m arm reach
 * placing the softly diffused glass lens cleanly above the outer driving lane).
 */
export const STREET_LAMP_SCALE = 2.15;

/** Local-space center of the glass diffuser lens after scaling (matches Lamp_Glass bounds). */
export const LAMP_BULB_LOCAL_Y = 3.77 * STREET_LAMP_SCALE;
export const LAMP_BULB_LOCAL_Z = 1.46 * STREET_LAMP_SCALE;

export interface LampPlacement {
  x: number;
  z: number;
  yawDeg: number;
  /** World-offset X of the glass diffuser relative to tile center */
  bulbX: number;
  /** World-offset Y of the glass diffuser */
  bulbY: number;
  /** World-offset Z of the glass diffuser relative to tile center */
  bulbZ: number;
}

/**
 * Deterministic roadside placements of the user's black Street_Lamp.obj inside one
 * 140m x 140m Dr. Driving tile. All poles sit cleanly on the curb outside the ±10m
 * driving lanes with arms reaching inward over traffic, leaving intersections open.
 */
export const TILE_STREET_LAMPS: readonly LampPlacement[] = (() => {
  const out: LampPlacement[] = [];
  const curb = 10.45;
  const along = [-56, -28, 28, 56];
  const push = (x: number, z: number, yawDeg: number) => {
    const rad = (yawDeg * Math.PI) / 180;
    out.push({
      x,
      z,
      yawDeg,
      bulbX: x + Math.sin(rad) * LAMP_BULB_LOCAL_Z,
      bulbY: LAMP_BULB_LOCAL_Y,
      bulbZ: z + Math.cos(rad) * LAMP_BULB_LOCAL_Z,
    });
  };
  for (const s of along) {
    // North-South highway arm (x = ±curb, arm points toward x = 0)
    push(-curb, s, 90);
    push(curb, s, -90);
    // East-West highway arm (z = ±curb, arm points toward z = 0)
    push(s, -curb, 0);
    push(s, curb, 180);
  }
  return out;
})();

/** Well-spaced subset of lamps per tile eligible to exhibit realistic intermittent ballast flicker at night. */
export const FLICKER_LAMP_INDICES: readonly number[] = [1, 7, 10, 12];

const FLICKER_INDEX_SET = new Set<number>(FLICKER_LAMP_INDICES);

function lampHash(tx: number, tz: number, li: number): number {
  let h = Math.imul(Math.round(tx / 140), 374761393) ^ Math.imul(Math.round(tz / 140), 668265263) ^ Math.imul(li + 11, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Returns true if the given lamp on tile (tx, tz) is one of the few aging/flickering lamps at night. */
export function isTileLampFlickering(tx: number, tz: number, lampIdx: number): boolean {
  if (!FLICKER_INDEX_SET.has(lampIdx)) return false;
  return (lampHash(tx, tz, lampIdx) % 3) === 0;
}

/**
 * Deterministic intermittent sodium-vapor/ballast flicker wave [0.14..1.0] keyed by flicker slot index.
 * Used in lockstep by the bulb glass, ground light pool, and SpotLight so flickering lamps work
 * seamlessly across both the current tile and approaching neighboring tiles.
 */
export function computeSlotFlicker(slotIdx: number, timeSec: number): number {
  const phase = 1.7 + slotIdx * 4.93;
  const cyclePeriod = 3.4 + (slotIdx % 4) * 1.15;
  const t = timeSec + phase;
  const u = (t % cyclePeriod) / cyclePeriod;
  // ~74% of the cycle steady warm glow with subtle voltage ripple
  if (u < 0.74) {
    return 0.94 + 0.06 * Math.sin(t * 21.0 + phase * 2.7);
  }
  // Brief staggered double-blink / ballast sputter window
  const w = (u - 0.74) / 0.26;
  const sputter =
    Math.sin(w * Math.PI * 7.0) * 0.5 +
    Math.sin(w * Math.PI * 19.0 + phase) * 0.35 +
    Math.cos(w * Math.PI * 3.0) * 0.15;
  if (sputter < -0.28) return 0.14;
  if (sputter < 0.08) return 0.42;
  return 0.96;
}

/**
 * Computes a realistic intermittent flicker multiplier [0.14..1.0] for a specific world lamp.
 * Steady lamps always return 1.0.
 */
export function computeLampFlicker(tx: number, tz: number, lampIdx: number, timeSec: number): number {
  if (!isTileLampFlickering(tx, tz, lampIdx)) return 1.0;
  const slotIdx = FLICKER_LAMP_INDICES.indexOf(lampIdx);
  return slotIdx >= 0 ? computeSlotFlicker(slotIdx, timeSec) : 1.0;
}

function parseIndex(tok: string, count: number): number {
  const i = parseInt(tok, 10) || 1;
  return i < 0 ? count + i : i - 1;
}

function parseStreetLampObj(text: string): {
  bodyGeo: THREE.BufferGeometry;
  glassGeo: THREE.BufferGeometry;
} {
  const v: [number, number, number][] = [];
  const vt: [number, number][] = [];
  const vn: [number, number, number][] = [];

  const bodyPos: number[] = [];
  const bodyNorm: number[] = [];
  const bodyUv: number[] = [];

  const glassPos: number[] = [];
  const glassNorm: number[] = [];
  const glassUv: number[] = [];

  let curMtl = 'Metal028_2K';
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line[0] === '#') continue;
    const p = line.split(/\s+/);
    const head = p[0];
    if (head === 'v') {
      v.push([parseFloat(p[1]) * STREET_LAMP_SCALE, parseFloat(p[2]) * STREET_LAMP_SCALE, parseFloat(p[3]) * STREET_LAMP_SCALE]);
    } else if (head === 'vt') {
      vt.push([parseFloat(p[1]), parseFloat(p[2])]);
    } else if (head === 'vn') {
      vn.push([parseFloat(p[1]), parseFloat(p[2]), parseFloat(p[3])]);
    } else if (head === 'usemtl') {
      curMtl = p[1] || 'Metal028_2K';
    } else if (head === 'f') {
      const n = p.length - 1;
      if (n < 3) continue;
      const isGlass = curMtl.toLowerCase().includes('glass');
      const dPos = isGlass ? glassPos : bodyPos;
      const dNorm = isGlass ? glassNorm : bodyNorm;
      const dUv = isGlass ? glassUv : bodyUv;

      const verts: [number, number, number][] = [];
      for (let k = 1; k <= n; k++) {
        const sub = p[k].split('/');
        verts.push([
          parseIndex(sub[0], v.length),
          sub[1] ? parseIndex(sub[1], vt.length) : -1,
          sub[2] ? parseIndex(sub[2], vn.length) : -1,
        ]);
      }

      for (let t = 1; t < n - 1; t++) {
        const tri = [verts[0], verts[t], verts[t + 1]];
        const p0 = v[tri[0][0]] ?? [0, 0, 0];
        const p1 = v[tri[1][0]] ?? [0, 0, 0];
        const p2 = v[tri[2][0]] ?? [0, 0, 0];
        const e1x = p1[0] - p0[0], e1y = p1[1] - p0[1], e1z = p1[2] - p0[2];
        const e2x = p2[0] - p0[0], e2y = p2[1] - p0[1], e2z = p2[2] - p0[2];
        let fnx = e1y * e2z - e1z * e2y;
        let fny = e1z * e2x - e1x * e2z;
        let fnz = e1x * e2y - e1y * e2x;
        const fl = Math.hypot(fnx, fny, fnz) || 1;
        fnx /= fl;
        fny /= fl;
        fnz /= fl;

        for (let k = 0; k < 3; k++) {
          const [vi, ti, ni] = tri[k];
          const vp = v[vi] ?? [0, 0, 0];
          const uv = ti >= 0 && vt[ti] ? vt[ti] : [0, 0];
          const nrm = ni >= 0 && vn[ni] ? vn[ni] : [fnx, fny, fnz];
          dPos.push(vp[0], vp[1], vp[2]);
          dNorm.push(nrm[0], nrm[1], nrm[2]);
          dUv.push(uv[0], uv[1]);
        }
      }
    }
  }

  const bodyGeo = new THREE.BufferGeometry();
  bodyGeo.setAttribute('position', new THREE.Float32BufferAttribute(bodyPos, 3));
  bodyGeo.setAttribute('normal', new THREE.Float32BufferAttribute(bodyNorm, 3));
  bodyGeo.setAttribute('uv', new THREE.Float32BufferAttribute(bodyUv, 2));
  bodyGeo.computeBoundingSphere();

  const glassGeo = new THREE.BufferGeometry();
  glassGeo.setAttribute('position', new THREE.Float32BufferAttribute(glassPos, 3));
  glassGeo.setAttribute('normal', new THREE.Float32BufferAttribute(glassNorm, 3));
  glassGeo.setAttribute('uv', new THREE.Float32BufferAttribute(glassUv, 2));
  glassGeo.computeBoundingSphere();

  return { bodyGeo, glassGeo };
}

/**
 * Generates subtle micro-brushed powder-coat roughness variation for the black metal lamp body
 * so sunlight and sodium reflections feel tactile instead of flat digital black.
 */
function createPowderCoatRoughnessTex(): THREE.CanvasTexture {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(S, S);
  const d = img.data;
  for (let i = 0; i < S * S; i++) {
    const n = (Math.sin(i * 12.9898 + (i % S) * 78.233) * 43758.5453) % 1;
    const v = Math.round((0.34 + Math.abs(n) * 0.14) * 255);
    d[i * 4] = v;
    d[i * 4 + 1] = v;
    d[i * 4 + 2] = v;
    d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

export interface StreetLampAssets {
  /** Single-tile batched black metal body geometry (all 16 lamps merged into 1 draw call) */
  tileBodyGeo: THREE.BufferGeometry;
  /** Single-tile batched glass diffuser lens geometry (all 16 lamps merged into 1 draw call) */
  tileGlassGeo: THREE.BufferGeometry;
  /** Single-tile steady glass diffuser geometry excluding FLICKER_LAMP_INDICES */
  tileGlassSteadyGeo: THREE.BufferGeometry;
  /** Individual local-space glass diffuser lens placed at each flicker-eligible slot */
  singleGlassGeo: THREE.BufferGeometry;
  /** Satin-black powder-coated metallic PBR material */
  bodyMat: THREE.MeshPhysicalMaterial;
  bodyMatMirror: THREE.MeshPhysicalMaterial;
  /** Diffuser lens material (warm sodium-amber emissive at night, clean frosted glass by day) */
  glassMat: THREE.MeshStandardMaterial;
  glassMatMirror: THREE.MeshStandardMaterial;
  /** Pooled flicker-capable glass materials (one per FLICKER_LAMP_INDICES slot) */
  flickerGlassMats: THREE.MeshStandardMaterial[];
  setNightMode: (isNight: boolean) => void;
  updateFlicker: (timeSec: number) => void;
  applyAnisotropy: (maxAnisotropy: number) => void;
  dispose: () => void;
}

function mergeTransformed(
  src: THREE.BufferGeometry,
  placements: readonly LampPlacement[]
): THREE.BufferGeometry {
  const sPos = src.getAttribute('position').array as Float32Array;
  const sNorm = src.getAttribute('normal').array as Float32Array;
  const sUv = src.getAttribute('uv').array as Float32Array;
  const nVerts = src.getAttribute('position').count;
  const total = nVerts * placements.length;

  const pos = new Float32Array(total * 3);
  const norm = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);

  for (let pi = 0; pi < placements.length; pi++) {
    const lp = placements[pi];
    const rad = (lp.yawDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    const vo = pi * nVerts;

    for (let i = 0; i < nVerts; i++) {
      const i3 = i * 3;
      const o3 = (vo + i) * 3;
      const lx = sPos[i3];
      const ly = sPos[i3 + 1];
      const lz = sPos[i3 + 2];
      pos[o3] = lx * c + lz * s + lp.x;
      pos[o3 + 1] = ly;
      pos[o3 + 2] = -lx * s + lz * c + lp.z;

      const nx = sNorm[i3];
      const ny = sNorm[i3 + 1];
      const nz = sNorm[i3 + 2];
      norm[o3] = nx * c + nz * s;
      norm[o3 + 1] = ny;
      norm[o3 + 2] = -nx * s + nz * c;

      const i2 = i * 2;
      const o2 = (vo + i) * 2;
      uv[o2] = sUv[i2];
      uv[o2 + 1] = sUv[i2 + 1];
    }
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.computeBoundingSphere();
  return out;
}

export async function loadStreetLamp(onTick?: () => void): Promise<StreetLampAssets> {
  const txt = await loadText(STREET_LAMP_OBJ_URL);
  onTick?.();

  const { bodyGeo, glassGeo } = parseStreetLampObj(txt);
  const tileBodyGeo = mergeTransformed(bodyGeo, TILE_STREET_LAMPS);
  const tileGlassGeo = mergeTransformed(glassGeo, TILE_STREET_LAMPS);
  const steadyPlacements = TILE_STREET_LAMPS.filter((_, idx) => !FLICKER_INDEX_SET.has(idx));
  const tileGlassSteadyGeo = mergeTransformed(glassGeo, steadyPlacements);
  const singleGlassGeo = glassGeo;
  bodyGeo.dispose();

  const roughTex = createPowderCoatRoughnessTex();

  // Satin matte-black powder-coated metal body (reflects sky, sun & warm amber street glow)
  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#101114'),
    roughness: 1.0,
    roughnessMap: roughTex,
    metalness: 0.78,
    clearcoat: 0.35,
    clearcoatRoughness: 0.28,
    envMapIntensity: 1.25,
    side: THREE.FrontSide,
    depthWrite: true,
  });
  const bodyMatMirror = bodyMat.clone();
  bodyMatMirror.side = THREE.DoubleSide;

  // Frosted diffuser lens: glows crisp warm-white at night so Bloom gives a tight realistic fixture halo
  const glassMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#e6dfd2'),
    emissive: new THREE.Color('#ffe8c4'),
    emissiveIntensity: 0.0,
    roughness: 0.22,
    metalness: 0.08,
    envMapIntensity: 0.9,
    side: THREE.DoubleSide,
    depthWrite: true,
  });
  const glassMatMirror = glassMat.clone();
  const flickerGlassMats = FLICKER_LAMP_INDICES.map(() => glassMat.clone());

  const setNightMode = (isNight: boolean) => {
    if (isNight) {
      glassMat.color.set('#ffecc8');
      glassMat.emissive.set('#ffe0ae');
      glassMat.emissiveIntensity = 1.05;
      glassMatMirror.color.copy(glassMat.color);
      glassMatMirror.emissive.copy(glassMat.emissive);
      glassMatMirror.emissiveIntensity = 1.05;
      for (const fm of flickerGlassMats) {
        fm.color.copy(glassMat.color);
        fm.emissive.copy(glassMat.emissive);
        fm.emissiveIntensity = 1.05;
      }
      bodyMat.envMapIntensity = 1.38;
      bodyMatMirror.envMapIntensity = 1.38;
    } else {
      glassMat.color.set('#dce4ec');
      glassMat.emissive.set('#ffe7bd');
      glassMat.emissiveIntensity = 0.03;
      glassMatMirror.color.copy(glassMat.color);
      glassMatMirror.emissive.copy(glassMat.emissive);
      glassMatMirror.emissiveIntensity = 0.03;
      for (const fm of flickerGlassMats) {
        fm.color.copy(glassMat.color);
        fm.emissive.copy(glassMat.emissive);
        fm.emissiveIntensity = 0.03;
      }
      bodyMat.envMapIntensity = 1.15;
      bodyMatMirror.envMapIntensity = 1.15;
    }
  };

  const updateFlicker = (timeSec: number) => {
    for (let si = 0; si < FLICKER_LAMP_INDICES.length; si++) {
      flickerGlassMats[si].emissiveIntensity = 1.05 * computeSlotFlicker(si, timeSec);
    }
  };

  setNightMode(false);

  const applyAnisotropy = (maxAnisotropy: number) => {
    roughTex.anisotropy = Math.max(1, Math.min(8, maxAnisotropy));
    roughTex.needsUpdate = true;
  };

  const dispose = () => {
    tileBodyGeo.dispose();
    tileGlassGeo.dispose();
    tileGlassSteadyGeo.dispose();
    singleGlassGeo.dispose();
    roughTex.dispose();
    bodyMat.dispose();
    bodyMatMirror.dispose();
    glassMat.dispose();
    glassMatMirror.dispose();
    for (const fm of flickerGlassMats) fm.dispose();
  };

  return {
    tileBodyGeo,
    tileGlassGeo,
    tileGlassSteadyGeo,
    singleGlassGeo,
    bodyMat,
    bodyMatMirror,
    glassMat,
    glassMatMirror,
    flickerGlassMats,
    setNightMode,
    updateFlicker,
    applyAnisotropy,
    dispose,
  };
}
