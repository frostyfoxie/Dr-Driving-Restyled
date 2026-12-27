import * as THREE from 'three';
import { attachCarReflectShader, CarReflectUniforms, createCarReflectUniforms } from './carReflectShader';
import { extractHoodGeometry } from './highPolyCars';
import type { CarLightState } from './highPolyCars';
import { loadImage, loadText } from './assetLoader';
import { createCarGroundLightRig, getSharedCarLightAssets } from './carLights';
import type { CarRigVisualState } from './carRigPhysics';

const BENTLEY_OBJ_URL = '/assets/cars/Bentley_Mulsanne.obj';
const BENTLEY_DIFFUSE_URL = '/assets/aistudio/Diffuse_68464dec.jpg';
const BENTLEY_ROUGHNESS_URL = '/assets/aistudio/Roughness_5fa73ceb.jpg';
const BENTLEY_BODY_MASK_URL = '/assets/aistudio/Body_Mask_32b784e6.jpg';

// Exact normalization from Cinema 4D units to Dr. Driving meters:
// Raw size: X=[-111.64, +111.64] (223.27), Y=[0.09, 150.01] (149.92), Z=[-267.60, +267.60] (535.21)
// Scaled: length ≈ 4.76m (halfLength 2.38), width ≈ 1.99m (mirrors incl.), height ≈ 1.335m, wheel radius ≈ 0.32m
const BENTLEY_SCALE = 0.0089;
const WHEEL_NAMES = ['FL', 'FR', 'RL', 'RR'] as const;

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

function parseIndex(tok: string, count: number): number {
  const i = parseInt(tok, 10) || 1;
  return i < 0 ? count + i : i - 1;
}

function makeTexture(source: HTMLCanvasElement, isColor: boolean): THREE.Texture {
  const tex = new THREE.Texture(source);
  tex.flipY = true;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function drawResized(img: HTMLImageElement, size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0, size, size);
  return c;
}

interface BentleyPbrSet {
  diffuseTex: THREE.Texture;
  normalTex: THREE.Texture;
  roughnessTex: THREE.Texture;
  metalnessTex: THREE.Texture;
  emissiveTex: THREE.Texture;
  reflectMaskTex: THREE.Texture;
}

/**
 * Generates crisp, VRAM-optimized 2K diffuse and 1K PBR/reflection masks from the authored
 * 4K Diffuse, Roughness, and Body_Mask maps. Separates champagne metallic clearcoat paint,
 * glossy dark windows, bright chrome trim/alloys, brake taillights, and matte rubber/underbody.
 */
