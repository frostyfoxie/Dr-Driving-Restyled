import * as THREE from 'three';

/**
 * Shared automotive night-lighting assets & procedural textures:
 *  - Crisp pixelated red LED matrix taillight texture (side taillights only; lit during braking)
 *  - Crisp pixelated yellow/amber LED matrix turn-signal texture (blinks on turns)
 *  - Short, softly diffused, zero-hard-edge downward headlight ground wash (no clipped parabolas)
 *  - Very short, softly diffused twin-side crimson brake-light ground wash (shorter than headlights, brake-only)
 *
 * All textures are self-contained procedural canvases (zero external asset fetches).
 */

export interface SharedCarLightAssets {
  ledTailMap: THREE.CanvasTexture;
  ledTailEmissive: THREE.CanvasTexture;
  ledTurnMap: THREE.CanvasTexture;
  ledTurnEmissive: THREE.CanvasTexture;
  headConeGeo: THREE.PlaneGeometry;
  headConeMat: THREE.MeshBasicMaterial;
  tailSpillGeo: THREE.PlaneGeometry;
  tailSpillMat: THREE.MeshBasicMaterial;
  tailSpillBrakeMat: THREE.MeshBasicMaterial;
  dispose: () => void;
}

function makeLedMatrixCanvas(mode: 'red' | 'amber', emissiveOnly: boolean): HTMLCanvasElement {
  const W = 256;
  const H = 96;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;

  // Smoked dark automotive taillight housing backing
  ctx.fillStyle = emissiveOnly ? '#000000' : mode === 'red' ? '#120303' : '#140c02';
  ctx.fillRect(0, 0, W, H);

  const cols = 16;
  const rows = 6;
  const padX = 12;
  const padY = 10;
  const cellW = (W - padX * 2) / cols;
  const cellH = (H - padY * 2) / rows;

  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      // Taper outer corners slightly for a sleek modern automotive LED bar silhouette
      const isCorner = (r === 0 || r === rows - 1) && (col === 0 || col === cols - 1);
      if (isCorner) continue;

      const x = padX + col * cellW;
      const y = padY + r * cellH;
      const dw = cellW * 0.72;
      const dh = cellH * 0.68;
      const dx = x + (cellW - dw) * 0.5;
      const dy = y + (cellH - dh) * 0.5;

      const isEdgeBand = r === 0 || r === rows - 1;
      const isCoreBand = r === 2 || r === 3;
      const wave = 0.88 + 0.12 * Math.sin(col * 0.85 + r * 1.1);
      const gain = (isCoreBand ? 1.0 : isEdgeBand ? 0.78 : 0.90) * wave;

      if (!emissiveOnly) {
        ctx.fillStyle = mode === 'red' ? '#240404' : '#2a1a02';
        ctx.fillRect(dx - 1, dy - 1, dw + 2, dh + 2);
      }

      const rad = Math.min(dw, dh) * 0.24;
      if (mode === 'red') {
        const red = Math.round(Math.min(255, 255 * gain));
        const grn = Math.round(Math.min(255, (isCoreBand ? 24 : 10) * gain));
        const blu = Math.round(Math.min(255, (isCoreBand ? 12 : 5) * gain));
        ctx.fillStyle = `rgb(${red},${grn},${blu})`;
      } else {
        const red = Math.round(Math.min(255, 255 * gain));
        const grn = Math.round(Math.min(255, (isCoreBand ? 196 : 162) * gain));
        const blu = Math.round(Math.min(255, (isCoreBand ? 26 : 8) * gain));
        ctx.fillStyle = `rgb(${red},${grn},${blu})`;
      }
      ctx.beginPath();
      ctx.roundRect(dx, dy, dw, dh, rad);
      ctx.fill();

      // Tiny hot center inside each individual LED chip
      ctx.fillStyle =
        mode === 'red'
          ? isCoreBand
            ? `rgba(255, 108, 66, ${(0.82 * gain).toFixed(2)})`
            : `rgba(255, 70, 40, ${(0.58 * gain).toFixed(2)})`
          : isCoreBand
            ? `rgba(255, 240, 145, ${(0.92 * gain).toFixed(2)})`
            : `rgba(255, 212, 84, ${(0.72 * gain).toFixed(2)})`;
      ctx.beginPath();
      ctx.roundRect(dx + dw * 0.22, dy + dh * 0.22, dw * 0.56, dh * 0.56, rad * 0.6);
      ctx.fill();
    }
  }

  if (!emissiveOnly) {
    ctx.strokeStyle = 'rgba(0,0,0,0.62)';
    ctx.lineWidth = 2;
    ctx.strokeRect(3, 3, W - 6, H - 6);
  }

  return c;
}

