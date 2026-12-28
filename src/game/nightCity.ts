import * as THREE from 'three';
import {
  computeLampFlicker,
  computeSlotFlicker,
  FLICKER_LAMP_INDICES,
  isTileLampFlickering,
  TILE_STREET_LAMPS,
} from './streetLamp';

const FLICKER_INDEX_SET = new Set<number>(FLICKER_LAMP_INDICES);

const BLOCK = 140;
const DEG = Math.PI / 180;

/**
 * Generates a soft warm-white radial pool texture with subtle organic falloff
 * placed directly beneath every Street_Lamp.obj bulb on the road surface at night.
 */
function createLampGroundPoolTexture(): THREE.CanvasTexture {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, S, S);

  const cx = S * 0.5;
  const cy = S * 0.5;
  const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, S * 0.49);
  grad.addColorStop(0.0, 'rgba(255, 224, 178, 0.20)');
  grad.addColorStop(0.30, 'rgba(255, 216, 166, 0.12)');
  grad.addColorStop(0.62, 'rgba(255, 208, 154, 0.048)');
  grad.addColorStop(0.88, 'rgba(255, 200, 146, 0.010)');
  grad.addColorStop(1.0, 'rgba(255, 196, 140, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export interface NightCityAssets {
  /** Batched single-tile steady ground light-pool decals (13 steady lamps + subtle dark-gap road fills) */
  lampPoolGeo: THREE.BufferGeometry;
  lampPoolMat: THREE.MeshBasicMaterial;
  /** Subtle low-intensity ground fill pools for dark intersections and mid-block tile seams */
  roadGapPoolGeo: THREE.BufferGeometry;
  roadGapPoolMat: THREE.MeshBasicMaterial;
  /** Single-lamp ground pool decal drawn under each flicker-eligible lamp */
  lampPoolSingleGeo: THREE.BufferGeometry;
  /** Pooled flicker-capable ground pool materials synced to FLICKER_LAMP_INDICES */
  flickerPoolMats: THREE.MeshBasicMaterial[];
  /** Batched single-tile low-profile cast-iron housings for roadside & centerline cat's-eye studs */
  roadStudBodyGeo: THREE.BufferGeometry;
  roadStudBodyMat: THREE.MeshStandardMaterial;
  /** Batched single-tile twin ruby-red retro-reflector lenses inside each road stud */
  roadStudLensGeo: THREE.BufferGeometry;
  roadStudLensMat: THREE.MeshStandardMaterial;
  setNightMode: (isNight: boolean) => void;
  updateFlicker: (timeSec: number) => void;
  applyAnisotropy: (maxAnisotropy: number) => void;
  dispose: () => void;
}

/**
 * Helper to append a beveled low-profile axis-aligned box into position/normal arrays.
 */
function pushQuad(
  pos: number[],
  norm: number[],
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  dx: number, dy: number, dz: number,
  nx: number, ny: number, nz: number
): void {
  pos.push(ax, ay, az, bx, by, bz, cx, cy, cz, ax, ay, az, cx, cy, cz, dx, dy, dz);
  for (let k = 0; k < 6; k++) norm.push(nx, ny, nz);
}

/**
 * Builds one cat's-eye road stud aligned so `alongZ = true` serves North-South traffic
 * (red prism lenses facing +Z and -Z) and `alongZ = false` serves East-West traffic.
 */