function buildBentleyPbrMaps(
  diffuseImg: HTMLImageElement,
  roughImg: HTMLImageElement,
  bodyMaskImg: HTMLImageElement
): BentleyPbrSet {
  const diffCanvas = drawResized(diffuseImg, 2048);
  const diffuseTex = makeTexture(diffCanvas, true);

  const S = 1024;
  const diffLow = drawResized(diffuseImg, S).getContext('2d')!.getImageData(0, 0, S, S).data;
  const roughSrc = drawResized(roughImg, S).getContext('2d')!.getImageData(0, 0, S, S).data;
  const maskSrc = drawResized(bodyMaskImg, S).getContext('2d')!.getImageData(0, 0, S, S).data;

  const roughC = document.createElement('canvas');
  roughC.width = S;
  roughC.height = S;
  const roughCtx = roughC.getContext('2d')!;
  const roughOut = roughCtx.createImageData(S, S);

  const metalC = document.createElement('canvas');
  metalC.width = S;
  metalC.height = S;
  const metalCtx = metalC.getContext('2d')!;
  const metalOut = metalCtx.createImageData(S, S);

  const emisC = document.createElement('canvas');
  emisC.width = S;
  emisC.height = S;
  const emisCtx = emisC.getContext('2d')!;
  const emisOut = emisCtx.createImageData(S, S);

  const reflC = document.createElement('canvas');
  reflC.width = S;
  reflC.height = S;
  const reflCtx = reflC.getContext('2d')!;
  const reflOut = reflCtx.createImageData(S, S);

  const normC = document.createElement('canvas');
  normC.width = S;
  normC.height = S;
  const normCtx = normC.getContext('2d')!;
  const normOut = normCtx.createImageData(S, S);

  const heightField = new Float32Array(S * S);

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = y * S + x;
      const p = idx * 4;
      const dr = diffLow[p] / 255;
      const dg = diffLow[p + 1] / 255;
      const db = diffLow[p + 2] / 255;
      const lum = 0.299 * dr + 0.587 * dg + 0.114 * db;

      const rawRough = roughSrc[p] / 255;
      const bodyMask = maskSrc[p] / 255;
      const isPaint = bodyMask > 0.45;
      const isMatte = !isPaint && rawRough > 0.28;

      // Height field for crisp normal relief on grilles, panel seams & tire treads while keeping body paint smooth
      heightField[idx] = isPaint ? bodyMask * 0.4 + lum * 0.18 : lum * 0.65 - rawRough * 0.25;

      // PBR Roughness (painted body = warm metallic satin-gloss clearcoat, windows/chrome/alloys = extra crisp, tires = matte rubber)
      let roughVal: number;
      if (isPaint) {
        roughVal = 0.24 + rawRough * 0.22;
      } else if (isMatte) {
        roughVal = Math.max(0.68, 0.35 + rawRough * 0.65);
      } else {
        // Glossy glass, lenses, chrome trim, silver alloy rims
        const isAlloyRim = x > S * 0.72 && y < S * 0.56 && lum > 0.35;
        roughVal = isAlloyRim ? 0.12 : 0.06 + rawRough * 0.25;
      }
      const rByte = Math.max(10, Math.min(255, Math.round(roughVal * 255)));
      roughOut.data[p] = rByte;
      roughOut.data[p + 1] = rByte;
      roughOut.data[p + 2] = rByte;
      roughOut.data[p + 3] = 255;

      // PBR Metalness (keep painted body balanced metallic gold so horizontal surfaces never blow out to silver/chrome)
      let metalVal: number;
      if (isPaint) {
        metalVal = 0.42 * bodyMask;
      } else if (isMatte) {
        metalVal = 0.04;
      } else {
        // Bright silver chrome/rims = high metalness; dark tinted glass = low metalness
        const sat = Math.max(dr, dg, db) - Math.min(dr, dg, db);
        metalVal = lum > 0.36 && sat < 0.18 ? 0.86 : 0.14;
      }
      const mByte = Math.max(0, Math.min(255, Math.round(metalVal * 255)));
      metalOut.data[p] = mByte;
      metalOut.data[p + 1] = mByte;
      metalOut.data[p + 2] = mByte;
      metalOut.data[p + 3] = 255;

      // Rear taillight brake glow mask (vivid red tail lamps near bottom-left/center-rear of atlas)
      const inRearZone = y > S * 0.82 && x < S * 0.52;
      const isTailRed = inRearZone && !isPaint && dr > 0.42 && dr > dg * 1.85 && dr > db * 1.85;
      if (isTailRed) {
        emisOut.data[p] = Math.round(Math.min(1, dr * 1.15) * 255);
        emisOut.data[p + 1] = Math.round(dg * 0.25 * 255);
        emisOut.data[p + 2] = Math.round(db * 0.15 * 255);
      } else {
        emisOut.data[p] = 0;
        emisOut.data[p + 1] = 0;
        emisOut.data[p + 2] = 0;
      }
      emisOut.data[p + 3] = 255;

      // Reflection Shader Mask: R = paint, G = glossy glass/chrome/alloys, B = flake mask
      const reflPaint = isPaint ? Math.round(bodyMask * 210) : 0;
      const reflGloss = !isPaint && !isMatte ? Math.round((1.0 - Math.min(1, rawRough * 2.4)) * 225) : 0;
      reflOut.data[p] = reflPaint;
      reflOut.data[p + 1] = reflGloss;
      reflOut.data[p + 2] = reflPaint;
      reflOut.data[p + 3] = 255;
    }
  }

  // Tangent-space normal map matching flipY = true (+V points upward toward -y)
  const str = 2.0;
  for (let y = 0; y < S; y++) {
    const yu = Math.max(0, y - 1);
    const yd = Math.min(S - 1, y + 1);
    for (let x = 0; x < S; x++) {
      const xl = Math.max(0, x - 1);
      const xr = Math.min(S - 1, x + 1);
      const dx = (heightField[y * S + xl] - heightField[y * S + xr]) * str;
      const dy = (heightField[yu * S + x] - heightField[yd * S + x]) * str;
      const len = Math.hypot(dx, dy, 1.0);
      const p = (y * S + x) * 4;
      normOut.data[p] = Math.round(((dx / len) * 0.5 + 0.5) * 255);
      normOut.data[p + 1] = Math.round(((dy / len) * 0.5 + 0.5) * 255);
      normOut.data[p + 2] = Math.round(((1.0 / len) * 0.5 + 0.5) * 255);
      normOut.data[p + 3] = 255;
    }
  }

  roughCtx.putImageData(roughOut, 0, 0);
  metalCtx.putImageData(metalOut, 0, 0);
  emisCtx.putImageData(emisOut, 0, 0);
  reflCtx.putImageData(reflOut, 0, 0);
  normCtx.putImageData(normOut, 0, 0);

  return {
    diffuseTex,
    normalTex: makeTexture(normC, false),
    roughnessTex: makeTexture(roughC, false),
    metalnessTex: makeTexture(metalC, false),
    emissiveTex: makeTexture(emisC, true),
    reflectMaskTex: makeTexture(reflC, false),
  };
}

