import * as THREE from 'three';
import { computeCreaseNormals, DerivedPbrMaps, generateDerivedPbrMaps } from './pbrMaps';
import {
  ArchitecturePbrSet,
  buildIndianDividerGeometry,
  buildShortWallGeometry,
  createIndianDividerTextures,
  createShortWallTextures,
} from './roadArchitecture';
import { loadRomanDistrict, RomanDistrictAssets } from './romanDistrict';
import { PnSubdivideOptions, subdivideLoop, subdividePnTriangles, SubdivideOptions } from './subdivide';
import { BentleyCarAssets, loadBentleyCar } from './bentleyCar';
import { HighPolyCarAssets, HIGH_POLY_CAR_COUNT, loadHighPolyCars } from './highPolyCars';
import { loadSuvCar, SuvCarAssets } from './suvCar';
import { createNightCityAssets, NightCityAssets } from './nightCity';
import { loadStreetLamp, StreetLampAssets } from './streetLamp';
import { CAR_COUNT, TRUCK_CAR } from '../core/cars';
import { loadImage, loadText } from './assetLoader';
import { disposeSharedCarLightAssets, getSharedCarLightAssets } from './carLights';
import { buildCrispRoadSurfaceMaps } from './roadSurface';

export interface ObjModelData {
  geometry: THREE.BufferGeometry;
  shadowGeometry: THREE.BufferGeometry | null;
  shadowUvRect: [number, number, number, number] | null;
}

export interface Assets {
  ui: HTMLImageElement;
  menu: HTMLImageElement;
  background: HTMLImageElement;
  world: HTMLImageElement;
  logo: HTMLImageElement;
  interior: HTMLImageElement[];
  carGeo: THREE.BufferGeometry[];
  carShadowGeo: (THREE.BufferGeometry | null)[];
  lightGeo: THREE.BufferGeometry[];
  carMat: THREE.MeshPhysicalMaterial[];
  carMatMirror: THREE.MeshPhysicalMaterial[];
  carShadowMat: THREE.MeshBasicMaterial[];
  carPbr: DerivedPbrMaps[];
  roadGeo: THREE.BufferGeometry[];
  roadTex: THREE.Texture[];
  roadPbr: (DerivedPbrMaps | null)[];
  indianDividerGeo: THREE.BufferGeometry;
  indianDividerPbr: ArchitecturePbrSet;
  shortWallGeo: THREE.BufferGeometry;
  shortWallOpenGeo: THREE.BufferGeometry;
  shortWallPbr: ArchitecturePbrSet;
  romanDistrict: RomanDistrictAssets;
  streetLamp: StreetLampAssets;
  nightCity: NightCityAssets;
  suvCar: SuvCarAssets;
  bentleyCar: BentleyCarAssets;
  highPolyCars: (HighPolyCarAssets | null)[];
  lightMat: THREE.MeshStandardMaterial;
  lightMatMirror: THREE.MeshStandardMaterial;
  applyAnisotropy: (maxAnisotropy: number) => void;
  dispose: () => void;
}

function parseIndex(tok: string, count: number): number {
  const i = parseInt(tok, 10) || 1;
  return i < 0 ? count + i : i - 1;
}