function appendRoadStud(
  bodyPos: number[],
  bodyNorm: number[],
  lensPos: number[],
  lensNorm: number[],
  x: number,
  z: number,
  alongZ: boolean
): void {
  // Cast-iron trapezoidal base pad (subtle 2.2cm rise so tires glide smoothly over it)
  const hw = alongZ ? 0.095 : 0.072; // half-width across travel direction / length
  const hl = alongZ ? 0.072 : 0.095;
  const h = 0.024;
  const tw = hw * 0.72;
  const tl = hl * 0.62;

  const y0 = 0.004;
  const y1 = y0 + h;

  // Top face
  pushQuad(bodyPos, bodyNorm,
    x - tw, y1, z - tl,
    x - tw, y1, z + tl,
    x + tw, y1, z + tl,
    x + tw, y1, z - tl,
    0, 1, 0
  );
  // 4 sloped side faces
  pushQuad(bodyPos, bodyNorm,
    x - hw, y0, z + hl,
    x + hw, y0, z + hl,
    x + tw, y1, z + tl,
    x - tw, y1, z + tl,
    0, 0.42, 0.91
  );
  pushQuad(bodyPos, bodyNorm,
    x + hw, y0, z - hl,
    x - hw, y0, z - hl,
    x - tw, y1, z - tl,
    x + tw, y1, z - tl,
    0, 0.42, -0.91
  );
  pushQuad(bodyPos, bodyNorm,
    x - hw, y0, z - hl,
    x - hw, y0, z + hl,
    x - tw, y1, z + tl,
    x - tw, y1, z - tl,
    -0.91, 0.42, 0
  );
  pushQuad(bodyPos, bodyNorm,
    x + hw, y0, z + hl,
    x + hw, y0, z - hl,
    x + tw, y1, z - tl,
    x + tw, y1, z + tl,
    0.91, 0.42, 0
  );

  // Twin ruby-red retro-reflector prism strips facing oncoming & trailing traffic
  const ly0 = y0 + 0.007;
  const ly1 = y1 - 0.003;
  if (alongZ) {
    const lx = tw * 0.78;
    const zBot = hl * 0.98;
    const zTop = tl * 1.06;
    pushQuad(lensPos, lensNorm,
      x - lx, ly0, z + zBot,
      x + lx, ly0, z + zBot,
      x + lx, ly1, z + zTop,
      x - lx, ly1, z + zTop,
      0, 0.40, 0.92
    );
    pushQuad(lensPos, lensNorm,
      x + lx, ly0, z - zBot,
      x - lx, ly0, z - zBot,
      x - lx, ly1, z - zTop,
      x + lx, ly1, z - zTop,
      0, 0.40, -0.92
    );
  } else {
    const lz = tl * 0.78;
    const xBot = hw * 0.98;
    const xTop = tw * 1.06;
    pushQuad(lensPos, lensNorm,
      x + xBot, ly0, z + lz,
      x + xBot, ly0, z - lz,
      x + xTop, ly1, z - lz,
      x + xTop, ly1, z + lz,
      0.92, 0.40, 0
    );
    pushQuad(lensPos, lensNorm,
      x - xBot, ly0, z - lz,
      x - xBot, ly0, z + lz,
      x - xTop, ly1, z + lz,
      x - xTop, ly1, z - lz,
      -0.92, 0.40, 0
    );
  }
}

/**
 * Lightweight night streetlamp ground illumination pools + roadside ruby-red cat's-eye road studs
 * matching the Roman district map and black Street_Lamp.obj placements.
 */
