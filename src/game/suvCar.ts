import * as THREE from 'three';
import { attachCarReflectShader, CarReflectUniforms, createCarReflectUniforms } from './carReflectShader';
import { extractHoodGeometry } from './highPolyCars';
import type { CarLightState } from './highPolyCars';
import { loadImage, loadText } from './assetLoader';
import { createCarGroundLightRig, getSharedCarLightAssets } from './carLights';
import type { CarRigVisualState } from './carRigPhysics';

const SUV_OBJ_URL = '/assets/cars/Suv_4x4.obj';
const SUV_BODY_TEX_URL = '/assets/aistudio/SUVBlack_96e1adbc.png';
const SUV_WHEEL_TEX_URL = '/assets/aistudio/wheel_E_Diffuse_c77a9cb7.png';
const SUV_LIGHTS_TEX_URL = '/assets/aistudio/lights_0_a12d5a72.png';

// Exact normalization from Cinema 4D units to Dr. Driving meters:
// Raw size: X=[35.5, 987.2] (951.7), Y=[75.1, 873.1] (798.1), Z=[-1496.1, 625.0] (2121.1)
// Scaled: length ≈ 4.41m, width ≈ 1.98m (mirrors incl.), height ≈ 1.66m, wheel radius ≈ 0.36m
const SUV_SCALE = 0.00208;
const SUV_CENTER_X = (35.47 + 987.169) * 0.5;
const SUV_MIN_Y = 75.061;
const SUV_CENTER_Z = (-1496.105 + 625.003) * 0.5;

const WHEEL_NAMES = ['FL_2', 'FR_2', 'RL_1', 'RR_1'] as const;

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

