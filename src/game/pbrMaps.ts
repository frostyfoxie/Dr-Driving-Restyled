import * as THREE from 'three';
import { LightingMood } from '../core/save';

export type { LightingMood };

export interface DerivedPbrMaps {
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  metalnessMap?: THREE.Texture;
  emissiveMap?: THREE.Texture;
}

export type PbrProfile = 'asphalt' | 'building' | 'car' | 'rubber' | 'prop';

/**
 * Detect software WebGL rasterizers strictly to scale rendering cost
 * (pixel ratio, antialiasing, shadow maps, pacing). Scene content and
 * lighting intensities remain identical across devices.
 */
export function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

/**
 * Compute crease-angle-aware vertex normals on a non-indexed triangle BufferGeometry.
 * Triangles meeting sharper than `creaseDeg` keep crisp hard edges (roads, curbs,
 * building corners, car creases), while gentle curves (fenders, roofs, domes) shade
 * smoothly under PBR clearcoat reflections.
 */
export function computeCreaseNormals(geometry: THREE.BufferGeometry, creaseDeg = 48): void {
  const posAttr = geometry.getAttribute('position');
  if (!posAttr) return;
  const pos = posAttr.array as Float32Array;
  const vertCount = posAttr.count;
  const triCount = Math.floor(vertCount / 3);
  if (triCount === 0) return;

  const faceNormals = new Float32Array(triCount * 3);
  const faceAreas = new Float32Array(triCount);

  for (let t = 0; t < triCount; t++) {
    const b = t * 9;
    const ax = pos[b], ay = pos[b + 1], az = pos[b + 2];
    const bx = pos[b + 3], by = pos[b + 4], bz = pos[b + 5];
    const cx = pos[b + 6], cy = pos[b + 7], cz = pos[b + 8];
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    faceAreas[t] = len * 0.5;
    if (len > 1e-8) {
      faceNormals[t * 3] = nx / len;
      faceNormals[t * 3 + 1] = ny / len;
      faceNormals[t * 3 + 2] = nz / len;
    } else {
      faceNormals[t * 3 + 1] = 1;
    }
  }

  // Bucket vertices spatially so shared corners across non-indexed triangles are found fast.
  const quant = 1000;
  const buckets = new Map<string, number[]>();
  const keys = new Array<string>(vertCount);
  for (let i = 0; i < vertCount; i++) {
    const k = `${Math.round(pos[i * 3] * quant)},${Math.round(pos[i * 3 + 1] * quant)},${Math.round(pos[i * 3 + 2] * quant)}`;
    keys[i] = k;
    let list = buckets.get(k);
    if (!list) {
      list = [];
      buckets.set(k, list);
    }
    list.push(i);
  }

  const cosCrease = Math.cos((creaseDeg * Math.PI) / 180);
  const normals = new Float32Array(vertCount * 3);

  for (let t = 0; t < triCount; t++) {
    const fnx = faceNormals[t * 3];
    const fny = faceNormals[t * 3 + 1];
    const fnz = faceNormals[t * 3 + 2];

    for (let k = 0; k < 3; k++) {
      const vi = t * 3 + k;
      const peers = buckets.get(keys[vi])!;
      let sx = 0, sy = 0, sz = 0;
      for (let p = 0; p < peers.length; p++) {
        const pt = Math.floor(peers[p] / 3);
        const pnx = faceNormals[pt * 3];
        const pny = faceNormals[pt * 3 + 1];
        const pnz = faceNormals[pt * 3 + 2];
        const dot = fnx * pnx + fny * pny + fnz * pnz;
        if (dot >= cosCrease) {
          const w = faceAreas[pt] > 1e-6 ? faceAreas[pt] : 1;
          sx += pnx * w;
          sy += pny * w;
          sz += pnz * w;
        }
      }
      const len = Math.hypot(sx, sy, sz);
      if (len > 1e-8) {
        normals[vi * 3] = sx / len;
        normals[vi * 3 + 1] = sy / len;
        normals[vi * 3 + 2] = sz / len;
      } else {
        normals[vi * 3] = fnx;
        normals[vi * 3 + 1] = fny;
        normals[vi * 3 + 2] = fnz;
      }
    }
  }

  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
}

