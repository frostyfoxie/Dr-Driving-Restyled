import * as THREE from 'three';

export interface ProceduralWheelBuckets {
  tire: THREE.BufferGeometry;
  rim: THREE.BufferGeometry;
  wheelChrome: THREE.BufferGeometry;
  wheelBrake: THREE.BufferGeometry;
  caliper: THREE.BufferGeometry;
}

export interface ProceduralWheelSpec {
  name: string;
  pivot: [number, number, number];
  sideSign: 1 | -1; // +1 = Left (+X), -1 = Right (-X)
  steerable: boolean;
  outerRadius: number;
  width: number;
  rimRadius: number;
  caliperAngleRad?: number;
}

interface RawBuffers {
  pos: number[];
  norm: number[];
  uv: number[];
}

function makeRaw(): RawBuffers {
  return { pos: [], norm: [], uv: [] };
}

function toBufferGeo(raw: RawBuffers): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(raw.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(raw.norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(raw.uv, 2));
  geo.computeBoundingSphere();
  return geo;
}

function appendGeometry(
  dst: RawBuffers,
  geo: THREE.BufferGeometry,
  uvMode: 'tire' | 'planar' = 'planar',
  outerR = 0.46
): void {
  const nonIndexed = geo.index ? geo.toNonIndexed() : geo;
  const pos = nonIndexed.getAttribute('position');
  if (!pos) return;
  let norm = nonIndexed.getAttribute('normal');
  if (!norm) {
    nonIndexed.computeVertexNormals();
    norm = nonIndexed.getAttribute('normal');
  }

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    dst.pos.push(x, y, z);
    if (norm) {
      dst.norm.push(norm.getX(i), norm.getY(i), norm.getZ(i));
    } else {
      dst.norm.push(0, 1, 0);
    }
    if (uvMode === 'tire') {
      const theta = Math.atan2(z, y);
      const u = theta / (Math.PI * 2) + 0.5;
      const rFrac = Math.min(1, Math.hypot(y, z) / outerR);
      dst.uv.push(u, rFrac);
    } else {
      dst.uv.push(y * 1.8 + 0.5, z * 1.8 + 0.5);
    }
  }
  if (nonIndexed !== geo) nonIndexed.dispose();
}

function pushTransformed(
  dst: RawBuffers,
  geo: THREE.BufferGeometry,
  matrix: THREE.Matrix4,
  uvMode: 'tire' | 'planar' = 'planar',
  outerR = 0.46
): void {
  const g = geo.clone();
  g.applyMatrix4(matrix);
  g.computeVertexNormals();
  appendGeometry(dst, g, uvMode, outerR);
  g.dispose();
}

/**
 * Generates high-detail 3D off-road wheel assemblies for the Brabus G63 6x6:
 * - Sculpted 37" mud-terrain tire carcass + 32 alternating shoulder lugs
 * - Brabus Monoblock-Y 6-twin-spoke forged alloy barrel & deep center hub
 * - Machined beadlock ring with 18 hex bolts, 6 lug nuts & center cap
 * - Ventilated slotted steel brake rotor (spinning)
 * - Stationary 6-piston Brabus red brake caliper (mounted non-spinning)
 */