function parseObj(
  text: string,
  splitShadow: boolean,
  creaseDeg: number,
  subOpts?: SubdivideOptions,
  pnOpts?: PnSubdivideOptions
): ObjModelData {
  const v: number[][] = [];
  const vt: number[][] = [];
  const allPos: number[] = [];
  const allUv: number[] = [];

  const lines = text.split(/\r?\n/);
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li].trim();
    if (!line || line[0] === '#') continue;
    const parts = line.split(/\s+/);
    const head = parts[0];
    if (head === 'v') {
      if (parts.length >= 4) {
        v.push([parseFloat(parts[1]), parseFloat(parts[2]), parseFloat(parts[3])]);
      }
    } else if (head === 'vt') {
      if (parts.length >= 3) {
        vt.push([parseFloat(parts[1]), 1.0 - parseFloat(parts[2])]);
      }
    } else if (head === 'f') {
      const n = Math.min(3, parts.length - 1);
      for (let k = 0; k < n; k++) {
        const sub = parts[1 + k].split('/');
        const vi = parseIndex(sub[0] || '1', v.length);
        const p = v[vi] || [0, 0, 0];
        allPos.push(p[0], p[1], p[2]);
        const ti = sub[1] ? parseIndex(sub[1], vt.length) : -1;
        const t = ti >= 0 && vt[ti] ? vt[ti] : [0, 0];
        allUv.push(t[0], t[1]);
      }
    }
  }

  let minY = Infinity;
  for (let i = 1; i < allPos.length; i += 3) {
    if (allPos[i] < minY) minY = allPos[i];
  }

  const bodyPos: number[] = [];
  const bodyUv: number[] = [];
  const shadPos: number[] = [];
  const shadUv: number[] = [];
  let shadow: [number, number, number, number] | null = null;
  const triCount = Math.floor(allPos.length / 9);

  for (let t = 0; t < triCount; t++) {
    const b = t * 9;
    const ub = t * 6;
    const isFlatBottom =
      Math.abs(allPos[b + 1] - minY) < 1e-3 &&
      Math.abs(allPos[b + 4] - minY) < 1e-3 &&
      Math.abs(allPos[b + 7] - minY) < 1e-3;

    if (splitShadow && isFlatBottom) {
      for (let k = 0; k < 3; k++) {
        const u = allUv[ub + k * 2];
        const vv = allUv[ub + k * 2 + 1];
        shadPos.push(allPos[b + k * 3], allPos[b + k * 3 + 1] + 0.015, allPos[b + k * 3 + 2]);
        shadUv.push(u, vv);
        if (!shadow) shadow = [u, vv, u, vv];
        else {
          if (u < shadow[0]) shadow[0] = u;
          if (vv < shadow[1]) shadow[1] = vv;
          if (u > shadow[2]) shadow[2] = u;
          if (vv > shadow[3]) shadow[3] = vv;
        }
      }
    } else {
      for (let k = 0; k < 3; k++) {
        bodyPos.push(allPos[b + k * 3], allPos[b + k * 3 + 1], allPos[b + k * 3 + 2]);
        bodyUv.push(allUv[ub + k * 2], allUv[ub + k * 2 + 1]);
      }
    }
  }

  let geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(bodyPos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(bodyUv, 2));
  if (pnOpts && pnOpts.divisions > 1) {
    const sub = subdividePnTriangles(geo, pnOpts);
    geo.dispose();
    geo = sub;
  } else if (subOpts && subOpts.iterations > 0) {
    const sub = subdivideLoop(geo, subOpts);
    geo.dispose();
    geo = sub;
  }
  computeCreaseNormals(geo, creaseDeg);

  let shadowGeometry: THREE.BufferGeometry | null = null;
  if (splitShadow && shadPos.length >= 9) {
    shadowGeometry = new THREE.BufferGeometry();
    shadowGeometry.setAttribute('position', new THREE.Float32BufferAttribute(shadPos, 3));
    shadowGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(shadUv, 2));
  }

  return { geometry: geo, shadowGeometry, shadowUvRect: shadow };
}