function hash2D(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function configureDataTexture(canvas: HTMLCanvasElement, repeat: boolean): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function configureColorTexture(canvas: HTMLCanvasElement, repeat: boolean): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Derive aligned tangent-space normal, roughness, optional metalness, and optional
 * night window emissive maps directly from an existing colour texture. Works equally
 * well with original textures and higher-res replacements dropped in later.
 */
export function generateDerivedPbrMaps(
  img: HTMLImageElement,
  profile: PbrProfile,
  repeat: boolean
): DerivedPbrMaps {
  // Cap derived PBR map resolution for fast startup and modest GPU memory.
  const maxDim = profile === 'asphalt' || profile === 'building' ? 512 : 256;
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const w = Math.max(16, Math.round(img.width * scale));
  const h = Math.max(16, Math.round(img.height * scale));

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = w;
  srcCanvas.height = h;
  const sctx = srcCanvas.getContext('2d')!;
  sctx.drawImage(img, 0, 0, w, h);
  const src = sctx.getImageData(0, 0, w, h).data;

  // Height field from luminance + subtle surface micro-grain
  const lum = new Float32Array(w * h);
  const grainAmp =
    profile === 'asphalt' ? 0.16 :
    profile === 'rubber' ? 0.12 :
    profile === 'building' ? 0.06 :
    profile === 'prop' ? 0.05 : 0.015;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r = src[i] / 255;
      const g = src[i + 1] / 255;
      const b = src[i + 2] / 255;
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      const n = (hash2D(x, y) - 0.5) * grainAmp;
      lum[y * w + x] = l + n;
    }
  }

  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = w;
  normalCanvas.height = h;
  const nctx = normalCanvas.getContext('2d')!;
  const nImg = nctx.createImageData(w, h);
  const nData = nImg.data;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = w;
  roughCanvas.height = h;
  const rctx = roughCanvas.getContext('2d')!;
  const rImg = rctx.createImageData(w, h);
  const rData = rImg.data;

  let metalCanvas: HTMLCanvasElement | undefined;
  let mData: Uint8ClampedArray | undefined;
  let mImg: ImageData | undefined;
  let mctx: CanvasRenderingContext2D | undefined;
  if (profile === 'car' || profile === 'building') {
    metalCanvas = document.createElement('canvas');
    metalCanvas.width = w;
    metalCanvas.height = h;
    mctx = metalCanvas.getContext('2d')!;
    mImg = mctx.createImageData(w, h);
    mData = mImg.data;
  }

  let emisCanvas: HTMLCanvasElement | undefined;
  let eData: Uint8ClampedArray | undefined;
  let eImg: ImageData | undefined;
  let ectx: CanvasRenderingContext2D | undefined;
  if (profile === 'building') {
    emisCanvas = document.createElement('canvas');
    emisCanvas.width = w;
    emisCanvas.height = h;
    ectx = emisCanvas.getContext('2d')!;
    eImg = ectx.createImageData(w, h);
    eData = eImg.data;
  }

  const sample = (x: number, y: number) => {
    const sx = repeat ? ((x % w) + w) % w : Math.max(0, Math.min(w - 1, x));
    const sy = repeat ? ((y % h) + h) % h : Math.max(0, Math.min(h - 1, y));
    return lum[sy * w + sx];
  };

  const strength =
    profile === 'asphalt' ? 2.4 :
    profile === 'building' ? 2.1 :
    profile === 'rubber' ? 2.6 :
    profile === 'prop' ? 1.8 : 1.0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const r = src[idx] / 255;
      const g = src[idx + 1] / 255;
      const b = src[idx + 2] / 255;
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 0.01 ? (maxC - minC) / maxC : 0;

      // Sobel tangent-space normal
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const lft = sample(x - 1, y);
      const rgt = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const bt = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * rgt + br - (tl + 2 * lft + bl)) * strength;
      const dy = (bl + 2 * bt + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1.0 / Math.hypot(dx, dy, dz);

      nData[idx] = Math.round(((-dx * invLen) * 0.5 + 0.5) * 255);
      nData[idx + 1] = Math.round(((-dy * invLen) * 0.5 + 0.5) * 255);
      nData[idx + 2] = Math.round(((dz * invLen) * 0.5 + 0.5) * 255);
      nData[idx + 3] = 255;

      // Per-profile roughness & metalness calibration
      let rough = 0.8;
      let metal = 0.0;
      const micro = (hash2D(x * 1.37, y * 1.91) - 0.5) * 0.06;

      if (profile === 'asphalt') {
        // Painted road stripes stay slightly smoother; asphalt stays crisp matte with grain
        const isLine = l > 0.62 && sat < 0.25;
        const isDark = l < 0.36;
        rough = isLine ? 0.56 : isDark ? 0.84 : 0.78;
        rough = Math.max(0.42, Math.min(0.96, rough + micro * 1.4));
      } else if (profile === 'rubber') {
        rough = Math.max(0.76, Math.min(0.97, 0.88 + micro));
      } else if (profile === 'prop') {
        rough = Math.max(0.35, Math.min(0.88, 0.58 + (1 - l) * 0.12 + micro));
      } else if (profile === 'building') {
        // Detect cool/dark window panes vs warm concrete/plaster facade
        const isGlass = b > r + 0.04 && b > 0.22 && l < 0.62;
        const isDarkPane = l < 0.22 && sat < 0.35;
        if (isGlass || isDarkPane) {
          rough = isGlass ? 0.14 : 0.24;
          metal = isGlass ? 0.42 : 0.25;
        } else {
          rough = Math.max(0.68, Math.min(0.96, 0.86 + micro));
          metal = 0.02;
        }
        if (eData) {
          // Warm interior apartment/office lights for Arabian Night mode
          const cellHash = hash2D(Math.floor(x / 10), Math.floor(y / 10));
          const lit = (isGlass || isDarkPane) && cellHash > 0.54;
          if (lit) {
            const warm = cellHash > 0.76;
            eData[idx] = warm ? 255 : 255;
            eData[idx + 1] = warm ? 205 : 230;
            eData[idx + 2] = warm ? 120 : 175;
            eData[idx + 3] = 255;
          } else {
            eData[idx] = 0;
            eData[idx + 1] = 0;
            eData[idx + 2] = 0;
            eData[idx + 3] = 255;
          }
        }
      } else if (profile === 'car') {
        // Glossy automotive paint with reflective windows and matte dark rubber/vents
        const isWindow = l < 0.34 && b >= r * 0.92 && (b > 0.12 || l > 0.08);
        const isVeryDark = l < 0.12;
        const isChrome = l > 0.78 && sat < 0.14;
        if (isChrome) {
          rough = 0.14;
          metal = 0.88;
        } else if (isWindow) {
          rough = 0.08;
          metal = 0.22;
        } else if (isVeryDark) {
          rough = 0.78;
          metal = 0.05;
        } else {
          // Metallic painted body panel
          rough = 0.28 + micro * 0.4;
          metal = sat > 0.18 ? 0.45 : 0.32;
        }
      }

      const rv = Math.round(Math.max(0, Math.min(1, rough)) * 255);
      rData[idx] = rv;
      rData[idx + 1] = rv;
      rData[idx + 2] = rv;
      rData[idx + 3] = 255;

      if (mData) {
        const mv = Math.round(Math.max(0, Math.min(1, metal)) * 255);
        mData[idx] = mv;
        mData[idx + 1] = mv;
        mData[idx + 2] = mv;
        mData[idx + 3] = 255;
      }
    }
  }

  nctx.putImageData(nImg, 0, 0);
  rctx.putImageData(rImg, 0, 0);

  const out: DerivedPbrMaps = {
    normalMap: configureDataTexture(normalCanvas, repeat),
    roughnessMap: configureDataTexture(roughCanvas, repeat),
  };
  if (metalCanvas && mctx && mImg && mData) {
    mctx.putImageData(mImg, 0, 0);
    out.metalnessMap = configureDataTexture(metalCanvas, repeat);
  }
  if (emisCanvas && ectx && eImg && eData) {
    ectx.putImageData(eImg, 0, 0);
    out.emissiveMap = configureColorTexture(emisCanvas, repeat);
  }
  return out;
}