/**
 * Generates ONE smooth, feathered, downward-angled warm-white headlight ground wash.
 * Strictly fades to alpha = 0 well inside all four canvas borders so there are ZERO
 * clipped sharp edges and ZERO multi-parabola artifacts.
 */
function makeHeadlightBeamConeCanvas(): HTMLCanvasElement {
  const W = 256;
  const H = 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, W, H);

  // Soft unified diffused wash (bottom = closer to bumper, top = long feathered fade forward with zero sharp parabola)
  const img = ctx.createImageData(W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    // v = 0 at far edge (top), v = 1 right near bumper (bottom)
    const v = y / (H - 1);
    const smooth = (t: number) => {
      const c = Math.max(0, Math.min(1, t));
      return c * c * (3 - 2 * c);
    };
    // Very long smooth cubic-hermite fade forward so low interior camera never sees a front arc/parabola
    const farT = smooth(v / 0.80);
    const nearT = smooth((1.0 - v) / 0.22);
    const lon = farT * farT * nearT;

    // Gentle wide Gaussian lateral falloff (no hard ellipse rim)
    const sigma = 0.22 + (1.0 - v) * 0.14;

    for (let x = 0; x < W; x++) {
      const u = x / (W - 1) - 0.5;
      // Dual overlapping HID projector lobes + soft shared wide spill
      const dL = (u + 0.13) / (0.12 + (1.0 - v) * 0.09);
      const dR = (u - 0.13) / (0.12 + (1.0 - v) * 0.09);
      const dualCore = Math.min(1.0, Math.exp(-dL * dL * 0.55) + Math.exp(-dR * dR * 0.55));
      const gLat = Math.exp(-(u * u) / (2 * sigma * sigma));

      // Hard safety feather near all four borders so clamp-to-edge always hits strict 0
      const edgeX = smooth(Math.min(x, W - 1 - x) / 30);
      const edgeY = smooth(Math.min(y, H - 1 - y) / 28);
      const beam = gLat * 0.58 + dualCore * 0.55;
      const alpha = lon * beam * edgeX * edgeY * 0.34;

      const idx = (y * W + x) * 4;
      d[idx] = 255;
      d[idx + 1] = 236;
      d[idx + 2] = 204;
      d[idx + 3] = Math.round(Math.max(0, Math.min(255, alpha * 255)));
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/**
 * Generates a very short, super-soft twin-side crimson brake-light ground wash.
 * No hard rectangular bar, no center hot spot, strictly alpha = 0 well inside all borders.
 */
function makeTaillightSpillCanvas(braking: boolean): HTMLCanvasElement {
  const W = 256;
  const H = 192;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, W, H);

  if (!braking) return c;

  const img = ctx.createImageData(W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    // v = 0 closest to rear bumper (top), v = 1 fading back away from car (bottom)
    const v = y / (H - 1);
    const envNear = Math.pow(Math.max(0, Math.min(1, v / 0.24)), 1.6);
    const envFar = Math.pow(Math.max(0, Math.min(1, (1.0 - v) / 0.76)), 2.2);
    const lon = v < 0.24 ? envNear : envFar;

    for (let x = 0; x < W; x++) {
      const u = x / (W - 1);
      // Twin diffused side pools aligned strictly behind left & right taillights (no center red glow!)
      const dL = (u - 0.24) / 0.21;
      const dR = (u - 0.76) / 0.21;
      const gL = Math.abs(dL) >= 1.0 ? 0.0 : Math.pow(Math.cos(dL * Math.PI * 0.5), 2.2);
      const gR = Math.abs(dR) >= 1.0 ? 0.0 : Math.pow(Math.cos(dR * Math.PI * 0.5), 2.2);
      const side = Math.min(1.0, gL + gR);

      const edgeX = Math.min(1, x / 20, (W - 1 - x) / 20);
      const edgeY = Math.min(1, y / 18, (H - 1 - y) / 22);
      const alpha = lon * side * edgeX * edgeY * 0.44;

      const idx = (y * W + x) * 4;
      d[idx] = 255;
      d[idx + 1] = 24;
      d[idx + 2] = 14;
      d[idx + 3] = Math.round(Math.max(0, Math.min(255, alpha * 255)));
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

let _shared: SharedCarLightAssets | null = null;

export function getSharedCarLightAssets(): SharedCarLightAssets {
  if (_shared) return _shared;

  const ledTailMap = new THREE.CanvasTexture(makeLedMatrixCanvas('red', false));
  ledTailMap.colorSpace = THREE.SRGBColorSpace;
  ledTailMap.minFilter = THREE.LinearMipmapLinearFilter;
  ledTailMap.magFilter = THREE.NearestFilter;
  ledTailMap.needsUpdate = true;

  const ledTailEmissive = new THREE.CanvasTexture(makeLedMatrixCanvas('red', true));
  ledTailEmissive.colorSpace = THREE.SRGBColorSpace;
  ledTailEmissive.minFilter = THREE.LinearMipmapLinearFilter;
  ledTailEmissive.magFilter = THREE.NearestFilter;
  ledTailEmissive.needsUpdate = true;

  const ledTurnMap = new THREE.CanvasTexture(makeLedMatrixCanvas('amber', false));
  ledTurnMap.colorSpace = THREE.SRGBColorSpace;
  ledTurnMap.minFilter = THREE.LinearMipmapLinearFilter;
  ledTurnMap.magFilter = THREE.NearestFilter;
  ledTurnMap.needsUpdate = true;

  const ledTurnEmissive = new THREE.CanvasTexture(makeLedMatrixCanvas('amber', true));
  ledTurnEmissive.colorSpace = THREE.SRGBColorSpace;
  ledTurnEmissive.minFilter = THREE.LinearMipmapLinearFilter;
  ledTurnEmissive.magFilter = THREE.NearestFilter;
  ledTurnEmissive.needsUpdate = true;

  const headTex = new THREE.CanvasTexture(makeHeadlightBeamConeCanvas());
  headTex.colorSpace = THREE.SRGBColorSpace;
  headTex.wrapS = THREE.ClampToEdgeWrapping;
  headTex.wrapT = THREE.ClampToEdgeWrapping;
  headTex.needsUpdate = true;

  const tailTex = new THREE.CanvasTexture(makeTaillightSpillCanvas(false));
  tailTex.colorSpace = THREE.SRGBColorSpace;
  tailTex.wrapS = THREE.ClampToEdgeWrapping;
  tailTex.wrapT = THREE.ClampToEdgeWrapping;
  tailTex.needsUpdate = true;

  const tailBrakeTex = new THREE.CanvasTexture(makeTaillightSpillCanvas(true));
  tailBrakeTex.colorSpace = THREE.SRGBColorSpace;
  tailBrakeTex.wrapS = THREE.ClampToEdgeWrapping;
  tailBrakeTex.wrapT = THREE.ClampToEdgeWrapping;
  tailBrakeTex.needsUpdate = true;

  // Wide, smoothly extended diffused headlight wash (6.2m wide x 10.6m long — zero sharp front parabola in interior cam)
  const headConeGeo = new THREE.PlaneGeometry(6.2, 10.6);
  headConeGeo.rotateX(-Math.PI / 2);
  headConeGeo.translate(0, 0.025, 5.15);

  const headConeMat = new THREE.MeshBasicMaterial({
    map: headTex,
    transparent: true,
    opacity: 0.56,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    toneMapped: false,
    fog: true,
    side: THREE.DoubleSide,
  });

  // Compact, short twin-side brake-light asphalt wash (~1.15m behind bumper)
  const tailSpillGeo = new THREE.PlaneGeometry(2.2, 1.15);
  tailSpillGeo.rotateX(-Math.PI / 2);
  tailSpillGeo.translate(0, 0.027, -0.57);

  const tailSpillMat = new THREE.MeshBasicMaterial({
    map: tailTex,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    toneMapped: false,
    fog: true,
    side: THREE.DoubleSide,
  });

  const tailSpillBrakeMat = new THREE.MeshBasicMaterial({
    map: tailBrakeTex,
    transparent: true,
    opacity: 0.94,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    toneMapped: false,
    fog: true,
    side: THREE.DoubleSide,
  });

  _shared = {
    ledTailMap,
    ledTailEmissive,
    ledTurnMap,
    ledTurnEmissive,
    headConeGeo,
    headConeMat,
    tailSpillGeo,
    tailSpillMat,
    tailSpillBrakeMat,
    dispose: () => {
      ledTailMap.dispose();
      ledTailEmissive.dispose();
      ledTurnMap.dispose();
      ledTurnEmissive.dispose();
      headTex.dispose();
      tailTex.dispose();
      tailBrakeTex.dispose();
      headConeGeo.dispose();
      headConeMat.dispose();
      tailSpillGeo.dispose();
      tailSpillMat.dispose();
      tailSpillBrakeMat.dispose();
      _shared = null;
    },
  };
  return _shared;
}

export interface CarGroundLightRig {
  group: THREE.Group;
  headMesh: THREE.Mesh;
  tailMesh: THREE.Mesh;
  update: (headOn: boolean, tailOn: boolean, braking: boolean, frontScaleZ?: number, rearScaleZ?: number) => void;
}

/**
 * Lightweight zero-allocation ground illumination decals attached to each vehicle rig:
 * casts a compact, softly diffused warm-white wash ahead and short twin-side crimson wash when braking.
 */
export function createCarGroundLightRig(
  frontBumperZ: number,
  rearBumperZ: number,
  widthScale = 1.0
): CarGroundLightRig {
  const shared = getSharedCarLightAssets();
  const group = new THREE.Group();

  shared.headConeGeo.computeBoundingSphere();
  shared.tailSpillGeo.computeBoundingSphere();

  const headMesh = new THREE.Mesh(shared.headConeGeo, shared.headConeMat);
  headMesh.position.set(0, 0, frontBumperZ - 0.15);
  headMesh.scale.set(widthScale, 1, 1);
  headMesh.visible = false;
  headMesh.frustumCulled = true;
  headMesh.renderOrder = 1;
  group.add(headMesh);

  const tailMesh = new THREE.Mesh(shared.tailSpillGeo, shared.tailSpillBrakeMat);
  tailMesh.position.set(0, 0, rearBumperZ + 0.15);
  tailMesh.scale.set(widthScale, 1, 1);
  tailMesh.visible = false;
  tailMesh.frustumCulled = true;
  tailMesh.renderOrder = 1;
  group.add(tailMesh);

  const update = (headOn: boolean, _tailOn: boolean, braking: boolean, frontScaleZ = 1.0, rearScaleZ = 1.0) => {
    headMesh.visible = headOn;
    if (headOn) headMesh.scale.z = frontScaleZ;
    // Red ground reflection glows ONLY while braking
    tailMesh.visible = braking;
    if (braking) {
      if (tailMesh.material !== shared.tailSpillBrakeMat) tailMesh.material = shared.tailSpillBrakeMat;
      tailMesh.scale.z = rearScaleZ;
    }
  };

  return { group, headMesh, tailMesh, update };
}

export function disposeSharedCarLightAssets(): void {
  _shared?.dispose();
}
