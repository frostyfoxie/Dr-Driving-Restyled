import * as THREE from 'three';

type Vec3 = [number, number, number];
type Vec2 = [number, number];

class MeshBuilder {
  pos: number[] = [];
  uv: number[] = [];

  pushTri(a: Vec3, b: Vec3, c: Vec3, ua: Vec2, ub: Vec2, uc: Vec2): void {
    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.uv.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
  }

  /** Pushes a quad (a,b,c,d) ensuring outward CCW winding relative to `outNormal`. */
  pushQuad(
    a: Vec3,
    b: Vec3,
    c: Vec3,
    d: Vec3,
    ua: Vec2,
    ub: Vec2,
    uc: Vec2,
    ud: Vec2,
    outNormal: Vec3
  ): void {
    const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
    const e2x = d[0] - a[0], e2y = d[1] - a[1], e2z = d[2] - a[2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const dot = nx * outNormal[0] + ny * outNormal[1] + nz * outNormal[2];
    if (dot >= 0) {
      this.pushTri(a, b, c, ua, ub, uc);
      this.pushTri(a, c, d, ua, uc, ud);
    } else {
      this.pushTri(a, d, c, ua, ud, uc);
      this.pushTri(a, c, b, ua, uc, ub);
    }
  }

  /** Adds an axis-aligned rectangular box with box-projected world-scale UVs and optional floral top-cap UV band. */
  addBox(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    uScale: number,
    v0: number,
    v1: number,
    uvOffset = 0,
    topBand?: [number, number],
    topAlongZ = false
  ): void {
    const dx = Math.abs(x1 - x0) * uScale;
    const dz = Math.abs(z1 - z0) * uScale;
    const dy = Math.abs(y1 - y0) * uScale;
    const vm = v0 + Math.min(v1 - v0, dy * (v1 - v0));

    // +Y top (uses dedicated floral frieze band when provided, oriented lengthwise along the arm)
    const tv0 = topBand ? topBand[0] : v0;
    const tv1 = topBand ? topBand[1] : v0 + dz * (v1 - v0) * 0.25;
    if (topAlongZ) {
      this.pushQuad(
        [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0],
        [uvOffset, tv0], [uvOffset + dz, tv0], [uvOffset + dz, tv1], [uvOffset, tv1],
        [0, 1, 0]
      );
    } else {
      this.pushQuad(
        [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0],
        [uvOffset, tv0], [uvOffset, tv1], [uvOffset + dx, tv1], [uvOffset + dx, tv0],
        [0, 1, 0]
      );
    }
    // +Z front
    this.pushQuad(
      [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
      [uvOffset, v1], [uvOffset + dx, v1], [uvOffset + dx, v0], [uvOffset, v0],
      [0, 0, 1]
    );
    // -Z back
    this.pushQuad(
      [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0],
      [uvOffset, v1], [uvOffset + dx, v1], [uvOffset + dx, v0], [uvOffset, v0],
      [0, 0, -1]
    );
    // +X right
    this.pushQuad(
      [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1],
      [uvOffset, v1], [uvOffset + dz, v1], [uvOffset + dz, v0], [uvOffset, v0],
      [1, 0, 0]
    );
    // -X left
    this.pushQuad(
      [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0],
      [uvOffset, v1], [uvOffset + dz, v1], [uvOffset + dz, v0], [uvOffset, v0],
      [-1, 0, 0]
    );
    void vm;
  }

  toGeometry(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    // Three.js r151+ reads aoMap from uv1
    geo.setAttribute('uv1', new THREE.Float32BufferAttribute(this.uv.slice(), 2));
    geo.computeVertexNormals();
    return geo;
  }
}

/**
 * Builds the 3D Indian-style road median divider geometry for one 140m x 140m tile.
 * Sits centered along the 4 street arms (x=0, |z| in [11.4, 70] and z=0, |x| in [11.4, 70]),
 * matching `centersplit` physics zones and keeping intersections cleanly open.
 */
export function buildIndianDividerGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder();

  const addArm = (alongZ: boolean, sign: number) => {
    const sStart = 9.95; // clean flat vertical plane end facing the intersection
    const s1 = 70.0; // meet neighboring tile flush at tile boundary
    const pt = (lat: number, y: number, lon: number): Vec3 =>
      alongZ ? [lat, y, sign * lon] : [sign * lon, y, lat];
    const nrm = (lat: number, y: number, lon: number): Vec3 =>
      alongZ ? [lat, y, sign * lon] : [sign * lon, y, lat];

    // New Jersey concrete barrier profile cleanly enveloping road_road.obj's +-0.272m x 0.538m strip
    const tiers: [number, number][] = [
      [0.0, 0.36],
      [0.20, 0.36],
      [0.57, 0.295],
      [0.82, 0.21],
    ];
    const uTile = 0.16; // 6.25m per 3-cycle UV repeat (~1.04m per yellow/black concrete stripe)
    const u0 = sStart * uTile;
    const u1 = s1 * uTile;

    // 1. Main sloped Jersey concrete sides (both +lat and -lat)
    for (let t = 0; t < tiers.length - 1; t++) {
      const [ya, wa] = tiers[t];
      const [yb, wb] = tiers[t + 1];
      const va = 0.48 - (ya / 0.82) * 0.45;
      const vb = 0.48 - (yb / 0.82) * 0.45;
      for (const ls of [-1, 1]) {
        b.pushQuad(
          pt(ls * wa, ya, sStart),
          pt(ls * wa, ya, s1),
          pt(ls * wb, yb, s1),
          pt(ls * wb, yb, sStart),
          [u0, va],
          [u1, va],
          [u1, vb],
          [u0, vb],
          nrm(ls, 0.22, 0)
        );
      }
    }

    // Top concrete flat deck (y = 0.82)
    b.pushQuad(
      pt(-0.21, 0.82, sStart),
      pt(-0.21, 0.82, s1),
      pt(0.21, 0.82, s1),
      pt(0.21, 0.82, sStart),
      [u0, 0.03],
      [u1, 0.03],
      [u1, 0.09],
      [u0, 0.09],
      [0, 1, 0]
    );

    // 2. Plain flat vertical concrete end cap at sStart (no artificial bevel or slope)
    for (let t = 0; t < tiers.length - 1; t++) {
      const [ya, wa] = tiers[t];
      const [yb, wb] = tiers[t + 1];
      const va = 0.48 - (ya / 0.82) * 0.45;
      const vb = 0.48 - (yb / 0.82) * 0.45;
      b.pushQuad(
        pt(-wa, ya, sStart),
        pt(wa, ya, sStart),
        pt(wb, yb, sStart),
        pt(-wb, yb, sStart),
        [0.02, va],
        [0.18, va],
        [0.18, vb],
        [0.02, vb],
        nrm(0, 0, -1)
      );
    }
  };

  addArm(true, 1);
  addArm(true, -1);
  addArm(false, 1);
  addArm(false, -1);

  return b.toGeometry();
}

/**
 * Builds the carved terracotta mosaic perimeter fence wall on the building side of BOTH sides
 * of every road (|x|,|z| in [10.14, 10.58] to +-70m). Vertical faces showcase the full
 * ornate star/lotus/jali mosaic and sandstone plinth; ALL top surfaces display the scrolling
 * floral frieze band (v in [0.075, 0.185]) running lengthwise along the fence.
 */
export function buildShortWallGeometry(withGates = false): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const baseY = 0.08;
  const wallTop = 0.96;
  const capTop = 1.06;
  const inner = 10.14;
  const outer = 10.58; // 0.44m thick rectangular wall
  const capIn = 10.10;
  const capOut = 10.62; // 0.52m overhanging coping ledge
  const uvScale = 0.24; // ~4.17m per panel repeat (crisp aspect ratio on terracotta lotus mosaic)
  const floralTop: [number, number] = [0.075, 0.185];
  // Open World leaves two wide drive-through gates ([17..33] = 16m, [45..60] = 15m) per arm so cars can pull up near the houses
  const segs: [number, number][] = withGates
    ? [[outer, 17.0], [33.0, 45.0], [60.0, 70.0]]
    : [[outer, 70.0]];

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const ix = sx * inner;
      const ox = sx * outer;
      const cix = sx * capIn;
      const cox = sx * capOut;
      const iz = sz * inner;
      const oz = sz * outer;
      const ciz = sz * capIn;
      const coz = sz * capOut;