/**
 * Generates a procedural PMREM coastal environment map matching each Goa mood.
 * Cars and glass reflect realistic golden sun, sky gradients, turquoise sea bounce,
 * and warm sand/asphalt tones with zero external HDR files.
 */
export function createCoastalEnvMap(
  renderer: THREE.WebGLRenderer,
  mood: LightingMood
): THREE.Texture {
  const envScene = new THREE.Scene();

  const cfg =
    mood === 'sunset'
      ? {
          top: '#2c4c7e',
          mid: '#f08a5d',
          horizon: '#ffd28e',
          ground: '#52443d',
          sunColor: '#fff1cc',
          sunDir: new THREE.Vector3(-0.75, 0.24, -0.6).normalize(),
          sunScale: 7.5,
          seaColor: '#1b6f7a',
        }
      : mood === 'morning'
      ? {
          top: '#1e6ae0',
          mid: '#73adff',
          horizon: '#e2f2ff',
          ground: '#524f4d',
          sunColor: '#fff5e6',
          sunDir: new THREE.Vector3(64.5, 57.4, -50.4).normalize(),
          sunScale: 6.2,
          seaColor: '#1f99bd',
        }
      : mood === 'noon'
      ? {
          top: '#3e84db',
          mid: '#94c5f7',
          horizon: '#e4f2ff',
          ground: '#59544e',
          sunColor: '#fff7ea',
          sunDir: new THREE.Vector3(52, 74, -46).normalize(),
          sunScale: 6.4,
          seaColor: '#369dc2',
        }
      : {
          top: '#000000',
          mid: '#000000',
          horizon: '#000000',
          ground: '#0a0908',
          sunColor: '#c4beb2',
          sunDir: new THREE.Vector3(0.55, 0.48, -0.62).normalize(),
          sunScale: 1.4,
          seaColor: '#000000',
        };

  // High-contrast coastal sky dome with crisp horizon ribbon & dark asphalt bounce
  const domeGeo = new THREE.SphereGeometry(20, 32, 20);
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTop: { value: new THREE.Color(cfg.top) },
      uMid: { value: new THREE.Color(cfg.mid) },
      uHorizon: { value: new THREE.Color(cfg.horizon) },
      uGround: { value: new THREE.Color(cfg.ground) },
      uSea: { value: new THREE.Color(cfg.seaColor) },
      uMoodBoost: { value: mood === 'night' ? 1.15 : mood === 'morning' ? 1.18 : mood === 'noon' ? 1.18 : 1.55 },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uTop;
      uniform vec3 uMid;
      uniform vec3 uHorizon;
      uniform vec3 uGround;
      uniform vec3 uSea;
      uniform float uMoodBoost;
      varying vec3 vDir;
      void main() {
        float y = vDir.y;
        vec3 col;
        if (y >= 0.0) {
          vec3 low = mix(uHorizon * uMoodBoost, uMid, smoothstep(0.0, 0.16, y));
          col = mix(low, uTop, smoothstep(0.14, 0.72, y));
          // Crisp luminous horizon band gives curved car doors & fenders a realistic glossy break
          float band = exp(-abs(y - 0.03) * 26.0);
          col += uHorizon * band * 1.1;
        } else {
          float seaMix = smoothstep(0.2, -0.7, vDir.x) * smoothstep(-0.32, -0.02, y);
          // Deep grounded road shadow below horizon maximizes metallic paint contrast
          vec3 base = mix(uHorizon * 0.28, uGround * 0.42, smoothstep(0.0, -0.14, y));
          col = mix(base, uSea * 0.65, seaMix * 0.65);
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(domeGeo, domeMat));

  // Crisp solar/lunar key highlight for needle-sharp clearcoat specular glints
  const sunGeo = new THREE.SphereGeometry(2.2, 16, 12);
  const sunMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(cfg.sunColor).multiplyScalar(cfg.sunScale * 1.25),
  });
  const sun = new THREE.Mesh(sunGeo, sunMat);
  sun.position.copy(cfg.sunDir).multiplyScalar(16);
  envScene.add(sun);

  // Elongated overhead sky reflection ribbons (creates signature sweeping hood & roof highlights)
  const cardGeo = new THREE.PlaneGeometry(26, 3.6);
  const cardColor = mood === 'night' ? '#4a4640' : mood === 'morning' ? '#f7fbff' : mood === 'noon' ? '#fff9ef' : '#fff7eb';
  const cardMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(cardColor).multiplyScalar(mood === 'night' ? 1.55 : 3.0),
    side: THREE.DoubleSide,
  });
  const card1 = new THREE.Mesh(cardGeo, cardMat);
  card1.position.set(0, 14, 3);
  card1.lookAt(0, 0, 0);
  envScene.add(card1);

  const sideCardGeo = new THREE.PlaneGeometry(24, 1.6);
  const sideCardMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(mood === 'night' ? '#ffe8c4' : cfg.horizon).multiplyScalar(mood === 'night' ? 2.6 : 2.35),
    side: THREE.DoubleSide,
  });
  const sideCard1 = new THREE.Mesh(sideCardGeo, sideCardMat);
  sideCard1.position.set(14, 4.2, -1);
  sideCard1.lookAt(0, 0.8, 0);
  envScene.add(sideCard1);

  const sideCard2 = new THREE.Mesh(sideCardGeo, mood === 'night' ? sideCardMat : cardMat);
  sideCard2.position.set(-14, 5.2, 2);
  sideCard2.lookAt(0, 1.0, 0);
  envScene.add(sideCard2);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(envScene, 0.014);
  pmrem.dispose();

  domeGeo.dispose();
  domeMat.dispose();
  sunGeo.dispose();
  sunMat.dispose();
  cardGeo.dispose();
  cardMat.dispose();
  sideCardGeo.dispose();
  sideCardMat.dispose();

  return rt.texture;
}