function makeColorTex(img: HTMLImageElement | HTMLCanvasElement): THREE.Texture {
  const tex = new THREE.Texture(img);
  tex.flipY = true;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

interface ParsedWheelData {
  pivot: [number, number, number];
  tireGeo: THREE.BufferGeometry;
  hubGeo: THREE.BufferGeometry | null;
}

export interface SuvCarAssets {
  bodyPaintGeo: THREE.BufferGeometry;
  glassGeo: THREE.BufferGeometry | null;
  frontLightsGeo: THREE.BufferGeometry | null;
  rearLightsGeo: THREE.BufferGeometry | null;
  wheels: ParsedWheelData[];
  paintMat: THREE.MeshPhysicalMaterial;
  paintMatMirror: THREE.MeshPhysicalMaterial;
  glassMat: THREE.MeshPhysicalMaterial;
  glassMatMirror: THREE.MeshPhysicalMaterial;
  frontLightMat: THREE.MeshPhysicalMaterial;
  frontLightMatMirror: THREE.MeshPhysicalMaterial;
  rearLightOffMat: THREE.MeshPhysicalMaterial;
  rearLightOffMatMirror: THREE.MeshPhysicalMaterial;
  rearLightOnMat: THREE.MeshPhysicalMaterial;
  rearLightOnMatMirror: THREE.MeshPhysicalMaterial;
  wheelMat: THREE.MeshStandardMaterial;
  wheelMatMirror: THREE.MeshStandardMaterial;
  paintReflectUniforms: CarReflectUniforms;
  glassReflectUniforms: CarReflectUniforms;
  setCustomColor: (hex: string | null) => void;
  setNightMode: (isNight: boolean) => void;
  createRig: () => SuvCarRig;
  applyAnisotropy: (maxAnisotropy: number) => void;
  dispose: () => void;
}

export interface SuvCarRig {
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

function parseSuvObj(text: string): {
  bodyPaintGeo: THREE.BufferGeometry;
  glassGeo: THREE.BufferGeometry | null;
  frontLightsGeo: THREE.BufferGeometry | null;
  rearLightsGeo: THREE.BufferGeometry | null;
  rearLightsRGeo: THREE.BufferGeometry | null;
  wheels: ParsedWheelData[];
} {
  const v: [number, number, number][] = [];
  const vt: [number, number][] = [];
  const vn: [number, number, number][] = [];

  // First pass: collect vertices, UVs, normals, and raw faces grouped by object + material
  interface RawFace {
    obj: string;
    mtl: string;
    verts: [number, number, number][]; // [vi, ti, ni]
  }
  const faces: RawFace[] = [];
  const wheelBounds: Record<string, { min: [number, number, number]; max: [number, number, number] }> = {};
  const wheelHubVerts: Record<string, Set<number>> = {};

  let curObj = 'SUV_Body';
  let curMtl = 'SUVBlack';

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
      curObj = p[1] || 'SUV_Body';
    } else if (head === 'usemtl') {
      curMtl = p[1] || 'SUVBlack';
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
          if (curMtl === 'wheel_E_Diffuse') {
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
          } else {
            let hs = wheelHubVerts[curObj];
            if (!hs) {
              hs = new Set<number>();
              wheelHubVerts[curObj] = hs;
            }
            hs.add(vi);
          }
        }
      }
      // Triangulate n-gons (handles Cinema 4D quads cleanly)
      for (let t = 1; t < n - 1; t++) {
        faces.push({
          obj: curObj,
          mtl: curMtl,
          verts: [verts[0], verts[t], verts[t + 1]],
        });
      }
    }
  }

  // Compute exact wheel centers & true axle yaw angles so all 4 wheels spin with zero wobble
  const wheelCenterRaw: Record<string, [number, number, number]> = {};
  const wheelUnYawRad: Record<string, number> = {};
  for (const wn of WHEEL_NAMES) {
    const b = wheelBounds[wn];
    if (b) {
      const wc: [number, number, number] = [
        (b.min[0] + b.max[0]) * 0.5,
        (b.min[1] + b.max[1]) * 0.5,
        (b.min[2] + b.max[2]) * 0.5,
      ];
      wheelCenterRaw[wn] = wc;
      const hs = wheelHubVerts[wn];
      if (hs && hs.size > 0) {
        let sx = 0;
        let sz = 0;
        hs.forEach((idx) => {
          const pt = v[idx];
          if (pt) {
            sx += pt[0];
            sz += pt[2];
          }
        });
        let dx = sx / hs.size - wc[0];
        let dz = sz / hs.size - wc[2];
        if (dx < 0) {
          dx = -dx;
          dz = -dz;
        }
        wheelUnYawRad[wn] = Math.atan2(dz, dx);
      } else {
        wheelUnYawRad[wn] = 0;
      }
    }
  }

  const bodyPaint = makeBuf();
  const glass = makeBuf();
  const frontLights = makeBuf();
  const rearLightsL = makeBuf();
  const rearLightsR = makeBuf();
  const wheelTireBufs: Record<string, RawBuf> = {};
  const wheelHubBufs: Record<string, RawBuf> = {};
  for (const wn of WHEEL_NAMES) {
    wheelTireBufs[wn] = makeBuf();
    wheelHubBufs[wn] = makeBuf();
  }

  const toWorld = (pt: [number, number, number]): [number, number, number] => [
    (pt[0] - SUV_CENTER_X) * SUV_SCALE,
    (pt[1] - SUV_MIN_Y) * SUV_SCALE,
    (pt[2] - SUV_CENTER_Z) * SUV_SCALE,
  ];

  for (let fi = 0; fi < faces.length; fi++) {
    const f = faces[fi];
    const isWheel = (WHEEL_NAMES as readonly string[]).includes(f.obj);
    const rawPts = f.verts.map((idx) => v[idx[0]] || ([0, 0, 0] as [number, number, number]));

    // Face normal fallback if vertex normal missing or zero-length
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

    let dst: RawBuf;
    let wc: [number, number, number] | null = null;
    let cosY = 1;
    let sinY = 0;

    if (isWheel) {
      wc = wheelCenterRaw[f.obj] ?? [0, 0, 0];
      const rad = wheelUnYawRad[f.obj] || 0;
      cosY = Math.cos(rad);
      sinY = Math.sin(rad);
      dst = f.mtl === 'wheel_E_Diffuse' ? wheelTireBufs[f.obj] : wheelHubBufs[f.obj];
    } else if (f.mtl === 'Glass') {
      dst = glass;
    } else if (f.mtl === 'lights_0') {
      const avgZ = (rawPts[0][2] + rawPts[1][2] + rawPts[2][2]) / 3;
      const avgX = (rawPts[0][0] + rawPts[1][0] + rawPts[2][0]) / 3;
      if (avgZ >= SUV_CENTER_Z) dst = frontLights;
      else dst = avgX >= SUV_CENTER_X ? rearLightsL : rearLightsR;
    } else {
      dst = bodyPaint;
    }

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
        // Local wheel space centered at wheel pivot, un-rotated to spin cleanly straight
        const lx = rp[0] - wc[0];
        const ly = rp[1] - wc[1];
        const lz = rp[2] - wc[2];
        const rx = lx * cosY + lz * sinY;
        const rz = -lx * sinY + lz * cosY;
        dst.pos.push(rx * SUV_SCALE, ly * SUV_SCALE, rz * SUV_SCALE);

        const rnx = nx * cosY + nz * sinY;
        const rnz = -nx * sinY + nz * cosY;
        dst.norm.push(rnx, ny, rnz);
      } else {
        const wp = toWorld(rp);
        dst.pos.push(wp[0], wp[1], wp[2]);
        dst.norm.push(nx, ny, nz);
      }
      dst.uv.push(uv[0], uv[1]);
    }
  }

  const wheels: ParsedWheelData[] = [];
  for (const wn of WHEEL_NAMES) {
    const wc = wheelCenterRaw[wn];
    if (!wc || wheelTireBufs[wn].pos.length === 0) continue;
    wheels.push({
      pivot: toWorld(wc),
      tireGeo: toGeometry(wheelTireBufs[wn]),
      hubGeo: wheelHubBufs[wn].pos.length > 0 ? toGeometry(wheelHubBufs[wn]) : null,
    });
  }

  return {
    bodyPaintGeo: toGeometry(bodyPaint),
    glassGeo: glass.pos.length > 0 ? toGeometry(glass) : null,
    frontLightsGeo: frontLights.pos.length > 0 ? toGeometry(frontLights) : null,
    rearLightsGeo: rearLightsL.pos.length > 0 ? toGeometry(rearLightsL) : null,
    rearLightsRGeo: rearLightsR.pos.length > 0 ? toGeometry(rearLightsR) : null,
    wheels,
  };
}