function makeThreeTexture(source: HTMLImageElement | HTMLCanvasElement, repeat: boolean): THREE.Texture {
  const tex = new THREE.Texture(source);
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function processCarShadowTexture(img: HTMLImageElement, shadow: [number, number, number, number]): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  const id = ctx.getImageData(0, 0, c.width, c.height);
  const data = id.data;
  const [u0, v0, u1, v1] = shadow;
  const iw = c.width;
  const ih = c.height;
  const x0 = Math.floor(u0 * iw);
  const x1 = Math.min(iw, Math.ceil(u1 * iw));
  const y0 = Math.floor(v0 * ih);
  const y1 = Math.min(ih, Math.ceil(v1 * ih));
  const PAD = 2;
  for (let y = Math.max(0, y0 - PAD); y < Math.min(ih, y1 + PAD); y++) {
    for (let x = Math.max(0, x0 - PAD); x < Math.min(iw, x1 + PAD); x++) {
      const inside = y >= y0 && y < y1 && x >= x0 && x < x1;
      const idx = (y * iw + x) * 4;
      if (data[idx + 3] === 0 || !inside) {
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 0;
      } else {
        const lum = (data[idx] + data[idx + 1] + data[idx + 2]) / 3;
        const a = Math.max(0, Math.min(1, (205 - lum) / 205)) * 0.52;
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = Math.round(a * 255);
      }
    }
  }
  ctx.putImageData(id, 0, 0);
  const tex = new THREE.Texture(c);
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

const ROAD_PNG = [
  'road_road', 'road_barricade', 'check', 'sky', 'road_traffic_off', 'road_traffic_on',
  'tiretrack', 'tire', 'driver', 'light', 'police', 'vip', 'parking_box', 'road_block_1', 'road_block_2',
];

const ROAD_OBJ = [
  'road_road', 'road_barricade', 'check', 'sky', 'road_traffic_off', 'road_traffic_on',
  'tiretrack', 'tire', 'driver', 'drivers', 'police', 'polices', 'parking_off', 'parking_on',
  'driver2', 'driver2s', 'vip', 'vips', 'road_block', 'road_fence',
];

const POLICE_ALBEDO_URL = '/assets/aistudio/image.png_89a57786_2K_bcbb4384.png';
const POLICE_NORMAL_URL = '/assets/aistudio/image.png_bec6a93f_2K_b67c460f.png';
const POLICE_ROUGHNESS_URL = '/assets/aistudio/image.png_a2039a30_2K_399a2b8a.png';

const DIVIDER_ALBEDO_URL = '/assets/aistudio/Gemini_Generated_Image_9e87b9ce15785862__3__151d7f22.png';
const DIVIDER_NORMAL_URL = '/assets/aistudio/Gemini_Generated_Image_c81299e7466b924a__1__b8c384b8.png';
const DIVIDER_ROUGHNESS_URL = '/assets/aistudio/Gemini_Generated_Image_ec0b5639a7cf265e__1__f37a6de8.png';
const DIVIDER_DISPLACEMENT_URL = '/assets/aistudio/Gemini_Generated_Image_b6557b0bf949763f__1__9fd04fd9.png';

const ROAD_ALBEDO_URL = '/assets/aistudio/Gemini_Generated_Image_a365c2e10e3dbc3c__1__23e174fe.png';
const ROAD_NORMAL_URL = '/assets/aistudio/Gemini_Generated_Image_d21798e1926f931a__1__de1e58ed.png';
const ROAD_ROUGHNESS_URL = '/assets/aistudio/Gemini_Generated_Image_76e85449aa05bd65__1__5f406df2.png';

const FENCE_ALBEDO_URL = '/assets/aistudio/Gemini_Generated_Image_f59ed2d126728634__1__08c939e2.png';
const FENCE_NORMAL_URL = '/assets/aistudio/Gemini_Generated_Image_939dc8d8aaffca5f__1__7b82d617.png';
const FENCE_ROUGHNESS_URL = '/assets/aistudio/Gemini_Generated_Image_abd31e76b29ecb4b__1__b5083dc6.png';
const FENCE_AO_URL = '/assets/aistudio/Gemini_Generated_Image_d4aaa85034f2d537__1__07ffa8bb.png';

function resizeToCanvas(img: HTMLImageElement, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0, w, h);
  return c;
}

