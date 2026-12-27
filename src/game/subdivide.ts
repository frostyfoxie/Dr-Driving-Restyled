import * as THREE from 'three';

export interface SubdivideOptions {
  /** Number of 1->4 Loop subdivision passes (1 = 4x tris, 2 = 16x tris). */
  iterations: number;
  /** Dihedral angle in degrees above which an edge stays crisp instead of rounding. */
  creaseDeg: number;
  /** Blend between flat midpoint (0) and full Loop rounding (1) to prevent excess shrinkage. */
  smoothness: number;
  /** Prevent rounded vertices from sinking below the original minimum Y. */
  clampMinY?: boolean;
}

export interface PnSubdivideOptions {
  /** Edge divisions N per triangle (N=4 produces N*N = 16 sub-triangles per face). */
  divisions: number;
  /** Curvature strength (0 = flat triangles, 0.7..1.0 = full curved PN silhouette). */
  strength: number;
  /** Prevent curved faces from dipping below the original minimum Y. */
  clampMinY?: boolean;
}

/**
 * Seam-safe Curved PN-Triangles tessellation (Vlachos 2001).
 * Original vertices stay at their exact 3D positions so thin limbs, waists, and faces
 * never flatten or collapse, while every face curves smoothly along welded vertex normals.
 */
export function subdividePnTriangles(
  source: THREE.BufferGeometry,
  opts: PnSubdivideOptions
): THREE.BufferGeometry {
  const N = Math.max(1, Math.min(6, Math.round(opts.divisions)));
  if (N <= 1) return source;
  const posAttr = source.getAttribute('position');
  const uvAttr = source.getAttribute('uv');
  if (!posAttr || !uvAttr) return source;

  const inPos = posAttr.array as ArrayLike<number>;
  const inUv = uvAttr.array as ArrayLike<number>;
  const vertCount = posAttr.count;
  const triCount = Math.floor(vertCount / 3);
  if (triCount === 0) return source;

  let origMinY = Infinity;
  for (let i = 1; i < vertCount * 3; i += 3) {
    if (inPos[i] < origMinY) origMinY = inPos[i];
  }

  const quant = 10000;
  const posMap = new Map<string, number>();
  const uniqPos: number[] = [];
  const cornerPid = new Int32Array(vertCount);

  for (let i = 0; i < vertCount; i++) {
    const x = inPos[i * 3];
    const y = inPos[i * 3 + 1];
    const z = inPos[i * 3 + 2];
    const key = `${Math.round(x * quant)},${Math.round(y * quant)},${Math.round(z * quant)}`;
    let pid = posMap.get(key);
    if (pid === undefined) {
      pid = uniqPos.length / 3;
      posMap.set(key, pid);
      uniqPos.push(x, y, z);
    }
    cornerPid[i] = pid;
  }

  const uniqCount = uniqPos.length / 3;
  const smoothN = new Float32Array(uniqCount * 3);
  for (let t = 0; t < triCount; t++) {
    const p0 = cornerPid[t * 3] * 3;
    const p1 = cornerPid[t * 3 + 1] * 3;
    const p2 = cornerPid[t * 3 + 2] * 3;
    const e1x = uniqPos[p1] - uniqPos[p0];
    const e1y = uniqPos[p1 + 1] - uniqPos[p0 + 1];
    const e1z = uniqPos[p1 + 2] - uniqPos[p0 + 2];
    const e2x = uniqPos[p2] - uniqPos[p0];
    const e2y = uniqPos[p2 + 1] - uniqPos[p0 + 1];
    const e2z = uniqPos[p2 + 2] - uniqPos[p0 + 2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    for (const pidIdx of [p0, p1, p2]) {
      smoothN[pidIdx] += nx;
      smoothN[pidIdx + 1] += ny;
      smoothN[pidIdx + 2] += nz;
    }
  }
  for (let v = 0; v < uniqCount; v++) {
    const b = v * 3;
    const len = Math.hypot(smoothN[b], smoothN[b + 1], smoothN[b + 2]);
    if (len > 1e-8) {
      smoothN[b] /= len;
      smoothN[b + 1] /= len;
      smoothN[b + 2] /= len;
    } else {
      smoothN[b + 1] = 1;
    }
  }

  const outTriCount = triCount * N * N;
  const outPos = new Float32Array(outTriCount * 9);
  const outUv = new Float32Array(outTriCount * 6);
  let wp = 0;
  let wu = 0;

  const strength = opts.strength;
  const gridSize = ((N + 1) * (N + 2)) / 2;
  const gx = new Float32Array(gridSize);
  const gy = new Float32Array(gridSize);
  const gz = new Float32Array(gridSize);
  const gu = new Float32Array(gridSize);
  const gv = new Float32Array(gridSize);
  const rowStart = (i: number) => (i * (2 * (N + 1) - i + 1)) / 2;

  const emit = (idx: number) => {
    outPos[wp++] = gx[idx];
    outPos[wp++] = opts.clampMinY && gy[idx] < origMinY ? origMinY : gy[idx];
    outPos[wp++] = gz[idx];
    outUv[wu++] = gu[idx];
    outUv[wu++] = gv[idx];
  };

  for (let t = 0; t < triCount; t++) {
    const c0 = t * 3;
    const c1 = c0 + 1;
    const c2 = c0 + 2;
    const p0 = cornerPid[c0] * 3;
    const p1 = cornerPid[c1] * 3;
    const p2 = cornerPid[c2] * 3;

    const p0x = uniqPos[p0], p0y = uniqPos[p0 + 1], p0z = uniqPos[p0 + 2];
    const p1x = uniqPos[p1], p1y = uniqPos[p1 + 1], p1z = uniqPos[p1 + 2];
    const p2x = uniqPos[p2], p2y = uniqPos[p2 + 1], p2z = uniqPos[p2 + 2];

    const n0x = smoothN[p0], n0y = smoothN[p0 + 1], n0z = smoothN[p0 + 2];
    const n1x = smoothN[p1], n1y = smoothN[p1 + 1], n1z = smoothN[p1 + 2];
    const n2x = smoothN[p2], n2y = smoothN[p2 + 1], n2z = smoothN[p2 + 2];

    const w01 = ((p1x - p0x) * n0x + (p1y - p0y) * n0y + (p1z - p0z) * n0z) * strength;
    const w10 = ((p0x - p1x) * n1x + (p0y - p1y) * n1y + (p0z - p1z) * n1z) * strength;
    const w12 = ((p2x - p1x) * n1x + (p2y - p1y) * n1y + (p2z - p1z) * n1z) * strength;
    const w21 = ((p1x - p2x) * n2x + (p1y - p2y) * n2y + (p1z - p2z) * n2z) * strength;
    const w20 = ((p0x - p2x) * n2x + (p0y - p2y) * n2y + (p0z - p2z) * n2z) * strength;
    const w02 = ((p2x - p0x) * n0x + (p2y - p0y) * n0y + (p2z - p0z) * n0z) * strength;

    const b210x = (2 * p0x + p1x - w01 * n0x) / 3;
    const b210y = (2 * p0y + p1y - w01 * n0y) / 3;
    const b210z = (2 * p0z + p1z - w01 * n0z) / 3;
    const b120x = (2 * p1x + p0x - w10 * n1x) / 3;
    const b120y = (2 * p1y + p0y - w10 * n1y) / 3;
    const b120z = (2 * p1z + p0z - w10 * n1z) / 3;
    const b021x = (2 * p1x + p2x - w12 * n1x) / 3;
    const b021y = (2 * p1y + p2y - w12 * n1y) / 3;
    const b021z = (2 * p1z + p2z - w12 * n1z) / 3;
    const b012x = (2 * p2x + p1x - w21 * n2x) / 3;
    const b012y = (2 * p2y + p1y - w21 * n2y) / 3;
    const b012z = (2 * p2z + p1z - w21 * n2z) / 3;
    const b102x = (2 * p2x + p0x - w20 * n2x) / 3;
    const b102y = (2 * p2y + p0y - w20 * n2y) / 3;
    const b102z = (2 * p2z + p0z - w20 * n2z) / 3;
    const b201x = (2 * p0x + p2x - w02 * n0x) / 3;
    const b201y = (2 * p0y + p2y - w02 * n0y) / 3;
    const b201z = (2 * p0z + p2z - w02 * n0z) / 3;

    const ex = (b210x + b120x + b021x + b012x + b102x + b201x) / 6;
    const ey = (b210y + b120y + b021y + b012y + b102y + b201y) / 6;
    const ez = (b210z + b120z + b021z + b012z + b102z + b201z) / 6;
    const vx = (p0x + p1x + p2x) / 3;
    const vy = (p0y + p1y + p2y) / 3;
    const vz = (p0z + p1z + p2z) / 3;
    const b111x = ex + (ex - vx) * 0.5;
    const b111y = ey + (ey - vy) * 0.5;
    const b111z = ez + (ez - vz) * 0.5;

    const u0 = inUv[c0 * 2], v0 = inUv[c0 * 2 + 1];
    const u1 = inUv[c1 * 2], v1 = inUv[c1 * 2 + 1];
    const u2 = inUv[c2 * 2], v2 = inUv[c2 * 2 + 1];

    let k = 0;
    for (let i = 0; i <= N; i++) {
      const a = i / N;
      for (let j = 0; j <= N - i; j++) {
        const b = j / N;
        const w = 1 - a - b;
        const w2 = w * w, a2 = a * a, b2 = b * b;
        const w3 = w2 * w, a3 = a2 * a, b3 = b2 * b;
        const c210 = 3 * w2 * a;
        const c120 = 3 * w * a2;
        const c201 = 3 * w2 * b;
        const c021 = 3 * a2 * b;
        const c102 = 3 * w * b2;
        const c012 = 3 * a * b2;
        const c111 = 6 * w * a * b;

        gx[k] = p0x * w3 + p1x * a3 + p2x * b3 + b210x * c210 + b120x * c120 + b201x * c201 + b021x * c021 + b102x * c102 + b012x * c012 + b111x * c111;
        gy[k] = p0y * w3 + p1y * a3 + p2y * b3 + b210y * c210 + b120y * c120 + b201y * c201 + b021y * c021 + b102y * c102 + b012y * c012 + b111y * c111;
        gz[k] = p0z * w3 + p1z * a3 + p2z * b3 + b210z * c210 + b120z * c120 + b201z * c201 + b021z * c021 + b102z * c102 + b012z * c012 + b111z * c111;
        gu[k] = w * u0 + a * u1 + b * u2;
        gv[k] = w * v0 + a * v1 + b * v2;
        k++;
      }
    }

    for (let i = 0; i < N; i++) {
      const r0 = rowStart(i);
      const r1 = rowStart(i + 1);
      const len0 = N - i;
      for (let j = 0; j < len0; j++) {
        emit(r0 + j);
        emit(r1 + j);
        emit(r0 + j + 1);
        if (j + 1 < len0) {
          emit(r0 + j + 1);
          emit(r1 + j);
          emit(r1 + j + 1);
        }
      }
    }
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(outUv, 2));
  return out;
}

/**
 * Seam-safe, position-welded Loop subdivision for non-indexed triangle BufferGeometries.
 *
 * - Welds coincident 3D positions into shared topology IDs so UV seams NEVER crack or tear.
 * - Preserves per-corner (u, v) texture coordinates by linear interpolation inside each triangle.
 * - Keeps boundary edges and sharp creases (above `creaseDeg`) crisp while smoothly rounding
 *   curved silhouettes (characters, car bodies, tires, rounded props).
 * - Disposes and replaces nothing on the caller's behalf — returns a new BufferGeometry.
 */
export function subdivideLoop(
  source: THREE.BufferGeometry,
  opts: SubdivideOptions
): THREE.BufferGeometry {
  if (opts.iterations <= 0) return source;
  const posAttr = source.getAttribute('position');
  const uvAttr = source.getAttribute('uv');
  if (!posAttr || !uvAttr) return source;

  let curPos: Float32Array = new Float32Array(posAttr.array as ArrayLike<number>);
  let curUv: Float32Array = new Float32Array(uvAttr.array as ArrayLike<number>);

  let origMinY = Infinity;
  for (let i = 1; i < curPos.length; i += 3) {
    if (curPos[i] < origMinY) origMinY = curPos[i];
  }

  for (let iter = 0; iter < opts.iterations; iter++) {
    const next = loopPass(curPos, curUv, opts.creaseDeg, opts.smoothness);
    curPos = next.pos;
    curUv = next.uv;
    if (opts.clampMinY) {
      for (let i = 1; i < curPos.length; i += 3) {
        if (curPos[i] < origMinY) curPos[i] = origMinY;
      }
    }
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(curPos, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(curUv, 2));
  return out;
}

interface EdgeInfo {
  a: number;
  b: number;
  tris: number[];
  opposites: number[];
  isBoundary: boolean;
  isCrease: boolean;
  midpoint: [number, number, number];
}

function loopPass(
  inPos: Float32Array,
  inUv: Float32Array,
  creaseDeg: number,
  smoothness: number
): { pos: Float32Array; uv: Float32Array } {
  const vertCount = Math.floor(inPos.length / 3);
  const triCount = Math.floor(vertCount / 3);

  // 1. Weld coincident 3D positions strictly spatially
  const quant = 10000;
  const posMap = new Map<string, number>();
  const uniqPos: number[] = [];
  const cornerPid = new Int32Array(vertCount);

  for (let i = 0; i < vertCount; i++) {
    const x = inPos[i * 3];
    const y = inPos[i * 3 + 1];
    const z = inPos[i * 3 + 2];
    const key = `${Math.round(x * quant)},${Math.round(y * quant)},${Math.round(z * quant)}`;
    let pid = posMap.get(key);
    if (pid === undefined) {
      pid = uniqPos.length / 3;
      posMap.set(key, pid);
      uniqPos.push(x, y, z);
    }
    cornerPid[i] = pid;
  }

  const uniqCount = uniqPos.length / 3;

  // 2. Compute per-triangle unit face normals for dihedral crease detection
  const faceN = new Float32Array(triCount * 3);
  for (let t = 0; t < triCount; t++) {
    const p0 = cornerPid[t * 3] * 3;
    const p1 = cornerPid[t * 3 + 1] * 3;
    const p2 = cornerPid[t * 3 + 2] * 3;
    const e1x = uniqPos[p1] - uniqPos[p0];
    const e1y = uniqPos[p1 + 1] - uniqPos[p0 + 1];
    const e1z = uniqPos[p1 + 2] - uniqPos[p0 + 2];
    const e2x = uniqPos[p2] - uniqPos[p0];
    const e2y = uniqPos[p2 + 1] - uniqPos[p0 + 1];
    const e2z = uniqPos[p2 + 2] - uniqPos[p0 + 2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-9) {
      faceN[t * 3] = nx / len;
      faceN[t * 3 + 1] = ny / len;
      faceN[t * 3 + 2] = nz / len;
    } else {
      faceN[t * 3 + 1] = 1;
    }
  }

  // 3. Build undirected edge adjacency using unique position IDs
  const edges = new Map<number, EdgeInfo>();
  const neighbors: Set<number>[] = Array.from({ length: uniqCount }, () => new Set<number>());
  const sharpNeighbors: Set<number>[] = Array.from({ length: uniqCount }, () => new Set<number>());
  const boundaryVert = new Uint8Array(uniqCount);

  const edgeKey = (a: number, b: number) => (a < b ? a * 1048576 + b : b * 1048576 + a);

  const addEdge = (a: number, b: number, opp: number, triIdx: number) => {
    if (a === b) return;
    neighbors[a].add(b);
    neighbors[b].add(a);
    const k = edgeKey(a, b);
    let e = edges.get(k);
    if (!e) {
      e = {
        a: a < b ? a : b,
        b: a < b ? b : a,
        tris: [triIdx],
        opposites: [opp],
        isBoundary: false,
        isCrease: false,
        midpoint: [0, 0, 0],
      };
      edges.set(k, e);
    } else {
      e.tris.push(triIdx);
      e.opposites.push(opp);
    }
  };

  for (let t = 0; t < triCount; t++) {
    const a = cornerPid[t * 3];
    const b = cornerPid[t * 3 + 1];
    const c = cornerPid[t * 3 + 2];
    addEdge(a, b, c, t);
    addEdge(b, c, a, t);
    addEdge(c, a, b, t);
  }

  // 4. Classify edges (boundary / crease / smooth) & compute Loop edge midpoints
  const cosCrease = Math.cos((creaseDeg * Math.PI) / 180);
  const lerpBlend = (plain: number, rounded: number) => plain + (rounded - plain) * smoothness;

  for (const e of edges.values()) {
    const ax = uniqPos[e.a * 3], ay = uniqPos[e.a * 3 + 1], az = uniqPos[e.a * 3 + 2];
    const bx = uniqPos[e.b * 3], by = uniqPos[e.b * 3 + 1], bz = uniqPos[e.b * 3 + 2];
    const mx = 0.5 * (ax + bx);
    const my = 0.5 * (ay + by);
    const mz = 0.5 * (az + bz);

    if (e.tris.length === 1) {
      e.isBoundary = true;
      boundaryVert[e.a] = 1;
      boundaryVert[e.b] = 1;
      sharpNeighbors[e.a].add(e.b);
      sharpNeighbors[e.b].add(e.a);
      e.midpoint = [mx, my, mz];
    } else if (e.tris.length === 2) {
      const t0 = e.tris[0] * 3;
      const t1 = e.tris[1] * 3;
      const dot =
        faceN[t0] * faceN[t1] +
        faceN[t0 + 1] * faceN[t1 + 1] +
        faceN[t0 + 2] * faceN[t1 + 2];
      if (dot < cosCrease) {
        e.isCrease = true;
        sharpNeighbors[e.a].add(e.b);
        sharpNeighbors[e.b].add(e.a);
        e.midpoint = [mx, my, mz];
      } else {
        const c = e.opposites[0] * 3;
        const d = e.opposites[1] * 3;
        const rx = 0.375 * (ax + bx) + 0.125 * (uniqPos[c] + uniqPos[d]);
        const ry = 0.375 * (ay + by) + 0.125 * (uniqPos[c + 1] + uniqPos[d + 1]);
        const rz = 0.375 * (az + bz) + 0.125 * (uniqPos[c + 2] + uniqPos[d + 2]);
        e.midpoint = [lerpBlend(mx, rx), lerpBlend(my, ry), lerpBlend(mz, rz)];
      }
    } else {
      // Non-manifold edge: keep anchored on crease
      e.isCrease = true;
      sharpNeighbors[e.a].add(e.b);
      sharpNeighbors[e.b].add(e.a);
      e.midpoint = [mx, my, mz];
    }
  }

  // 5. Compute updated smoothed positions for original unique vertices
  const newPos = new Float32Array(uniqCount * 3);
  for (let v = 0; v < uniqCount; v++) {
    const vx = uniqPos[v * 3];
    const vy = uniqPos[v * 3 + 1];
    const vz = uniqPos[v * 3 + 2];
    const sharp = sharpNeighbors[v];

    if (sharp.size === 0) {
      // Smooth interior vertex (exact Loop weight beta)
      const nbrs = neighbors[v];
      const n = nbrs.size;
      if (n < 3) {
        newPos[v * 3] = vx;
        newPos[v * 3 + 1] = vy;
        newPos[v * 3 + 2] = vz;
        continue;
      }
      const cVal = 0.375 + 0.25 * Math.cos((2 * Math.PI) / n);
      const beta = (0.625 - cVal * cVal) / n;
      const selfW = 1 - n * beta;
      let sx = vx * selfW;
      let sy = vy * selfW;
      let sz = vz * selfW;
      for (const nb of nbrs) {
        sx += uniqPos[nb * 3] * beta;
        sy += uniqPos[nb * 3 + 1] * beta;
        sz += uniqPos[nb * 3 + 2] * beta;
      }
      newPos[v * 3] = lerpBlend(vx, sx);
      newPos[v * 3 + 1] = lerpBlend(vy, sy);
      newPos[v * 3 + 2] = lerpBlend(vz, sz);
    } else if (sharp.size === 2 && !boundaryVert[v]) {
      // Smooth crease curve (1/8, 6/8, 1/8)
      const arr = Array.from(sharp);
      const n1 = arr[0] * 3;
      const n2 = arr[1] * 3;
      const rx = 0.75 * vx + 0.125 * (uniqPos[n1] + uniqPos[n2]);
      const ry = 0.75 * vy + 0.125 * (uniqPos[n1 + 1] + uniqPos[n2 + 1]);
      const rz = 0.75 * vz + 0.125 * (uniqPos[n1 + 2] + uniqPos[n2 + 2]);
      newPos[v * 3] = lerpBlend(vx, rx);
      newPos[v * 3 + 1] = lerpBlend(vy, ry);
      newPos[v * 3 + 2] = lerpBlend(vz, rz);
    } else {
      // Locked corner or boundary vertex (keeps seams, hems, ground contact crisp!)
      newPos[v * 3] = vx;
      newPos[v * 3 + 1] = vy;
      newPos[v * 3 + 2] = vz;
    }
  }

  // 6. Emit 4 sub-triangles per input triangle with seam-safe interpolated UVs
  const outPos = new Float32Array(triCount * 4 * 9);
  const outUv = new Float32Array(triCount * 4 * 6);
  let wp = 0;
  let wu = 0;

  const pushVert = (px: number, py: number, pz: number, u: number, vv: number) => {
    outPos[wp++] = px;
    outPos[wp++] = py;
    outPos[wp++] = pz;
    outUv[wu++] = u;
    outUv[wu++] = vv;
  };

  for (let t = 0; t < triCount; t++) {
    const c0 = t * 3;
    const c1 = c0 + 1;
    const c2 = c0 + 2;
    const p0 = cornerPid[c0];
    const p1 = cornerPid[c1];
    const p2 = cornerPid[c2];

    const v0x = newPos[p0 * 3], v0y = newPos[p0 * 3 + 1], v0z = newPos[p0 * 3 + 2];
    const v1x = newPos[p1 * 3], v1y = newPos[p1 * 3 + 1], v1z = newPos[p1 * 3 + 2];
    const v2x = newPos[p2 * 3], v2y = newPos[p2 * 3 + 1], v2z = newPos[p2 * 3 + 2];

    const u0 = inUv[c0 * 2], uv0 = inUv[c0 * 2 + 1];
    const u1 = inUv[c1 * 2], uv1 = inUv[c1 * 2 + 1];
    const u2 = inUv[c2 * 2], uv2 = inUv[c2 * 2 + 1];

    const e01 = edges.get(edgeKey(p0, p1));
    const e12 = edges.get(edgeKey(p1, p2));
    const e20 = edges.get(edgeKey(p2, p0));

    const m01 = e01 ? e01.midpoint : [(v0x + v1x) * 0.5, (v0y + v1y) * 0.5, (v0z + v1z) * 0.5];
    const m12 = e12 ? e12.midpoint : [(v1x + v2x) * 0.5, (v1y + v2y) * 0.5, (v1z + v2z) * 0.5];
    const m20 = e20 ? e20.midpoint : [(v2x + v0x) * 0.5, (v2y + v0y) * 0.5, (v2z + v0z) * 0.5];

    const u01 = (u0 + u1) * 0.5, v01 = (uv0 + uv1) * 0.5;
    const u12 = (u1 + u2) * 0.5, v12 = (uv1 + uv2) * 0.5;
    const u20 = (u2 + u0) * 0.5, v20 = (uv2 + uv0) * 0.5;

    // Preserve exact winding order of original triangle
    pushVert(v0x, v0y, v0z, u0, uv0);
    pushVert(m01[0], m01[1], m01[2], u01, v01);
    pushVert(m20[0], m20[1], m20[2], u20, v20);

    pushVert(m01[0], m01[1], m01[2], u01, v01);
    pushVert(v1x, v1y, v1z, u1, uv1);
    pushVert(m12[0], m12[1], m12[2], u12, v12);

    pushVert(m20[0], m20[1], m20[2], u20, v20);
    pushVert(m12[0], m12[1], m12[2], u12, v12);
    pushVert(v2x, v2y, v2z, u2, uv2);

    pushVert(m01[0], m01[1], m01[2], u01, v01);
    pushVert(m12[0], m12[1], m12[2], u12, v12);
    pushVert(m20[0], m20[1], m20[2], u20, v20);
  }

  return { pos: outPos, uv: outUv };
}