export function createNightCityAssets(): NightCityAssets {
  const pos: number[] = [];
  const uv: number[] = [];
  const poolRadius = 17.8;
  const y = 0.024;

  const pushPool = (dPos: number[], dUv: number[], cx: number, cz: number, rad: number, py: number) => {
    const x0 = cx - rad;
    const x1 = cx + rad;
    const z0 = cz - rad;
    const z1 = cz + rad;
    dPos.push(x0, py, z0, x0, py, z1, x1, py, z1, x0, py, z0, x1, py, z1, x1, py, z0);
    dUv.push(0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0);
  };

  for (let i = 0; i < TILE_STREET_LAMPS.length; i++) {
    if (FLICKER_INDEX_SET.has(i)) continue;
    const lp = TILE_STREET_LAMPS[i];
    pushPool(pos, uv, lp.bulbX, lp.bulbZ, poolRadius, y);
  }

  const lampPoolGeo = new THREE.BufferGeometry();
  lampPoolGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  lampPoolGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  lampPoolGeo.computeBoundingSphere();

  // Single centered ground pool quad reused for each flicker-eligible lamp slot
  const sPos: number[] = [];
  const sUv: number[] = [];
  pushPool(sPos, sUv, 0, 0, poolRadius, y);
  const lampPoolSingleGeo = new THREE.BufferGeometry();
  lampPoolSingleGeo.setAttribute('position', new THREE.Float32BufferAttribute(sPos, 3));
  lampPoolSingleGeo.setAttribute('uv', new THREE.Float32BufferAttribute(sUv, 2));
  lampPoolSingleGeo.computeBoundingSphere();

  // Very subtle soft ambient bounce fills for the few darkest road zones (intersections & tile seams)
  const gPos: number[] = [];
  const gUv: number[] = [];
  const gapSpots: readonly [number, number, number][] = [
    [0, 0, 16.5],
    [0, -14, 11.5],
    [0, 14, 11.5],
    [-14, 0, 11.5],
    [14, 0, 11.5],
    [0, -70, 14.0],
    [0, 70, 14.0],
    [-70, 0, 14.0],
    [70, 0, 14.0],
  ];
  for (const [gx, gz, gr] of gapSpots) {
    pushPool(gPos, gUv, gx, gz, gr, 0.022);
  }
  const roadGapPoolGeo = new THREE.BufferGeometry();
  roadGapPoolGeo.setAttribute('position', new THREE.Float32BufferAttribute(gPos, 3));
  roadGapPoolGeo.setAttribute('uv', new THREE.Float32BufferAttribute(gUv, 2));
  roadGapPoolGeo.computeBoundingSphere();

  const poolTex = createLampGroundPoolTexture();
  const lampPoolMat = new THREE.MeshBasicMaterial({
    map: poolTex,
    transparent: true,
    opacity: 0.42,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    toneMapped: false,
    fog: true,
    side: THREE.DoubleSide,
  });

  const roadGapPoolMat = lampPoolMat.clone();
  roadGapPoolMat.opacity = 0.24;

  const flickerPoolMats = FLICKER_LAMP_INDICES.map(() => lampPoolMat.clone());

  // Small ruby-red reflectors / cat's-eye road studs on BOTH outer road edges (±9.48m)
  // AND BOTH sides of the concrete center dividers (±0.54m, just outside the ±0.36m divider toe).
  const bodyPos: number[] = [];
  const bodyNorm: number[] = [];
  const lensPos: number[] = [];
  const lensNorm: number[] = [];
  const along = [-64, -52, -40, -28, -16, 16, 28, 40, 52, 64];
  const offsets = [-9.48, -0.54, 0.54, 9.48];
  for (let ai = 0; ai < along.length; ai++) {
    const s = along[ai];
    for (let oi = 0; oi < offsets.length; oi++) {
      const off = offsets[oi];
      appendRoadStud(bodyPos, bodyNorm, lensPos, lensNorm, off, s, true);
      appendRoadStud(bodyPos, bodyNorm, lensPos, lensNorm, s, off, false);
    }
  }

  const roadStudBodyGeo = new THREE.BufferGeometry();
  roadStudBodyGeo.setAttribute('position', new THREE.Float32BufferAttribute(bodyPos, 3));
  roadStudBodyGeo.setAttribute('normal', new THREE.Float32BufferAttribute(bodyNorm, 3));
  roadStudBodyGeo.computeBoundingSphere();

  const roadStudLensGeo = new THREE.BufferGeometry();
  roadStudLensGeo.setAttribute('position', new THREE.Float32BufferAttribute(lensPos, 3));
  roadStudLensGeo.setAttribute('normal', new THREE.Float32BufferAttribute(lensNorm, 3));
  roadStudLensGeo.computeBoundingSphere();

  const roadStudBodyMat = new THREE.MeshStandardMaterial({
    color: 0x1e2024,
    roughness: 0.72,
    metalness: 0.45,
  });

  const roadStudLensMat = new THREE.MeshStandardMaterial({
    color: 0xd91a10,
    emissive: 0xff1106,
    emissiveIntensity: 0.08,
    roughness: 0.14,
    metalness: 0.1,
    toneMapped: false,
  });

  const setNightMode = (isNight: boolean) => {
    roadStudLensMat.emissiveIntensity = isNight ? 2.35 : 0.08;
    roadStudLensMat.color.setHex(isNight ? 0xff2216 : 0xb8160c);
  };

  const updateFlicker = (timeSec: number) => {
    for (let si = 0; si < FLICKER_LAMP_INDICES.length; si++) {
      flickerPoolMats[si].opacity = 0.42 * computeSlotFlicker(si, timeSec);
    }
  };

  const applyAnisotropy = (maxAnisotropy: number) => {
    poolTex.anisotropy = Math.max(1, Math.min(8, maxAnisotropy));
    poolTex.needsUpdate = true;
  };

  const dispose = () => {
    lampPoolGeo.dispose();
    roadGapPoolGeo.dispose();
    lampPoolSingleGeo.dispose();
    poolTex.dispose();
    lampPoolMat.dispose();
    roadGapPoolMat.dispose();
    for (const fm of flickerPoolMats) fm.dispose();
    roadStudBodyGeo.dispose();
    roadStudBodyMat.dispose();
    roadStudLensGeo.dispose();
    roadStudLensMat.dispose();
  };

  return {
    lampPoolGeo,
    lampPoolMat,
    roadGapPoolGeo,
    roadGapPoolMat,
    lampPoolSingleGeo,
    flickerPoolMats,
    roadStudBodyGeo,
    roadStudBodyMat,
    roadStudLensGeo,
    roadStudLensMat,
    setNightMode,
    updateFlicker,
    applyAnisotropy,
    dispose,
  };
}