interface ParsedWheelData {
  pivot: [number, number, number];
  geo: THREE.BufferGeometry;
}

export interface BentleyCarAssets {
  bodyGeo: THREE.BufferGeometry;
  wheels: ParsedWheelData[];
  playerMat: THREE.MeshPhysicalMaterial;
  playerMatMirror: THREE.MeshPhysicalMaterial;
  playerBrakeMat: THREE.MeshPhysicalMaterial;
  playerBrakeMatMirror: THREE.MeshPhysicalMaterial;
  trafficMat: THREE.MeshPhysicalMaterial;
  trafficMatMirror: THREE.MeshPhysicalMaterial;
  trafficBrakeMat: THREE.MeshPhysicalMaterial;
  trafficBrakeMatMirror: THREE.MeshPhysicalMaterial;
  reflectUniforms: CarReflectUniforms;
  setCustomColor: (hex: string | null) => void;
  setNightMode: (isNight: boolean) => void;
  createRig: () => BentleyCarRig;
  applyAnisotropy: (maxAnisotropy: number) => void;
  dispose: () => void;
}

export interface BentleyCarRig {
  root: THREE.Group;
  setState: (
    x: number,
    z: number,
    yawRad: number,
    spinRad: number,
    braking: boolean,
    mirrored: boolean,
    isPlayer: boolean,
    castShadow: boolean,
    receiveShadow: boolean,
    lights?: CarLightState,
    hoodOnly?: boolean,
    rig?: CarRigVisualState
  ) => void;
}