function makeThreeDataTexture(source: HTMLImageElement | HTMLCanvasElement, repeat: boolean): THREE.Texture {
  const tex = new THREE.Texture(source);
  tex.flipY = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

export async function loadAssets(onProgress: (frac: number, logo: HTMLImageElement | null) => void): Promise<Assets> {
  const base = '/assets';
  const logo = await loadImage(`${base}/logo.png`);
  onProgress(0.05, logo);

  const interiorPath = (i: number) =>
    i >= TRUCK_CAR ? 'interior/interiorTruck.png' : `interior/interior${String(i).padStart(2, '0')}.png`;

  const total = 4 + ROAD_PNG.length + 2 + 4 + 2 + 4 + ROAD_OBJ.length + 69 + 1 + 4 + 4 + HIGH_POLY_CAR_COUNT + 1 + CAR_COUNT;
  let done = 0;
  const tick = () => {
    done++;
    onProgress(Math.min(0.96, 0.05 + 0.91 * (done / total)), logo);
  };

  const track = <T>(p: Promise<T>): Promise<T> => p.then((v) => { tick(); return v; });

  const [ui, menu, background, world] = await Promise.all([
    track(loadImage(`${base}/ui.png`)),
    track(loadImage(`${base}/menu.png`)),
    track(loadImage(`${base}/background.png`)),
    track(loadImage(`${base}/world.png`)),
  ]);

  const [
    roadImgs,
    policeNormalImg,
    policeRoughImg,
    divAlbedoImg,
    divNormalImg,
    divRoughImg,
    divDispImg,
    roadNormalImg,
    roadRoughImg,
    fenceAlbedoImg,
    fenceNormalImg,
    fenceRoughImg,
    fenceAoImg,
    roadObjs,
    romanDistrict,
    streetLamp,
    suvCar,
    bentleyCar,
    highPolyCars,
  ] = await Promise.all([
    Promise.all(
      ROAD_PNG.map((n) =>
        track(
          loadImage(
            n === 'police'
              ? POLICE_ALBEDO_URL
              : n === 'road_road'
              ? ROAD_ALBEDO_URL
              : `${base}/envi/${n}.png`
          )
        )
      )
    ),
    track(loadImage(POLICE_NORMAL_URL)),
    track(loadImage(POLICE_ROUGHNESS_URL)),
    track(loadImage(DIVIDER_ALBEDO_URL)),
    track(loadImage(DIVIDER_NORMAL_URL)),
    track(loadImage(DIVIDER_ROUGHNESS_URL)),
    track(loadImage(DIVIDER_DISPLACEMENT_URL)),
    track(loadImage(ROAD_NORMAL_URL)),
    track(loadImage(ROAD_ROUGHNESS_URL)),
    track(loadImage(FENCE_ALBEDO_URL)),
    track(loadImage(FENCE_NORMAL_URL)),
    track(loadImage(FENCE_ROUGHNESS_URL)),
    track(loadImage(FENCE_AO_URL)),
    Promise.all(
      ROAD_OBJ.map((n) => {
        const isPolice = n === 'police' || n === 'polices';
        const isOtherChar =
          n === 'driver' || n === 'drivers' ||
          n === 'driver2' || n === 'driver2s' ||
          n === 'vip' || n === 'vips';
        let crease = 42;
        let pnOpts: PnSubdivideOptions | undefined;
        if (isPolice) {
          crease = 78;
          pnOpts = { divisions: 4, strength: 0.72, clampMinY: true };
        } else if (isOtherChar) {
          crease = 76;
          pnOpts = { divisions: 4, strength: 0.72, clampMinY: true };
        } else if (n === 'tire') {
          crease = 60;
        } else if (n === 'road_road') {
          crease = 35;
        }
        return track(loadText(`${base}/envi/${n}.obj`).then((txt) => parseObj(txt, false, crease, undefined, pnOpts)));
      })
    ),
    loadRomanDistrict(tick),
    loadStreetLamp(tick),
    loadSuvCar(tick),
    loadBentleyCar(tick),
    loadHighPolyCars(tick),
  ]);

  const nightCity = createNightCityAssets();

  const indianDividerGeo = buildIndianDividerGeometry();
  const indianDividerPbr = createIndianDividerTextures({
    albedo: divAlbedoImg,
    normal: divNormalImg,
    roughness: divRoughImg,
    displacement: divDispImg,
  });
  const shortWallGeo = buildShortWallGeometry(false);
  const shortWallOpenGeo = buildShortWallGeometry(true);
  const shortWallPbr = createShortWallTextures({
    albedo: fenceAlbedoImg,
    normal: fenceNormalImg,
    roughness: fenceRoughImg,
    ao: fenceAoImg,
  });

  // Build crisp, banding-free grainy dark charcoal asphalt + sharp white & yellow/black markings (1024x512)
  const roadIdx = ROAD_PNG.indexOf('road_road');
  const crispRoad = roadIdx >= 0
    ? buildCrispRoadSurfaceMaps(roadImgs[roadIdx], roadNormalImg, roadRoughImg, 1024, 512)
    : null;
  const roadTex = roadImgs.map((img, i) => {
    const src = ROAD_PNG[i] === 'road_road' && crispRoad ? crispRoad.albedo : img;
    return makeThreeTexture(src, ROAD_PNG[i] !== 'police');
  });
  const roadGeo = roadObjs.map((o) => o.geometry);

  const roadNormalCanvas = crispRoad ? crispRoad.normal : resizeToCanvas(roadNormalImg, 1024, 512);
  const roadRoughCanvas = crispRoad ? crispRoad.roughness : resizeToCanvas(roadRoughImg, 1024, 512);
  // Derive aligned linear-space normal, roughness, metalness, and night window emissive maps
  const roadPbr: (DerivedPbrMaps | null)[] = ROAD_PNG.map((name, i) => {
    if (name === 'road_road') {
      return {
        normalMap: makeThreeDataTexture(roadNormalCanvas, true),
        roughnessMap: makeThreeDataTexture(roadRoughCanvas, true),
      };
    }
    if (name === 'road_block_1' || name === 'road_block_2') return generateDerivedPbrMaps(roadImgs[i], 'building', true);
    if (name === 'tire') return generateDerivedPbrMaps(roadImgs[i], 'rubber', true);
    if (name === 'police') {
      return {
        normalMap: makeThreeDataTexture(policeNormalImg, false),
        roughnessMap: makeThreeDataTexture(policeRoughImg, false),
      };
    }
    if (name === 'road_barricade' || name === 'driver' || name === 'vip') {
      return generateDerivedPbrMaps(roadImgs[i], 'prop', true);
    }
    return null;
  });

  const carGeo: THREE.BufferGeometry[] = new Array(CAR_COUNT);
  const carShadowGeo: (THREE.BufferGeometry | null)[] = new Array(CAR_COUNT).fill(null);
  const lightGeo: THREE.BufferGeometry[] = new Array(CAR_COUNT);
  const carMat: THREE.MeshPhysicalMaterial[] = new Array(CAR_COUNT);
  const carMatMirror: THREE.MeshPhysicalMaterial[] = new Array(CAR_COUNT);
  const carShadowMat: THREE.MeshBasicMaterial[] = new Array(CAR_COUNT);
  const carPbr: DerivedPbrMaps[] = new Array(CAR_COUNT);
  const interior: HTMLImageElement[] = new Array(CAR_COUNT);

  const loadLegacyCar = async (slot: number, objName: string, lightObjName: string, texName: string) => {
    const [cm, lm, cp] = await Promise.all([
      loadText(`${base}/cars/${objName}`).then((txt) => parseObj(txt, true, 52)),
      loadText(`${base}/cars/${lightObjName}`).then((txt) => parseObj(txt, false, 60)),
      loadImage(`${base}/cars/${texName}`),
    ]);
    carGeo[slot] = cm.geometry;
    carShadowGeo[slot] = cm.shadowGeometry;
    lightGeo[slot] = lm.geometry;

    const colorTex = makeThreeTexture(cp, false);
    const pbr = generateDerivedPbrMaps(cp, 'car', false);
    carPbr[slot] = pbr;

    const matOpts: THREE.MeshPhysicalMaterialParameters = {
      map: colorTex,
      normalMap: pbr.normalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: pbr.roughnessMap,
      metalnessMap: pbr.metalnessMap,
      roughness: 1.0,
      metalness: 1.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.11,
      envMapIntensity: 1.25,
      alphaTest: 0.05,
      transparent: false,
      depthWrite: true,
    };

    carMat[slot] = new THREE.MeshPhysicalMaterial({ ...matOpts, side: THREE.FrontSide });
    carMatMirror[slot] = new THREE.MeshPhysicalMaterial({ ...matOpts, side: THREE.DoubleSide });

    const shadTex = cm.shadowUvRect
      ? processCarShadowTexture(cp, cm.shadowUvRect)
      : makeThreeTexture(cp, false);
    carShadowMat[slot] = new THREE.MeshBasicMaterial({
      map: shadTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      side: THREE.FrontSide,
    });
  };

  const fallbackSlots: number[] = [];
  for (let hi = 0; hi < highPolyCars.length; hi++) {
    if (!highPolyCars[hi]) fallbackSlots.push(hi + 2);
  }

  await Promise.all([
    ...Array.from({ length: CAR_COUNT }, (_, i) =>
      track(loadImage(`${base}/${interiorPath(i)}`)).then((img) => {
        interior[i] = img;
      })
    ),
    track(loadLegacyCar(TRUCK_CAR, 'AI_car02.obj', 'light_AI02.obj', 'AI_car02.png')),
    ...fallbackSlots.map((slot) => {
      const pad = String(slot).padStart(2, '0');
      return loadLegacyCar(slot, `car${pad}.obj`, `light${pad}.obj`, `car${pad}.png`).catch((err) => {
        console.warn(`Fallback car ${slot} unavailable:`, err);
      });
    }),
  ]);

  // Crisp pixelated red LED matrix taillight lens for legacy vehicles/truck
  const sharedCarLights = getSharedCarLightAssets();
  const lightMat = new THREE.MeshStandardMaterial({
    map: sharedCarLights.ledTailMap,
    emissive: new THREE.Color(0xff180c),
    emissiveMap: sharedCarLights.ledTailEmissive,
    emissiveIntensity: 2.35,
    roughness: 0.22,
    metalness: 0.1,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    side: THREE.FrontSide,
  });
  const lightMatMirror = lightMat.clone();
  lightMatMirror.side = THREE.DoubleSide;

  const applyAnisotropy = (maxAnisotropy: number) => {
    const aniso = Math.max(1, Math.min(8, maxAnisotropy));
    for (const tex of roadTex) {
      tex.anisotropy = aniso;
      tex.needsUpdate = true;
    }
    for (const pbr of roadPbr) {
      if (!pbr) continue;
      pbr.normalMap.anisotropy = aniso;
      pbr.roughnessMap.anisotropy = aniso;
      if (pbr.metalnessMap) pbr.metalnessMap.anisotropy = aniso;
      if (pbr.emissiveMap) pbr.emissiveMap.anisotropy = aniso;
    }
    for (const arch of [indianDividerPbr, shortWallPbr]) {
      arch.map.anisotropy = aniso;
      arch.normalMap.anisotropy = aniso;
      arch.roughnessMap.anisotropy = aniso;
      if (arch.aoMap) arch.aoMap.anisotropy = aniso;
      if (arch.metalnessMap) arch.metalnessMap.anisotropy = aniso;
      if (arch.emissiveMap) arch.emissiveMap.anisotropy = aniso;
    }
    for (const mat of carMat) {
      if (!mat) continue;
      if (mat.map) mat.map.anisotropy = aniso;
      if (mat.normalMap) mat.normalMap.anisotropy = aniso;
      if (mat.roughnessMap) mat.roughnessMap.anisotropy = aniso;
      if (mat.metalnessMap) mat.metalnessMap.anisotropy = aniso;
    }
    romanDistrict.applyAnisotropy(aniso);
    streetLamp.applyAnisotropy(aniso);
    nightCity.applyAnisotropy(aniso);
    suvCar.applyAnisotropy(aniso);
    bentleyCar.applyAnisotropy(aniso);
    for (const hc of highPolyCars) hc?.applyAnisotropy(aniso);
  };

  const dispose = () => {
    for (const g of roadGeo) g.dispose();
    indianDividerGeo.dispose();
    shortWallGeo.dispose();
    shortWallOpenGeo.dispose();
    for (const arch of [indianDividerPbr, shortWallPbr]) {
      arch.map.dispose();
      arch.normalMap.dispose();
      arch.roughnessMap.dispose();
      arch.aoMap?.dispose();
      arch.metalnessMap?.dispose();
      arch.emissiveMap?.dispose();
    }
    for (const g of carGeo) g?.dispose();
    for (const g of carShadowGeo) g?.dispose();
    for (const g of lightGeo) g?.dispose();
    for (const t of roadTex) t.dispose();
    for (const pbr of roadPbr) {
      if (!pbr) continue;
      pbr.normalMap.dispose();
      pbr.roughnessMap.dispose();
      pbr.metalnessMap?.dispose();
      pbr.emissiveMap?.dispose();
    }
    for (let i = 0; i < carMat.length; i++) {
      if (!carMat[i]) continue;
      carMat[i].map?.dispose();
      carMat[i].dispose();
      carMatMirror[i]?.dispose();
      carShadowMat[i]?.map?.dispose();
      carShadowMat[i]?.dispose();
      carPbr[i]?.normalMap.dispose();
      carPbr[i]?.roughnessMap.dispose();
      carPbr[i]?.metalnessMap?.dispose();
      carPbr[i]?.emissiveMap?.dispose();
    }
    lightMat.dispose();
    lightMatMirror.dispose();
    romanDistrict.dispose();
    streetLamp.dispose();
    nightCity.dispose();
    suvCar.dispose();
    bentleyCar.dispose();
    for (const hc of highPolyCars) hc?.dispose();
    disposeSharedCarLightAssets();
  };

  return {
    ui,
    menu,
    background,
    world,
    logo,
    interior,
    carGeo,
    carShadowGeo,
    lightGeo,
    carMat,
    carMatMirror,
    carShadowMat,
    carPbr,
    roadGeo,
    roadTex,
    roadPbr,
    indianDividerGeo,
    indianDividerPbr,
    shortWallGeo,
    shortWallOpenGeo,
    shortWallPbr,
    romanDistrict,
    streetLamp,
    nightCity,
    suvCar,
    bentleyCar,
    highPolyCars,
    lightMat,
    lightMatMirror,
    applyAnisotropy,
    dispose,
  };
}