// ------------------------------------------------------------------ strategic dynamic night light rig

interface RankedLamp {
  tx: number;
  tz: number;
  lampIdx: number;
  bx: number;
  by: number;
  bz: number;
  poleX: number;
  poleZ: number;
  distSq: number;
}

const LAMP_SPOT_COUNT = 2;

/**
 * Strategic real-time night lighting rig tuned for ultra-smooth 60 FPS with full cinematic look:
 *  - 2 pooled warm-white SpotLights (with realistic intermittent ballast flicker) snapped to nearest Street_Lamp.obj bulbs above traffic.
 *  - 2 wide, crisply diffused player headlight SpotLights tuned separately for exterior vs interior camera views.
 *  - Distant streetlamps & architectural wall-wash lighting are computed infinitely in envPbrShader.ts (zero extra lights).
 *
 * NOTE: Never toggles light `.visible` inside `update()` or mirror passes (uses `intensity = 0` instead)
 * to prevent Three.js mid-gameplay shader recompilation stutters.
 */
export class NightLightRig {
  private streetSpots: THREE.SpotLight[] = [];
  private spotInts: number[] = new Array(LAMP_SPOT_COUNT).fill(0);
  private headLeft: THREE.SpotLight;
  private headRight: THREE.SpotLight;
  private highFlashSpot: THREE.SpotLight;
  private headInt = 0;
  private flashInt = 0;
  private ranked: RankedLamp[] = Array.from({ length: LAMP_SPOT_COUNT }, () => ({
    tx: 0,
    tz: 0,
    lampIdx: 0,
    bx: 0,
    by: 8,
    bz: 0,
    poleX: 0,
    poleZ: 0,
    distSq: Infinity,
  }));