/**
 * Generates a high-contrast luxury automotive showroom PMREM environment map used
 * in the Garage so metallic clearcoat paint and Rolls-Royce chrome panels gleam with
 * crisp overhead LED softboxes, warm/cool side rim strips, and deep floor contrast.
 */
export function createGarageStudioEnvMap(renderer: THREE.WebGLRenderer): THREE.Texture {
  const studio = new THREE.Scene();

  const domeGeo = new THREE.SphereGeometry(20, 32, 20);
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDir;
      void main() {
        float y = vDir.y;
        vec3 col;
        if (y >= 0.0) {
          vec3 horiz = vec3(0.42, 0.40, 0.37);
          vec3 wall = vec3(0.14, 0.16, 0.20);
          vec3 ceil = vec3(0.085, 0.10, 0.13);
          col = mix(horiz, wall, smoothstep(0.0, 0.26, y));
          col = mix(col, ceil, smoothstep(0.28, 0.84, y));
          col += vec3(0.46, 0.42, 0.38) * exp(-abs(y - 0.06) * 10.0);
        } else {
          col = mix(vec3(0.22, 0.21, 0.20), vec3(0.065, 0.07, 0.08), smoothstep(0.0, -0.35, y));
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  studio.add(new THREE.Mesh(domeGeo, domeMat));

  const strips: { pos: [number, number, number]; w: number; h: number; color: number; mult: number }[] = [
    // Broad overhead diffused scrim softboxes (GT7 photography tent look)
    { pos: [0, 12, 0], w: 22, h: 6.5, color: 0xf6f8fc, mult: 1.85 },
    { pos: [-7, 10, 3], w: 18, h: 4.5, color: 0xdceaff, mult: 1.45 },
    { pos: [7, 10, -3], w: 18, h: 4.5, color: 0xffebd2, mult: 1.45 },
    // Soft wide side reflection cards for gentle contoured body rolls
    { pos: [14, 3.8, 4], w: 20, h: 4.2, color: 0xffdcb0, mult: 1.6 },
    { pos: [-14, 4.2, 3], w: 20, h: 4.2, color: 0xcbe2ff, mult: 1.5 },
    // Gentle front key softbox
    { pos: [3, 5.6, 14], w: 14, h: 4.8, color: 0xffffff, mult: 1.45 },
  ];

  const geos: THREE.PlaneGeometry[] = [];
  const mats: THREE.MeshBasicMaterial[] = [];
  for (const s of strips) {
    const g = new THREE.PlaneGeometry(s.w, s.h);
    const m = new THREE.MeshBasicMaterial({
      color: new THREE.Color(s.color).multiplyScalar(s.mult),
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(...s.pos);
    mesh.lookAt(0, 0.9, 0);
    studio.add(mesh);
    geos.push(g);
    mats.push(m);
  }

  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(studio, 0.032);
  pmrem.dispose();

  domeGeo.dispose();
  domeMat.dispose();
  for (const g of geos) g.dispose();
  for (const m of mats) m.dispose();

  return rt.texture;
}