export function buildBrabus6x6WheelSet(specs: readonly ProceduralWheelSpec[]): {
  wheels: { pivot: [number, number, number]; steerable: boolean; buckets: ProceduralWheelBuckets }[];
} {
  // Reusable primitive sub-geometries (disposed cleanly at end of build)
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const boltCyl = new THREE.CylinderGeometry(1, 1, 1, 6);
  const lugCyl = new THREE.CylinderGeometry(1, 1, 1, 6);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const posV = new THREE.Vector3();
  const sclV = new THREE.Vector3();

  const compose = (
    px: number,
    py: number,
    pz: number,
    rx: number,
    ry: number,
    rz: number,
    sx: number,
    sy: number,
    sz: number
  ): THREE.Matrix4 => {
    posV.set(px, py, pz);
    euler.set(rx, ry, rz);
    q.setFromEuler(euler);
    sclV.set(sx, sy, sz);
    return m.compose(posV, q, sclV);
  };

  const wheels = specs.map((spec) => {
    const tireBuf = makeRaw();
    const rimBuf = makeRaw();
    const chromeBuf = makeRaw();
    const brakeBuf = makeRaw();
    const caliperBuf = makeRaw();

    const s = spec.sideSign; // +1 = left (+X outer face), -1 = right (-X outer face)
    const R = spec.outerRadius;
    const hw = spec.width * 0.5;
    const rimR = spec.rimRadius;

    // 1. Sculpted Off-Road Tire Carcass (Lathe rotated around X axle)
    // LatheGeometry revolves in XY around +Y axis, then rotated around Z by -PI/2 maps Y -> X.
    // Specifically: x_lathe -> r, y_lathe -> axle_x (we rotate Z by -PI/2 so +Y_lathe -> +X_world).
    const treadShoulderR = R * 0.968;
    const midWallR = rimR + (R - rimR) * 0.52;
    const tireProfile: THREE.Vector2[] = [
      new THREE.Vector2(rimR * 0.94, -hw * 0.80),
      new THREE.Vector2(rimR * 0.98, -hw * 0.88),
      new THREE.Vector2(midWallR, -hw * 1.00),
      new THREE.Vector2(treadShoulderR, -hw * 0.94),
      new THREE.Vector2(R * 0.988, -hw * 0.78),
      new THREE.Vector2(R * 0.992, 0),
      new THREE.Vector2(R * 0.988, hw * 0.78),
      new THREE.Vector2(treadShoulderR, hw * 0.94),
      new THREE.Vector2(midWallR, hw * 1.00),
      new THREE.Vector2(rimR * 0.98, hw * 0.88),
      new THREE.Vector2(rimR * 0.94, hw * 0.80),
    ];
    const tireLathe = new THREE.LatheGeometry(tireProfile, 44);
    pushTransformed(tireBuf, tireLathe, compose(0, 0, 0, 0, 0, -Math.PI / 2, 1, 1, 1), 'tire', R);
    tireLathe.dispose();

    // 32 Alternating Aggressive Mud-Terrain Tread Shoulder Blocks around circumference
    const lugCount = 32;
    for (let i = 0; i < lugCount; i++) {
      const a = (i / lugCount) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const alt = i % 2 === 0 ? 1 : -1;
      const rBlock = R * 0.99;
      const bx = alt * hw * 0.54;
      pushTransformed(
        tireBuf,
        unitBox,
        compose(bx, ca * rBlock, sa * rBlock, a, 0, 0, hw * 0.68, 0.022, 0.044),
        'tire',
        R
      );
      // Sidewall traction biters
      const bSideX = s * hw * 0.96;
      const rSide = R * 0.89;
      pushTransformed(
        tireBuf,
        unitBox,
        compose(bSideX, ca * rSide, sa * rSide, a, 0, 0, 0.018, 0.040, 0.030),
        'tire',
        R
      );
    }

    // 2. Brabus Forged Rim Barrel & Inner Dish
    const barrelOuter = hw * 0.86;
    const barrelInner = -hw * 0.82;
    const barrelProfile: THREE.Vector2[] = [
      new THREE.Vector2(rimR * 0.96, barrelInner * s),
      new THREE.Vector2(rimR * 0.96, barrelOuter * s),
      new THREE.Vector2(rimR * 0.86, barrelOuter * s),
      new THREE.Vector2(rimR * 0.83, barrelOuter * 0.45 * s),
      new THREE.Vector2(rimR * 0.84, barrelInner * 0.82 * s),
      new THREE.Vector2(rimR * 0.90, barrelInner * s),
      new THREE.Vector2(rimR * 0.96, barrelInner * s),
    ];
    // Reverse profile order when mirrored on right side (-1) to preserve outward winding
    const barrelPts = s > 0 ? barrelProfile : [...barrelProfile].reverse();
    const barrelLathe = new THREE.LatheGeometry(barrelPts, 36);
    pushTransformed(rimBuf, barrelLathe, compose(0, 0, 0, 0, 0, -Math.PI / 2, 1, 1, 1));
    barrelLathe.dispose();

    // Central Hub Cone
    const hubDisk = new THREE.CylinderGeometry(rimR * 0.34, rimR * 0.39, 0.07, 24);
    pushTransformed(
      rimBuf,
      hubDisk,
      compose(s * hw * 0.48, 0, 0, 0, 0, -Math.PI / 2, 1, 1, 1)
    );
    hubDisk.dispose();

    // 6 Twin Y-Spokes (12 crisp tapered forged spokes from hub to outer lip)
    const spokePairCount = 6;
    const spokeBaseX = s * hw * 0.56;
    const spokeTipX = s * hw * 0.72;
    const tiltAngle = s * -Math.atan2(spokeTipX - spokeBaseX, rimR * 0.62);
    for (let i = 0; i < spokePairCount; i++) {
      const baseA = (i / spokePairCount) * Math.PI * 2;
      for (const branch of [-1, 1]) {
        const aMid = baseA + branch * 0.14;
        const rInner = rimR * 0.30;
        const rOuter = rimR * 0.87;
        const rMid = (rInner + rOuter) * 0.5;
        const spLen = rOuter - rInner;
        const py = Math.cos(aMid) * rMid;
        const pz = Math.sin(aMid) * rMid;
        const sxMid = (spokeBaseX + spokeTipX) * 0.5;
        pushTransformed(
          rimBuf,
          unitBox,
          compose(sxMid, py, pz, aMid - branch * 0.11, 0, tiltAngle, 0.028, spLen, 0.026)
        );
      }
    }

    // 3. Machined Chrome Beadlock Ring, 18 Beadlock Bolts, 6 Lug Nuts & Center Cap
    const ringGeo = new THREE.TorusGeometry(rimR * 0.92, 0.015, 10, 36);
    pushTransformed(
      chromeBuf,
      ringGeo,
      compose(s * hw * 0.84, 0, 0, 0, Math.PI / 2, 0, 1, 1, 0.65)
    );
    ringGeo.dispose();

    const beadBolts = 18;
    for (let i = 0; i < beadBolts; i++) {
      const a = (i / beadBolts) * Math.PI * 2;
      const rB = rimR * 0.92;
      pushTransformed(
        chromeBuf,
        boltCyl,
        compose(s * hw * 0.865, Math.cos(a) * rB, Math.sin(a) * rB, 0, 0, -Math.PI / 2, 0.0085, 0.016, 0.0085)
      );
    }

    // 6 Hub Lug Bolts
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.25;
      const rL = rimR * 0.25;
      pushTransformed(
        chromeBuf,
        lugCyl,
        compose(s * hw * 0.62, Math.cos(a) * rL, Math.sin(a) * rL, 0, 0, -Math.PI / 2, 0.012, 0.024, 0.012)
      );
    }

    // Raised Machined Brabus Center Cap
    const capGeo = new THREE.CylinderGeometry(rimR * 0.16, rimR * 0.18, 0.024, 20);
    pushTransformed(
      chromeBuf,
      capGeo,
      compose(s * hw * 0.63, 0, 0, 0, 0, -Math.PI / 2, 1, 1, 1)
    );
    capGeo.dispose();

    // 4. Ventilated Slotted Brake Rotor + Hub Hat (rotates with wheel)
    const rotorR = rimR * 0.72;
    const rotorGeo = new THREE.CylinderGeometry(rotorR, rotorR, 0.024, 28);
    pushTransformed(
      brakeBuf,
      rotorGeo,
      compose(s * hw * 0.22, 0, 0, 0, 0, -Math.PI / 2, 1, 1, 1)
    );
    rotorGeo.dispose();

    const hatGeo = new THREE.CylinderGeometry(rimR * 0.36, rimR * 0.36, 0.06, 20);
    pushTransformed(
      brakeBuf,
      hatGeo,
      compose(s * hw * 0.24, 0, 0, 0, 0, -Math.PI / 2, 1, 1, 1)
    );
    hatGeo.dispose();

    // 5. Stationary 6-Piston Red Brabus Brake Caliper
    const calA = spec.caliperAngleRad ?? (spec.pivot[2] > 0 ? Math.PI * 0.82 : Math.PI * 0.18);
    const calR = rotorR * 0.88;
    pushTransformed(
      caliperBuf,
      unitBox,
      compose(s * hw * 0.22, Math.cos(calA) * calR, Math.sin(calA) * calR, calA, 0, 0, 0.078, 0.068, 0.145)
    );

    return {
      pivot: spec.pivot,
      steerable: spec.steerable,
      buckets: {
        tire: toBufferGeo(tireBuf),
        rim: toBufferGeo(rimBuf),
        wheelChrome: toBufferGeo(chromeBuf),
        wheelBrake: toBufferGeo(brakeBuf),
        caliper: toBufferGeo(caliperBuf),
      },
    };
  });

  unitBox.dispose();
  boltCyl.dispose();
  lugCyl.dispose();

  return { wheels };
}