export async function loadSuvCar(onTick?: () => void): Promise<SuvCarAssets> {
  const tickP = <T>(p: Promise<T>): Promise<T> =>
    p.then((v) => {
      onTick?.();
      return v;
    });

  const [objText, bodyImg, wheelImg, lightsImg] = await Promise.all([
    tickP(loadText(SUV_OBJ_URL)),
    tickP(loadImage(SUV_BODY_TEX_URL)),
    tickP(loadImage(SUV_WHEEL_TEX_URL)),
    tickP(loadImage(SUV_LIGHTS_TEX_URL)),
  ]);

  const parsed = parseSuvObj(objText);
  const bodyTex = makeColorTex(bodyImg);
  const wheelTex = makeColorTex(wheelImg);
  const lightsTex = makeColorTex(lightsImg);

  // Glossy metallic SUV clearcoat paint with GTA-style horizon reflections & instant custom recoloring
  const paintReflectUniforms = createCarReflectUniforms(true, {
    envLod: 0.16,
    clearcoatStrength: 1.22,
    flakeStrength: 0.34,
    paintMode: 0,
  });
  const paintMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: bodyTex,
    roughness: 0.15,
    metalness: 0.72,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    reflectivity: 1.0,
    envMapIntensity: 1.45,
    side: THREE.FrontSide,
    depthWrite: true,
  });
  attachCarReflectShader(paintMat, paintReflectUniforms, true);
  const paintMatMirror = paintMat.clone();
  paintMatMirror.side = THREE.DoubleSide;
  attachCarReflectShader(paintMatMirror, paintReflectUniforms, true);

  // Sleek dark tinted automotive glass with crisp mirror-sharp Fresnel reflections
  const glassReflectUniforms = createCarReflectUniforms(false, {
    envLod: 0.0,
    clearcoatStrength: 1.35,
    flakeStrength: 0.0,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x091118,
    roughness: 0.03,
    metalness: 0.18,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    reflectivity: 1.0,
    transparent: true,
    opacity: 0.64,
    envMapIntensity: 1.55,
    side: THREE.FrontSide,
    depthWrite: false,
  });
  attachCarReflectShader(glassMat, glassReflectUniforms, false);
  const glassMatMirror = glassMat.clone();
  glassMatMirror.side = THREE.DoubleSide;
  attachCarReflectShader(glassMatMirror, glassReflectUniforms, false);

  // Front headlights (fluted glass lens with crisp clearcoat + soft DRL glow)
  const frontLightMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: lightsTex,
    emissive: new THREE.Color(0xfff4d8),
    emissiveMap: lightsTex,
    emissiveIntensity: 0.32,
    roughness: 0.14,
    metalness: 0.18,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.25,
    side: THREE.FrontSide,
    depthWrite: true,
  });
  const frontLightMatMirror = frontLightMat.clone();
  frontLightMatMirror.side = THREE.DoubleSide;

  const sharedCarLights = getSharedCarLightAssets();

  // Rear side taillights — crisp pixelated red LED matrix (unlit dark smoked glass unless braking)
  const rearLightOffMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: sharedCarLights.ledTailMap,
    emissive: new THREE.Color(0x520402),
    emissiveMap: sharedCarLights.ledTailEmissive,
    emissiveIntensity: 0.04,
    roughness: 0.16,
    metalness: 0.12,
    clearcoat: 1.0,
    clearcoatRoughness: 0.07,
    envMapIntensity: 1.05,
    side: THREE.FrontSide,
    depthWrite: true,
  });
  const rearLightOffMatMirror = rearLightOffMat.clone();
  rearLightOffMatMirror.side = THREE.DoubleSide;

  const rearLightOnMat = rearLightOffMat.clone();
  rearLightOnMat.emissive = new THREE.Color(0xff180c);
  rearLightOnMat.emissiveIntensity = 2.95;
  const rearLightOnMatMirror = rearLightOnMat.clone();
  rearLightOnMatMirror.side = THREE.DoubleSide;

  // Crisp pixelated yellow/amber LED turn signals when taking turns
  const rearTurnMat = rearLightOffMat.clone();
  rearTurnMat.map = sharedCarLights.ledTurnMap;
  rearTurnMat.emissiveMap = sharedCarLights.ledTurnEmissive;
  rearTurnMat.emissive = new THREE.Color(0xffbb00);
  rearTurnMat.emissiveIntensity = 3.6;
  const rearTurnMatMirror = rearTurnMat.clone();
  rearTurnMatMirror.side = THREE.DoubleSide;

  // High-detail 6-spoke silver alloy + tire tread
  const wheelMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: wheelTex,
    roughness: 0.54,
    metalness: 0.28,
    envMapIntensity: 1.15,
    side: THREE.FrontSide,
    depthWrite: true,
  });
  const wheelMatMirror = wheelMat.clone();
  wheelMatMirror.side = THREE.DoubleSide;

  const hoodGeo = extractHoodGeometry(parsed.bodyPaintGeo, {
    minZ: 0.40,
    maxY: 1.25,
    minY: 0.85,
    maxAbsX: 0.92,
    minNormalY: 0.15,
  });

  let isNightActive = false;

  const createRig = (): SuvCarRig => {
    const root = new THREE.Group();
    root.rotation.order = 'YXZ';
    root.visible = false;

    const chassisGroup = new THREE.Group();
    chassisGroup.rotation.order = 'ZXY';
    root.add(chassisGroup);

    const bodyMesh = new THREE.Mesh(parsed.bodyPaintGeo, paintMat);
    bodyMesh.frustumCulled = true;
    chassisGroup.add(bodyMesh);

    const hoodMesh = hoodGeo ? new THREE.Mesh(hoodGeo, paintMat) : null;
    if (hoodMesh) {
      hoodMesh.frustumCulled = false;
      hoodMesh.castShadow = false;
      hoodMesh.receiveShadow = false;
      hoodMesh.visible = false;
      chassisGroup.add(hoodMesh);
    }

    const glassMesh = parsed.glassGeo ? new THREE.Mesh(parsed.glassGeo, glassMat) : null;
    if (glassMesh) {
      glassMesh.frustumCulled = true;
      glassMesh.renderOrder = 2;
      chassisGroup.add(glassMesh);
    }

    const frontLightMesh = parsed.frontLightsGeo
      ? new THREE.Mesh(parsed.frontLightsGeo, frontLightMat)
      : null;
    if (frontLightMesh) {
      frontLightMesh.frustumCulled = true;
      chassisGroup.add(frontLightMesh);
    }

    const rearLightLMesh = parsed.rearLightsGeo
      ? new THREE.Mesh(parsed.rearLightsGeo, rearLightOffMat)
      : null;
    if (rearLightLMesh) {
      rearLightLMesh.frustumCulled = true;
      chassisGroup.add(rearLightLMesh);
    }
    const rearLightRMesh = parsed.rearLightsRGeo
      ? new THREE.Mesh(parsed.rearLightsRGeo, rearLightOffMat)
      : null;
    if (rearLightRMesh) {
      rearLightRMesh.frustumCulled = true;
      chassisGroup.add(rearLightRMesh);
    }

    // Short diffused headlight ground wash & brake-only twin-side crimson wash (stays flat on road)
    const groundLights = createCarGroundLightRig(2.18, -2.22, 1.02);
    root.add(groundLights.group);

    const steerGroups: THREE.Group[] = [];
    const wheelGroups: THREE.Group[] = [];
    const wheelMeshes: THREE.Mesh[] = [];
    const hubMeshes: THREE.Mesh[] = [];
    for (const w of parsed.wheels) {
      const wg = new THREE.Group();
      const wm = new THREE.Mesh(w.tireGeo, wheelMat);
      wm.frustumCulled = true;
      wm.castShadow = false;
      wm.receiveShadow = false;
      wg.add(wm);
      wheelMeshes.push(wm);
      if (w.hubGeo) {
        const hm = new THREE.Mesh(w.hubGeo, paintMat);
        hm.frustumCulled = true;
        hm.castShadow = false;
        hm.receiveShadow = false;
        wg.add(hm);
        hubMeshes.push(hm);
      }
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
    }

    let prevMirrored: boolean | null = null;
    let prevCast: boolean | null = null;
    let prevRecv: boolean | null = null;
    let prevHoodOnly: boolean | null = null;
    let prevBrake = false;
    let prevBlinkL = false;
    let prevBlinkR = false;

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
            bodyMesh.visible = false;
            if (glassMesh) glassMesh.visible = false;
            if (frontLightMesh) frontLightMesh.visible = false;
            if (rearLightLMesh) rearLightLMesh.visible = false;
            if (rearLightRMesh) rearLightRMesh.visible = false;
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
        // Red taillights & red ground reflection glow ONLY during braking
        const tailOn = !mirrored && isBraking;

        if (prevHoodOnly !== false) {
          prevHoodOnly = false;
          bodyMesh.visible = true;
          if (glassMesh) glassMesh.visible = true;
          if (frontLightMesh) frontLightMesh.visible = true;
          if (rearLightLMesh) rearLightLMesh.visible = true;
          if (rearLightRMesh) rearLightRMesh.visible = true;
          for (let i = 0; i < wheelGroups.length; i++) wheelGroups[i].visible = true;
          if (hoodMesh) hoodMesh.visible = false;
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

        bodyMesh.material = mirrored ? paintMatMirror : paintMat;
        bodyMesh.castShadow = false;
        bodyMesh.receiveShadow = receiveShadow;

        if (glassMesh) {
          glassMesh.material = mirrored ? glassMatMirror : glassMat;
          glassMesh.castShadow = false;
          glassMesh.receiveShadow = false;
        }
        if (frontLightMesh) {
          frontLightMesh.material = mirrored ? frontLightMatMirror : frontLightMat;
          frontLightMesh.castShadow = false;
          frontLightMesh.receiveShadow = receiveShadow;
        }
        if (rearLightLMesh) {
          rearLightLMesh.material = blinkL
            ? mirrored ? rearTurnMatMirror : rearTurnMat
            : isBraking
            ? mirrored ? rearLightOnMatMirror : rearLightOnMat
            : mirrored ? rearLightOffMatMirror : rearLightOffMat;
          rearLightLMesh.castShadow = false;
          rearLightLMesh.receiveShadow = receiveShadow;
        }
        if (rearLightRMesh) {
          rearLightRMesh.material = blinkR
            ? mirrored ? rearTurnMatMirror : rearTurnMat
            : isBraking
            ? mirrored ? rearLightOnMatMirror : rearLightOnMat
            : mirrored ? rearLightOffMatMirror : rearLightOffMat;
          rearLightRMesh.castShadow = false;
          rearLightRMesh.receiveShadow = receiveShadow;
        }

        const wmMat = mirrored ? wheelMatMirror : wheelMat;
        const hMat = mirrored ? paintMatMirror : paintMat;
        for (let i = 0; i < wheelMeshes.length; i++) {
          wheelMeshes[i].material = wmMat;
        }
        for (let i = 0; i < hubMeshes.length; i++) {
          hubMeshes[i].material = hMat;
        }
      },
    };
  };

  const applyAnisotropy = (maxAnisotropy: number) => {
    const aniso = Math.max(1, Math.min(8, maxAnisotropy));
    for (const t of [bodyTex, wheelTex, lightsTex]) {
      t.anisotropy = aniso;
      t.needsUpdate = true;
    }
  };

  const dispose = () => {
    parsed.bodyPaintGeo.dispose();
    hoodGeo?.dispose();
    parsed.glassGeo?.dispose();
    parsed.frontLightsGeo?.dispose();
    parsed.rearLightsGeo?.dispose();
    for (const w of parsed.wheels) {
      w.tireGeo.dispose();
      w.hubGeo?.dispose();
    }
    for (const m of [
      paintMat,
      paintMatMirror,
      glassMat,
      glassMatMirror,
      frontLightMat,
      frontLightMatMirror,
      rearLightOffMat,
      rearLightOffMatMirror,
      rearLightOnMat,
      rearLightOnMatMirror,
      rearTurnMat,
      rearTurnMatMirror,
      wheelMat,
      wheelMatMirror,
    ]) {
      m.dispose();
    }
    parsed.rearLightsRGeo?.dispose();
    for (const t of [bodyTex, wheelTex, lightsTex]) t.dispose();
  };

  return {
    ...parsed,
    paintMat,
    paintMatMirror,
    glassMat,
    glassMatMirror,
    frontLightMat,
    frontLightMatMirror,
    rearLightOffMat,
    rearLightOffMatMirror,
    rearLightOnMat,
    rearLightOnMatMirror,
    wheelMat,
    wheelMatMirror,
    paintReflectUniforms,
    glassReflectUniforms,
    setCustomColor: (hex: string | null) => {
      if (hex) {
        paintReflectUniforms.uCustomColor.value.set(hex);
        paintReflectUniforms.uUseCustomColor.value = 1.0;
      } else {
        paintReflectUniforms.uUseCustomColor.value = 0.0;
      }
    },
    setNightMode: (isNight: boolean) => {
      isNightActive = isNight;
      const headEm = isNight ? 2.15 : 0.32;
      // Keep rear red LEDs dim/unlit when NOT braking even at night (only glow bright red on brakes!)
      frontLightMat.emissiveIntensity = headEm;
      frontLightMatMirror.emissiveIntensity = headEm;
      rearLightOffMat.emissiveIntensity = 0.04;
      rearLightOffMatMirror.emissiveIntensity = 0.04;
      rearLightOffMat.emissive.set(0x520402);
      rearLightOffMatMirror.emissive.set(0x520402);
    },
    createRig,
    applyAnisotropy,
    dispose,
  };
}