      // Corner pillar at sidewalk intersection corner (full mosaic on sides, floral pattern on top!)
      const pMinX = Math.min(cix, cox) - 0.03;
      const pMaxX = Math.max(cix, cox) + 0.03;
      const pMinZ = Math.min(ciz, coz) - 0.03;
      const pMaxZ = Math.max(ciz, coz) + 0.03;
      b.addBox(pMinX, baseY, pMinZ, pMaxX, capTop + 0.08, pMaxZ, 0.35, 0.0, 1.0, 0.08, floralTop, false);

      // X-direction wall arm (from |x|=outer out to |x|=70.0)
      const zMin = Math.min(iz, oz);
      const zMax = Math.max(iz, oz);
      const czMin = Math.min(ciz, coz);
      const czMax = Math.max(ciz, coz);
      for (const [s0, s1] of segs) {
        const xStart = Math.min(sx * s0, sx * s1);
        const xEnd = Math.max(sx * s0, sx * s1);
        b.addBox(xStart, baseY, zMin, xEnd, wallTop, zMax, uvScale, 0.185, 0.99, 0, floralTop, false);
        b.addBox(xStart, wallTop, czMin, xEnd, capTop, czMax, uvScale, 0.0, 0.185, 0, floralTop, false);
        if (withGates) {
          for (const gPos of [s0, s1]) {
            if (gPos <= outer + 0.01 || gPos >= 69.99) continue;
            const gx = sx * gPos;
            b.addBox(gx - 0.30, baseY, czMin - 0.03, gx + 0.30, capTop + 0.10, czMax + 0.03, 0.35, 0.0, 1.0, 0.08, floralTop, false);
          }
        }
      }