  constructor(scene: THREE.Scene) {
    for (let i = 0; i < LAMP_SPOT_COUNT; i++) {
      const spot = new THREE.SpotLight(0xffdfb0, 48, 56, Math.PI * 0.48, 1.0, 1.6);
      spot.castShadow = false;
      spot.visible = false;
      scene.add(spot);
      scene.add(spot.target);
      this.streetSpots.push(spot);
    }

    // Crisp dual projector headlights cleanly piercing night fog
    this.headLeft = new THREE.SpotLight(0xffecd2, 14.5, 36, Math.PI * 0.42, 0.92, 1.82);
    this.headLeft.castShadow = false;
    this.headLeft.visible = false;
    scene.add(this.headLeft);
    scene.add(this.headLeft.target);

    this.headRight = new THREE.SpotLight(0xffecd2, 14.5, 36, Math.PI * 0.42, 0.92, 1.82);
    this.headRight.castShadow = false;
    this.headRight.visible = false;
    scene.add(this.headRight);
    scene.add(this.headRight.target);

    // Wide, long-range crisp 6000K high-beam flash (zero shadow cost, toggled via intensity=0)
    this.highFlashSpot = new THREE.SpotLight(0xf0f6ff, 0, 88, Math.PI * 0.34, 0.85, 1.25);
    this.highFlashSpot.castShadow = false;
    this.highFlashSpot.visible = false;
    scene.add(this.highFlashSpot);
    scene.add(this.highFlashSpot.target);
  }

  setActive(active: boolean): void {
    for (let i = 0; i < this.streetSpots.length; i++) {
      this.streetSpots[i].visible = active;
    }
    this.headLeft.visible = active;
    this.headRight.visible = active;
    this.highFlashSpot.visible = active;
  }

  setMirrorPass(isMirror: boolean): void {
    for (let i = 0; i < this.streetSpots.length; i++) {
      this.streetSpots[i].intensity = isMirror ? 0 : this.spotInts[i];
    }
    const h = isMirror ? 0 : this.headInt;
    this.headLeft.intensity = h;
    this.headRight.intensity = h;
    this.highFlashSpot.intensity = isMirror ? 0 : this.flashInt;
  }