function parseBentleyObj(text: string): {
  bodyGeo: THREE.BufferGeometry;
  wheels: ParsedWheelData[];
} {
  const v: [number, number, number][] = [];
  const vt: [number, number][] = [];
  const vn: [number, number, number][] = [];

  interface RawFace {
    obj: string;
    verts: [number, number, number][];
  }
  const faces: RawFace[] = [];
  const wheelBounds: Record<string, { min: [number, number, number]; max: [number, number, number] }> = {};
  let curObj = 'Body';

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
    } else if (head === 'o') {
      curObj = p[1] || 'Body';
    } else if (head === 'f') {
      const n = p.length - 1;
      if (n < 3) continue;
      const verts: [number, number, number][] = [];
      for (let k = 1; k <= n; k++) {
        const sub = p[k].split('/');
        const vi = parseIndex(sub[0], v.length);
        const ti = sub[1] ? parseIndex(sub[1], vt.length) : -1;
        const ni = sub[2] ? parseIndex(sub[2], vn.length) : -1;
        verts.push([vi, ti, ni]);

        if ((WHEEL_NAMES as readonly string[]).includes(curObj)) {
          const pt = v[vi];
          if (pt) {
            let b = wheelBounds[curObj];
            if (!b) {
              b = { min: [pt[0], pt[1], pt[2]], max: [pt[0], pt[1], pt[2]] };
              wheelBounds[curObj] = b;
            } else {
              if (pt[0] < b.min[0]) b.min[0] = pt[0];
              if (pt[1] < b.min[1]) b.min[1] = pt[1];
              if (pt[2] < b.min[2]) b.min[2] = pt[2];
              if (pt[0] > b.max[0]) b.max[0] = pt[0];
              if (pt[1] > b.max[1]) b.max[1] = pt[1];
              if (pt[2] > b.max[2]) b.max[2] = pt[2];
            }
          }
        }
      }
      for (let t = 1; t < n - 1; t++) {
        faces.push({
          obj: curObj,
          verts: [verts[0], verts[t], verts[t + 1]],
        });
      }
    }
  }

  const wheelCenterRaw: Record<string, [number, number, number]> = {};
  for (const wn of WHEEL_NAMES) {
    const b = wheelBounds[wn];
    if (b) {
      wheelCenterRaw[wn] = [
        (b.min[0] + b.max[0]) * 0.5,
        (b.min[1] + b.max[1]) * 0.5,
        (b.min[2] + b.max[2]) * 0.5,
      ];
    }
  }

  const bodyBuf = makeBuf();
  const wheelBufs: Record<string, RawBuf> = {};
  for (const wn of WHEEL_NAMES) wheelBufs[wn] = makeBuf();

  for (let fi = 0; fi < faces.length; fi++) {
    const f = faces[fi];
    const isWheel = (WHEEL_NAMES as readonly string[]).includes(f.obj);
    const dst = isWheel ? wheelBufs[f.obj] : bodyBuf;
    const wc = isWheel ? wheelCenterRaw[f.obj] ?? [0, 0, 0] : null;
    const rawPts = f.verts.map((idx) => v[idx[0]] || ([0, 0, 0] as [number, number, number]));

    const ax = rawPts[1][0] - rawPts[0][0];
    const ay = rawPts[1][1] - rawPts[0][1];
    const az = rawPts[1][2] - rawPts[0][2];
    const bx = rawPts[2][0] - rawPts[0][0];
    const by = rawPts[2][1] - rawPts[0][1];
    const bz = rawPts[2][2] - rawPts[0][2];
    let fnx = ay * bz - az * by;
    let fny = az * bx - ax * bz;
    let fnz = ax * by - ay * bx;
    const flen = Math.hypot(fnx, fny, fnz) || 1;
    fnx /= flen;
    fny /= flen;
    fnz /= flen;

    for (let k = 0; k < 3; k++) {
      const [vi, ti, ni] = f.verts[k];
      const rp = v[vi] || [0, 0, 0];
      const uv = ti >= 0 && vt[ti] ? vt[ti] : [0, 0];
      const rn = ni >= 0 && vn[ni] ? vn[ni] : [fnx, fny, fnz];
      let nx = rn[0];
      let ny = rn[1];
      let nz = rn[2];
      const nl = Math.hypot(nx, ny, nz);
      if (nl < 0.05) {
        nx = fnx;
        ny = fny;
        nz = fnz;
      } else {
        nx /= nl;
        ny /= nl;
        nz /= nl;
      }

      if (wc) {
        dst.pos.push((rp[0] - wc[0]) * BENTLEY_SCALE, (rp[1] - wc[1]) * BENTLEY_SCALE, (rp[2] - wc[2]) * BENTLEY_SCALE);
      } else {
        dst.pos.push(rp[0] * BENTLEY_SCALE, rp[1] * BENTLEY_SCALE, rp[2] * BENTLEY_SCALE);
      }
      dst.norm.push(nx, ny, nz);
      dst.uv.push(uv[0], uv[1]);
    }
  }

  const wheels: ParsedWheelData[] = [];
  for (const wn of WHEEL_NAMES) {
    const wc = wheelCenterRaw[wn];
    if (!wc || wheelBufs[wn].pos.length === 0) continue;
    wheels.push({
      pivot: [wc[0] * BENTLEY_SCALE, wc[1] * BENTLEY_SCALE, wc[2] * BENTLEY_SCALE],
      geo: toGeometry(wheelBufs[wn]),
    });
  }

  return {
    bodyGeo: toGeometry(bodyBuf),
    wheels,
  };
}