      // Z-direction wall arm (from |z|=outer out to |z|=70.0)
      const xMin = Math.min(ix, ox);
      const xMax = Math.max(ix, ox);
      const cxMin = Math.min(cix, cox);
      const cxMax = Math.max(cix, cox);
      for (const [s0, s1] of segs) {
        const zStart = Math.min(sz * s0, sz * s1);
        const zEnd = Math.max(sz * s0, sz * s1);
        b.addBox(xMin, baseY, zStart, xMax, wallTop, zEnd, uvScale, 0.185, 0.99, 0, floralTop, true);
        b.addBox(cxMin, wallTop, zStart, cxMax, capTop, zEnd, uvScale, 0.0, 0.185, 0, floralTop, true);
        if (withGates) {
          for (const gPos of [s0, s1]) {
            if (gPos <= outer + 0.01 || gPos >= 69.99) continue;
            const gz = sz * gPos;
            b.addBox(cxMin - 0.03, baseY, gz - 0.30, cxMax + 0.03, capTop + 0.10, gz + 0.30, 0.35, 0.0, 1.0, 0.08, floralTop, true);
          }
        }
      }
    }
  }

  return b.toGeometry();
}

export interface ArchitecturePbrSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  aoMap?: THREE.CanvasTexture;
  metalnessMap?: THREE.CanvasTexture;
  emissiveMap?: THREE.CanvasTexture;
}