  update(
    px: number,
    pz: number,
    yawDeg: number,
    cellX: number,
    cellY: number,
    _braking: boolean,
    inCockpit: boolean,
    elapsedSec = 0,
    headSlotX = 0.68,
    headSlotY = 0.72,
    headSlotZ = 2.02,
    flashLevel = 0
  ): void {
    for (let i = 0; i < LAMP_SPOT_COUNT; i++) this.ranked[i].distSq = Infinity;

    const fwdRad = yawDeg * DEG;
    const fx = Math.sin(fwdRad);
    const fz = Math.cos(fwdRad);
    const rx = Math.cos(fwdRad);
    const rz = -Math.sin(fwdRad);

    const focusX = px + fx * 12;
    const focusZ = pz + fz * 12;

    for (let cx = cellX - 1; cx <= cellX + 1; cx++) {
      const tx = cx * BLOCK;
      for (let cy = cellY - 1; cy <= cellY + 1; cy++) {
        const tz = cy * BLOCK;
        for (let li = 0; li < TILE_STREET_LAMPS.length; li++) {
          const lp = TILE_STREET_LAMPS[li];
          const bx = tx + lp.bulbX;
          const bz = tz + lp.bulbZ;
          const dx = bx - focusX;
          const dz = bz - focusZ;
          const d2 = dx * dx + dz * dz;
          if (d2 >= this.ranked[LAMP_SPOT_COUNT - 1].distSq) continue;

          let slot = LAMP_SPOT_COUNT - 1;
          while (slot > 0 && d2 < this.ranked[slot - 1].distSq) {
            const dst = this.ranked[slot];
            const src = this.ranked[slot - 1];
            dst.tx = src.tx;
            dst.tz = src.tz;
            dst.lampIdx = src.lampIdx;
            dst.bx = src.bx;
            dst.by = src.by;
            dst.bz = src.bz;
            dst.poleX = src.poleX;
            dst.poleZ = src.poleZ;
            dst.distSq = src.distSq;
            slot--;
          }
          const cur = this.ranked[slot];
          cur.tx = tx;
          cur.tz = tz;
          cur.lampIdx = li;
          cur.bx = bx;
          cur.by = lp.bulbY;
          cur.bz = bz;
          cur.poleX = tx + lp.x;
          cur.poleZ = tz + lp.z;
          cur.distSq = d2;
        }
      }
    }

    for (let i = 0; i < LAMP_SPOT_COUNT; i++) {
      const s = this.streetSpots[i];
      const r = this.ranked[i];
      if (r.distSq < Infinity) {
        s.position.set(r.bx, r.by - 0.1, r.bz);
        s.target.position.set(r.bx, 0, r.bz);
        s.target.updateMatrixWorld();
        const flicker = isTileLampFlickering(r.tx, r.tz, r.lampIdx)
          ? computeLampFlicker(r.tx, r.tz, r.lampIdx, elapsedSec)
          : 1.0;
        const val = 48 * flicker;
        this.spotInts[i] = val;
        s.intensity = val;
      } else {
        this.spotInts[i] = 0;
        s.intensity = 0;
      }
    }

    // Headlight SpotLights: cast genuine light onto real 3D asphalt/walls from the car's actual headlamp slots
    const fl = Math.max(0, Math.min(1, flashLevel));
    const tgtDist = (inCockpit ? 19.0 : 14.5) + fl * 16.0;
    const beamDist = (inCockpit ? 42 : 30) + fl * 32.0;
    const beamInt = (inCockpit ? 18.0 : 15.0) + fl * 18.0;
    this.headInt = beamInt;
    const headBaseX = px + fx * headSlotZ;
    const headBaseZ = pz + fz * headSlotZ;
    const headTgtX = px + fx * tgtDist;
    const headTgtZ = pz + fz * tgtDist;

    this.headLeft.intensity = beamInt;
    this.headLeft.distance = beamDist;
    this.headLeft.angle = Math.PI * (0.42 + fl * 0.06);
    this.headLeft.position.set(headBaseX - rx * headSlotX, headSlotY, headBaseZ - rz * headSlotX);
    this.headLeft.target.position.set(headTgtX - rx * (inCockpit ? 2.2 : 1.85), 0.0, headTgtZ - rz * (inCockpit ? 2.2 : 1.85));
    this.headLeft.target.updateMatrixWorld();

    this.headRight.intensity = beamInt;
    this.headRight.distance = beamDist;
    this.headRight.angle = Math.PI * (0.42 + fl * 0.06);
    this.headRight.position.set(headBaseX + rx * headSlotX, headSlotY, headBaseZ + rz * headSlotX);
    this.headRight.target.position.set(headTgtX + rx * (inCockpit ? 2.2 : 1.85), 0.0, headTgtZ + rz * (inCockpit ? 2.2 : 1.85));
    this.headRight.target.updateMatrixWorld();

    // Bright wide high-beam flash illuminating full road width & far signage/buildings ahead
    this.flashInt = fl * 52.0;
    this.highFlashSpot.intensity = this.flashInt;
    if (fl > 0.01) {
      this.highFlashSpot.position.set(headBaseX, headSlotY + 0.14, headBaseZ);
      this.highFlashSpot.target.position.set(px + fx * 38.0, 0.35, pz + fz * 38.0);
      this.highFlashSpot.target.updateMatrixWorld();
    }
  }

  dispose(scene: THREE.Scene): void {
    for (const s of this.streetSpots) {
      scene.remove(s);
      scene.remove(s.target);
      s.dispose();
    }
    scene.remove(this.headLeft);
    scene.remove(this.headLeft.target);
    this.headLeft.dispose();
    scene.remove(this.headRight);
    scene.remove(this.headRight.target);
    this.headRight.dispose();
    scene.remove(this.highFlashSpot);
    scene.remove(this.highFlashSpot.target);
    this.highFlashSpot.dispose();
  }
}