export async function loadBentleyCar(onTick?: () => void): Promise<BentleyCarAssets> {
  const tickP = <T>(p: Promise<T>): Promise<T> =>
    p.then((v) => {
      onTick?.();
      return v;
    });

  const [objText, diffuseImg, roughImg, bodyMaskImg] = await Promise.all([
    tickP(loadText(BENTLEY_OBJ_URL)),
    tickP(loadImage(BENTLEY_DIFFUSE_URL)),
    tickP(loadImage(BENTLEY_ROUGHNESS_URL)),
    tickP(loadImage(BENTLEY_BODY_MASK_URL)),
  ]);

  const parsed = parseBentleyObj(objText);
  const pbr = buildBentleyPbrMaps(diffuseImg, roughImg, bodyMaskImg);

  // Rolls-Royce two-tone Bentley Mulsanne:
  // - Front hood, roof, and rear trunk lid locked in mirror chrome silvery finish
  // - Lower body defaults to Imperial Metallic Gold (#d4a23e) & customizable from garage
  const reflectUniforms = createCarReflectUniforms(true, {
    envLod: 0.14,
    clearcoatStrength: 1.25,
    flakeStrength: 0.36,
    reflectMask: pbr.reflectMaskTex,
    paintMode: 2,
    initialColor: '#d4a23e',
  });

  const baseMatParams: THREE.MeshPhysicalMaterialParameters = {
    color: 0xffffff,
    map: pbr.diffuseTex,
    normalMap: pbr.normalTex,
    normalScale: new THREE.Vector2(0.28, 0.28),
    roughnessMap: pbr.roughnessTex,
    metalnessMap: pbr.metalnessTex,
    emissive: new THREE.Color(0xff2814),
    emissiveMap: pbr.emissiveTex,
    emissiveIntensity: 0.25,
    roughness: 1.0,
    metalness: 1.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    reflectivity: 1.0,
    envMapIntensity: 1.48,
    side: THREE.FrontSide,
    depthWrite: true,
  };

  // Player materials (always run GTA clearcoat + Rolls-Royce chrome two-tone shader)
  const playerMat = new THREE.MeshPhysicalMaterial(baseMatParams);
  attachCarReflectShader(playerMat, reflectUniforms, true);
  const playerMatMirror = playerMat.clone();
  playerMatMirror.side = THREE.DoubleSide;
  attachCarReflectShader(playerMatMirror, reflectUniforms, true);

  const playerBrakeMat = playerMat.clone();
  playerBrakeMat.emissiveIntensity = 1.95;
  attachCarReflectShader(playerBrakeMat, reflectUniforms, true);
  const playerBrakeMatMirror = playerBrakeMat.clone();
  playerBrakeMatMirror.side = THREE.DoubleSide;
  attachCarReflectShader(playerBrakeMatMirror, reflectUniforms, true);

  // Traffic materials share the glossy clearcoat setup + lighting mood refs (no custom player color bleed)
  const trafficReflectUniforms = createCarReflectUniforms(true, {
    envLod: 0.18,
    clearcoatStrength: 1.15,
    flakeStrength: 0.25,
    reflectMask: pbr.reflectMaskTex,
    paintMode: 2,
    initialColor: '#d4a23e',
  });
  trafficReflectUniforms.uSunDir = reflectUniforms.uSunDir;
  trafficReflectUniforms.uSunColor = reflectUniforms.uSunColor;
  trafficReflectUniforms.uSkyTop = reflectUniforms.uSkyTop;
  trafficReflectUniforms.uSkyHorizon = reflectUniforms.uSkyHorizon;
  trafficReflectUniforms.uGroundColor = reflectUniforms.uGroundColor;
  const trafficMat = new THREE.MeshPhysicalMaterial({ ...baseMatParams, envMapIntensity: 1.38 });
  attachCarReflectShader(trafficMat, trafficReflectUniforms, true);
  const trafficMatMirror = trafficMat.clone();
  trafficMatMirror.side = THREE.DoubleSide;
  attachCarReflectShader(trafficMatMirror, trafficReflectUniforms, true);

  const trafficBrakeMat = trafficMat.clone();
  trafficBrakeMat.emissiveIntensity = 1.95;
  attachCarReflectShader(trafficBrakeMat, trafficReflectUniforms, true);
  const trafficBrakeMatMirror = trafficBrakeMat.clone();
  trafficBrakeMatMirror.side = THREE.DoubleSide;
  attachCarReflectShader(trafficBrakeMatMirror, trafficReflectUniforms, true);

  let isNightActive = false;

  // Side-only crisp pixelated yellow/amber LED turn-signal strips (rear outer corners only, zero center light)
  const sharedCarLights = getSharedCarLightAssets();
  const turnGeo = new THREE.PlaneGeometry(0.24, 0.085);
  const turnMat = new THREE.MeshBasicMaterial({
    map: sharedCarLights.ledTurnEmissive,
    color: new THREE.Color(0xffc000),
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
  });

  const hoodGeo = extractHoodGeometry(parsed.bodyGeo, {
    minZ: 0.58,
    maxY: 1.05,
    minY: 0.62,
    maxAbsX: 0.96,
    minNormalY: 0.14,
  });

  const createRig = (): BentleyCarRig => {
    const root = new THREE.Group();
    root.rotation.order = 'YXZ';
    root.visible = false;

    const chassisGroup = new THREE.Group();
    chassisGroup.rotation.order = 'ZXY';
    root.add(chassisGroup);

    const bodyMesh = new THREE.Mesh(parsed.bodyGeo, trafficMat);
    bodyMesh.frustumCulled = true;
    chassisGroup.add(bodyMesh);

    const hoodMesh = hoodGeo ? new THREE.Mesh(hoodGeo, playerMat) : null;
    if (hoodMesh) {
      hoodMesh.frustumCulled = false;
      hoodMesh.castShadow = false;
      hoodMesh.receiveShadow = false;
      hoodMesh.visible = false;
      chassisGroup.add(hoodMesh);
    }

    // Short diffused headlight wash & brake-only twin-side crimson wash (flat on road)
    const groundLights = createCarGroundLightRig(2.38, -2.42, 1.06);
    root.add(groundLights.group);

    // Side-only rear yellow/amber LED turn signals (+X = left, -X = right)
    const turnLMesh = new THREE.Mesh(turnGeo, turnMat);
    turnLMesh.position.set(0.68, 0.73, -2.39);
    turnLMesh.rotation.y = Math.PI;
    turnLMesh.visible = false;
    chassisGroup.add(turnLMesh);

    const turnRMesh = new THREE.Mesh(turnGeo, turnMat);
    turnRMesh.position.set(-0.68, 0.73, -2.39);
    turnRMesh.rotation.y = Math.PI;
    turnRMesh.visible = false;
    chassisGroup.add(turnRMesh);

    const steerGroups: THREE.Group[] = [];
    const wheelGroups: THREE.Group[] = [];
    const wheelMeshes: THREE.Mesh[] = [];
    for (const w of parsed.wheels) {
      const wg = new THREE.Group();
      const wm = new THREE.Mesh(w.geo, trafficMat);
      wm.frustumCulled = true;
      wm.castShadow = false;
      wm.receiveShadow = false;
      wg.add(wm);
      if (w.pivot[2] > 0) {
        const sg = new THREE.Group();
        sg.position.set(w.pivot[0], w.pivot[1], w.pivot[2]);
        sg.add(wg);
        root.add(sg);
        steerGroups.push(sg);
      } else {
        wg.position.set(w.pivot[0], w.pivot[1], w.pivot[2]);
        root.add(wg);
      }
      wheelGroups.push(wg);
      wheelMeshes.push(wm);
    }

    let prevMirrored: boolean | null = null;
    let prevPlayer: boolean | null = null;
    let prevCast: boolean | null = null;
    let prevRecv: boolean | null = null;
    let prevHoodOnly: boolean | null = null;
    let prevBrake = false;
    let prevBlinkL = false;
    let prevBlinkR = false;

    return {
      root,
      setState: (x, z, yawRad, spinRad, braking, mirrored, isPlayer, castShadow, receiveShadow, lights, hoodOnly = false, rig) => {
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
            bodyMesh.visible = false;
            turnLMesh.visible = false;
            turnRMesh.visible = false;
            for (let i = 0; i < wheelGroups.length; i++) wheelGroups[i].visible = false;
            if (hoodMesh) hoodMesh.visible = true;
          }
          const headOn = !mirrored && (lights?.headlightsOn ?? isNightActive);
          groundLights.update(headOn, false, false, 1.0);
          return;
        }

        const isBraking = lights ? lights.braking : braking;
        const blinkL = Boolean(lights && lights.turnLeft && lights.blinkOn);
        const blinkR = Boolean(lights && lights.turnRight && lights.blinkOn);
        const headOn = !mirrored && (lights?.headlightsOn ?? isNightActive);
        // Red brake lights & ground wash ONLY when braking
        const tailOn = !mirrored && isBraking;

        if (prevHoodOnly !== false) {
          prevHoodOnly = false;
          bodyMesh.visible = true;
          for (let i = 0; i < wheelGroups.length; i++) wheelGroups[i].visible = true;
          if (hoodMesh) hoodMesh.visible = false;
        }

        turnLMesh.visible = !mirrored && blinkL;
        turnRMesh.visible = !mirrored && blinkR;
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
          prevPlayer === isPlayer &&
          prevCast === castShadow &&
          prevRecv === receiveShadow &&
          prevBrake === isBraking &&
          prevBlinkL === blinkL &&
          prevBlinkR === blinkR
        ) {
          return;
        }
        prevMirrored = mirrored;
        prevPlayer = isPlayer;
        prevCast = castShadow;
        prevRecv = receiveShadow;
        prevBrake = isBraking;
        prevBlinkL = blinkL;
        prevBlinkR = blinkR;

        const bodyMaterial = isPlayer
          ? isBraking
            ? mirrored ? playerBrakeMatMirror : playerBrakeMat
            : mirrored ? playerMatMirror : playerMat
          : isBraking
          ? mirrored ? trafficBrakeMatMirror : trafficBrakeMat
          : mirrored ? trafficMatMirror : trafficMat;

        const wheelMaterial = isPlayer
          ? mirrored ? playerMatMirror : playerMat
          : mirrored ? trafficMatMirror : trafficMat;

        bodyMesh.material = bodyMaterial;
        bodyMesh.castShadow = false;
        bodyMesh.receiveShadow = receiveShadow;

        for (let i = 0; i < wheelMeshes.length; i++) {
          wheelMeshes[i].material = wheelMaterial;
        }
      },
    };
  };

  const applyAnisotropy = (maxAnisotropy: number) => {
    const aniso = Math.max(1, Math.min(8, maxAnisotropy));
    for (const t of [pbr.diffuseTex, pbr.normalTex, pbr.roughnessTex, pbr.metalnessTex, pbr.emissiveTex, pbr.reflectMaskTex]) {
      t.anisotropy = aniso;
      t.needsUpdate = true;
    }
  };

  const dispose = () => {
    parsed.bodyGeo.dispose();
    hoodGeo?.dispose();
    for (const w of parsed.wheels) w.geo.dispose();
    for (const m of [
      playerMat,
      playerMatMirror,
      playerBrakeMat,
      playerBrakeMatMirror,
      trafficMat,
      trafficMatMirror,
      trafficBrakeMat,
      trafficBrakeMatMirror,
      turnMat,
    ]) {
      m.dispose();
    }
    turnGeo.dispose();
    for (const t of [pbr.diffuseTex, pbr.normalTex, pbr.roughnessTex, pbr.metalnessTex, pbr.emissiveTex, pbr.reflectMaskTex]) {
      t.dispose();
    }
  };

  return {
    ...parsed,
    playerMat,
    playerMatMirror,
    playerBrakeMat,
    playerBrakeMatMirror,
    trafficMat,
    trafficMatMirror,
    trafficBrakeMat,
    trafficBrakeMatMirror,
    reflectUniforms,
    setCustomColor: (hex: string | null) => {
      // Only tints lower body; upper front hood, roof & rear trunk remain locked chrome silver
      reflectUniforms.uCustomColor.value.set(hex || '#d4a23e');
      reflectUniforms.uUseCustomColor.value = 1.0;
    },
    setNightMode: (isNight: boolean) => {
      isNightActive = isNight;
      // Red brake lights stay dark/off when NOT braking even at night
      const runEm = 0.04;
      const brkEm = isNight ? 2.85 : 1.95;
      playerMat.emissiveIntensity = runEm;
      playerMatMirror.emissiveIntensity = runEm;
      trafficMat.emissiveIntensity = runEm;
      trafficMatMirror.emissiveIntensity = runEm;
      playerBrakeMat.emissiveIntensity = brkEm;
      playerBrakeMatMirror.emissiveIntensity = brkEm;
      trafficBrakeMat.emissiveIntensity = brkEm;
      trafficBrakeMatMirror.emissiveIntensity = brkEm;
    },
    createRig,
    applyAnisotropy,
    dispose,
  };
}