function hash(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function makeTex(canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = false;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

export interface DividerConcreteMaps {
  albedo: HTMLImageElement;
  normal: HTMLImageElement;
  roughness: HTMLImageElement;
  displacement: HTMLImageElement;
}

/**
 * Generates an Indian Highway / City Divider PBR set:
 * - v in [0.00, 0.50]: user-attached yellow/black striped concrete PBR maps (with procedural fallback)
 * - v in [0.50, 0.72]: chevron bullnose hazard stripes & amber reflective cat's-eyes
 * - v in [0.72, 1.00]: painted dark gunmetal steel guard railing
 */
export function createIndianDividerTextures(concrete?: DividerConcreteMaps): ArchitecturePbrSet {
  const S = concrete ? 1024 : 512;
  const col = document.createElement('canvas');
  const rgh = document.createElement('canvas');
  const met = document.createElement('canvas');
  const ems = document.createElement('canvas');
  const nrm = document.createElement('canvas');
  for (const c of [col, rgh, met, ems, nrm]) {
    c.width = S;
    c.height = S;
  }

  const cCtx = col.getContext('2d')!;
  const rCtx = rgh.getContext('2d')!;
  const mCtx = met.getContext('2d')!;
  const eCtx = ems.getContext('2d')!;
  const nCtx = nrm.getContext('2d')!;

  const cImg = cCtx.createImageData(S, S);
  const rImg = rCtx.createImageData(S, S);
  const mImg = mCtx.createImageData(S, S);
  const eImg = eCtx.createImageData(S, S);
  const nImg = nCtx.createImageData(S, S);
  const hMap = new Float32Array(S * S);

  for (let y = 0; y < S; y++) {
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const idx = (y * S + x) * 4;
      const noise = (hash(x, y) - 0.5) * 0.14;
      const grit = (hash(Math.floor(x / 2), Math.floor(y / 2)) - 0.5) * 0.1;

      let cr = 200, cg = 200, cb = 200;
      let rough = 0.85;
      let metal = 0.0;
      let er = 0, eg = 0, eb = 0;
      let h = 0.5 + noise * 0.5 + grit * 0.5;

      if (v < 0.50) {
        // Fallback procedural yellow & black concrete (overwritten below when PBR maps are provided)
        const isBlack = u < 0.5;
        const seamDist = Math.min(Math.abs(u - 0.5), u, 1 - u);
        const grime = Math.max(0, (v - 0.34) / 0.16);
        if (isBlack) {
          cr = 34 + grime * 34;
          cg = 36 + grime * 32;
          cb = 40 + grime * 28;
          rough = 0.84;
        } else {
          cr = 236 - grime * 48;
          cg = 176 - grime * 42;
          cb = 18 + grime * 20;
          rough = 0.62 + grime * 0.25;
        }
        if (seamDist < 0.014) {
          h -= 0.35;
          cr *= 0.65;
          cg *= 0.65;
          cb *= 0.65;
        }
        cr += noise * 45;
        cg += noise * 42;
        cb += noise * 38;
      } else if (v < 0.72) {
        // Hazard bullnose chevrons (left half) & amber cat's-eye reflectors (right half)
        if (u > 0.52) {
          cr = 255; cg = 172; cb = 24;
          rough = 0.14;
          metal = 0.15;
          er = 255; eg = 145; eb = 20;
          h = 0.82;
        } else {
          const stripe = Math.floor(u * 8 + v * 8) % 2 === 0;
          cr = stripe ? 238 : 30;
          cg = stripe ? 178 : 32;
          cb = stripe ? 18 : 35;
          rough = stripe ? 0.55 : 0.82;
        }
      } else {
        // Painted dark gunmetal steel guard rail with subtle yellow safety tip accent
        const stripe = v > 0.84 && v < 0.89 && u > 0.4 && u < 0.6;
        if (stripe) {
          cr = 235; cg = 180; cb = 24;
          rough = 0.38;
          metal = 0.35;
        } else {
          cr = 62 + noise * 22;
          cg = 68 + noise * 22;
          cb = 76 + noise * 24;
          rough = 0.34;
          metal = 0.82;
        }
      }

      hMap[y * S + x] = h;
      cImg.data[idx] = Math.max(0, Math.min(255, Math.round(cr)));
      cImg.data[idx + 1] = Math.max(0, Math.min(255, Math.round(cg)));
      cImg.data[idx + 2] = Math.max(0, Math.min(255, Math.round(cb)));
      cImg.data[idx + 3] = 255;

      const rv = Math.max(0, Math.min(255, Math.round(rough * 255)));
      rImg.data[idx] = rv; rImg.data[idx + 1] = rv; rImg.data[idx + 2] = rv; rImg.data[idx + 3] = 255;

      const mv = Math.max(0, Math.min(255, Math.round(metal * 255)));
      mImg.data[idx] = mv; mImg.data[idx + 1] = mv; mImg.data[idx + 2] = mv; mImg.data[idx + 3] = 255;

      eImg.data[idx] = er; eImg.data[idx + 1] = eg; eImg.data[idx + 2] = eb; eImg.data[idx + 3] = 255;
    }
  }

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = (y * S + x) * 4;
      const xl = hMap[y * S + ((x - 1 + S) % S)];
      const xr = hMap[y * S + ((x + 1) % S)];
      const yt = hMap[((y - 1 + S) % S) * S + x];
      const yb = hMap[((y + 1) % S) * S + x];
      const dx = (xr - xl) * 2.4;
      const dy = (yb - yt) * 2.4;
      const inv = 1 / Math.hypot(dx, dy, 1);
      nImg.data[idx] = Math.round(((-dx * inv) * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round(((-dy * inv) * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  mCtx.putImageData(mImg, 0, 0);
  eCtx.putImageData(eImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);

  // Composite the high-res yellow/black striped concrete PBR set into the barrier body band (v in [0, 0.50])
  if (concrete) {
    const bandH = S / 2;
    cCtx.drawImage(concrete.albedo, 0, 0, S, bandH);
    nCtx.drawImage(concrete.normal, 0, 0, S, bandH);
    rCtx.drawImage(concrete.roughness, 0, 0, S, bandH);

    // Subtle micro-AO from displacement/height map + gentle road dust at bottom edge
    const hCanvas = document.createElement('canvas');
    hCanvas.width = S;
    hCanvas.height = bandH;
    const hCtx = hCanvas.getContext('2d')!;
    hCtx.drawImage(concrete.displacement, 0, 0, S, bandH);
    const hData = hCtx.getImageData(0, 0, S, bandH).data;
    const bCol = cCtx.getImageData(0, 0, S, bandH);
    const bRgh = rCtx.getImageData(0, 0, S, bandH);
    const cd = bCol.data;
    const rd = bRgh.data;

    for (let y = 0; y < bandH; y++) {
      const vNorm = y / bandH; // 0 = top of barrier, 1 = ground edge
      const grime = Math.max(0, (vNorm - 0.72) / 0.28) * 0.16;
      for (let x = 0; x < S; x++) {
        const i = (y * S + x) * 4;
        const hVal = hData[i] / 255;
        const ao = (0.94 + hVal * 0.12) * (1 - grime);
        cd[i] = Math.min(255, Math.round(cd[i] * ao));
        cd[i + 1] = Math.min(255, Math.round(cd[i + 1] * ao));
        cd[i + 2] = Math.min(255, Math.round(cd[i + 2] * ao));
        // Keep matte concrete roughness realistic (0.58..0.88)
        const rv = Math.round((0.58 + (rd[i] / 255) * 0.30) * 255);
        rd[i] = rv;
        rd[i + 1] = rv;
        rd[i + 2] = rv;
      }
    }
    cCtx.putImageData(bCol, 0, 0);
    rCtx.putImageData(bRgh, 0, 0);
  }

  return {
    map: makeTex(col, true),
    normalMap: makeTex(nrm, false),
    roughnessMap: makeTex(rgh, false),
    metalnessMap: makeTex(met, false),
    emissiveMap: makeTex(ems, true),
  };
}

export interface FenceMosaicMaps {
  albedo: HTMLImageElement;
  normal: HTMLImageElement;
  roughness: HTMLImageElement;
  ao: HTMLImageElement;
}

/**
 * Loads the user-provided ornate terracotta floral mosaic PBR set onto the short
 * perimeter fence walls (with procedural fallback). Cleanly patches out the tiny
 * corner watermark mark on the bottom-right sandstone plinth so repeats are seamless.
 */
export function createShortWallTextures(fence?: FenceMosaicMaps): ArchitecturePbrSet {
  if (fence) {
    const W = 1024;
    const H = 512;
    const drawClean = (img: HTMLImageElement, patchMark: boolean) => {
      const c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0, W, H);
      if (patchMark) {
        // Patch the tiny diamond mark near bottom-right sandstone plinth from matching sandstone beside it
        const px = Math.round(W * 0.885);
        const py = Math.round(H * 0.835);
        const pw = Math.round(W * 0.058);
        const ph = Math.round(H * 0.115);
        ctx.drawImage(c, Math.round(W * 0.72), py, pw, ph, px, py, pw, ph);
      }
      return c;
    };

    const col = drawClean(fence.albedo, true);
    const nrm = drawClean(fence.normal, true);
    const rgh = drawClean(fence.roughness, true);
    const ao = drawClean(fence.ao, true);

    // Calibrate roughness subtly (0.52..0.92) so glazed lotus tiles gleam while terracotta stays matte
    const rCtx = rgh.getContext('2d')!;
    const rId = rCtx.getImageData(0, 0, W, H);
    const rd = rId.data;
    for (let i = 0; i < rd.length; i += 4) {
      const v = rd[i] / 255;
      const rv = Math.round((0.52 + v * 0.40) * 255);
      rd[i] = rv;
      rd[i + 1] = rv;
      rd[i + 2] = rv;
      rd[i + 3] = 255;
    }
    rCtx.putImageData(rId, 0, 0);

    return {
      map: makeTex(col, true),
      normalMap: makeTex(nrm, false),
      roughnessMap: makeTex(rgh, false),
      aoMap: makeTex(ao, false),
    };
  }

  const S = 512;
  const col = document.createElement('canvas');
  const rgh = document.createElement('canvas');
  const nrm = document.createElement('canvas');
  for (const c of [col, rgh, nrm]) {
    c.width = S;
    c.height = S;
  }

  const cCtx = col.getContext('2d')!;
  const rCtx = rgh.getContext('2d')!;
  const nCtx = nrm.getContext('2d')!;
  const cImg = cCtx.createImageData(S, S);
  const rImg = rCtx.createImageData(S, S);
  const nImg = nCtx.createImageData(S, S);
  const hMap = new Float32Array(S * S);

  for (let y = 0; y < S; y++) {
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const idx = (y * S + x) * 4;
      const grain = (hash(x, y) - 0.5) * 0.14;
      const blotch = (hash(Math.floor(x / 6), Math.floor(y / 6)) - 0.5) * 0.08;

      let base = 176 + grain * 42 + blotch * 28;
      let h = 0.58 + grain * 0.35 + blotch * 0.25;
      let rough = 0.86;

      if (v < 0.14) {
        base = 194 + grain * 34;
        rough = 0.78;
        if (Math.abs((u * 2) % 1 - 0.5) > 0.48) {
          h -= 0.22;
          base *= 0.85;
        }
      } else {
        const rows = 4;
        const vy = ((v - 0.14) / 0.86) * rows;
        const rowIdx = Math.floor(vy);
        const rowFrac = vy - rowIdx;
        const ux = (u * 2 + (rowIdx % 2) * 0.5) % 1;
        const mortar = rowFrac < 0.055 || ux < 0.032;
        const baseDirt = Math.max(0, (v - 0.78) / 0.22);
        base -= baseDirt * 32;
        if (mortar) {
          h -= 0.32;
          base *= 0.76;
          rough = 0.94;
        }
      }

      hMap[y * S + x] = h;
      const val = Math.max(0, Math.min(255, Math.round(base)));
      cImg.data[idx] = val;
      cImg.data[idx + 1] = Math.round(val * 0.97);
      cImg.data[idx + 2] = Math.round(val * 0.92);
      cImg.data[idx + 3] = 255;

      const rv = Math.max(0, Math.min(255, Math.round(rough * 255)));
      rImg.data[idx] = rv; rImg.data[idx + 1] = rv; rImg.data[idx + 2] = rv; rImg.data[idx + 3] = 255;
    }
  }

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = (y * S + x) * 4;
      const xl = hMap[y * S + ((x - 1 + S) % S)];
      const xr = hMap[y * S + ((x + 1) % S)];
      const yt = hMap[((y - 1 + S) % S) * S + x];
      const yb = hMap[((y + 1) % S) * S + x];
      const dx = (xr - xl) * 2.6;
      const dy = (yb - yt) * 2.6;
      const inv = 1 / Math.hypot(dx, dy, 1);
      nImg.data[idx] = Math.round(((-dx * inv) * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round(((-dy * inv) * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);

  return {
    map: makeTex(col, true),
    normalMap: makeTex(nrm, false),
    roughnessMap: makeTex(rgh, false),
  };
}
