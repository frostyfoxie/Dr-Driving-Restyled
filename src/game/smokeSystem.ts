import * as THREE from 'three';
import { getCar } from '../core/cars';
import { clamp, DEG2RAD } from '../core/math';
import { Mission } from '../core/mission';
import { PlayerPose } from '../core/renderPose';
import { GEAR_D, GEAR_R, World } from '../core/world';
import type { LightingMood } from './pbrMaps';

const MAX_PARTICLES = 900;

interface ExhaustSpec {
  pipes: readonly [number, number, number][];
  diesel?: boolean;
  sport?: boolean;
}

const EXHAUST_SPECS: readonly ExhaustSpec[] = [
  { pipes: [[-0.50, 0.27, -2.14], [0.50, 0.27, -2.14]] }, // 0 SUV 4x4
  { pipes: [[-0.54, 0.24, -2.35], [0.54, 0.24, -2.35]], sport: true }, // 1 Mulsanne
  { pipes: [[0.52, 0.24, -2.44]] }, // 2 300 SEL
  { pipes: [[0.54, 0.24, -2.45]] }, // 3 560 SEL
  { pipes: [[-0.48, 0.26, -2.32], [0.48, 0.26, -2.32]], sport: true }, // 4 Mustang / Challenger
  { pipes: [[0.50, 0.28, -2.16]] }, // 5 Compass
  { pipes: [[-0.92, 0.24, -0.35], [0.92, 0.24, -0.35]], sport: true }, // 6 Cobra side pipes
  { pipes: [[-0.68, 0.44, -3.95]], diesel: true }, // 7 Truck
];

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Generates a high-detail 512x512 (2x2 tiles of 256x256) billowing cauliflower-smoke
 * atlas with multi-octave domain-warped FBM, wispy edges, and internal volumetric lighting
 * gradients so large drift clouds look thick, fibrous, and atmospheric rather than flat blobs.
 */
function buildSmokeAtlasTexture(): THREE.Texture {
  const S = 512;
  const H = S / 2;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(S, S);
  const d = img.data;

  const grid = 24;
  const rnd = seeded(918273);
  const lut = new Float32Array(grid * grid * 4);
  for (let i = 0; i < lut.length; i++) lut[i] = rnd();

  const sampleGrid = (tile: number, u: number, v: number, freq: number): number => {
    const gx = ((u * freq) % freq + freq) % freq;
    const gy = ((v * freq) % freq + freq) % freq;
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const fx = gx - ix;
    const fy = gy - iy;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const base = tile * grid * grid;
    const x0 = ix % grid;
    const x1 = (ix + 1) % grid;
    const y0 = iy % grid;
    const y1 = (iy + 1) % grid;
    const v00 = lut[base + y0 * grid + x0];
    const v10 = lut[base + y0 * grid + x1];
    const v01 = lut[base + y1 * grid + x0];
    const v11 = lut[base + y1 * grid + x1];
    const a = v00 + (v10 - v00) * sx;
    const b = v01 + (v11 - v01) * sx;
    return a + (b - a) * sy;
  };

  for (let ty = 0; ty < 2; ty++) {
    for (let tx = 0; tx < 2; tx++) {
      const tile = ty * 2 + tx;
      // Compound 4-lobe billow offsets per variant so every puff has cauliflower structure
      const lobes: [number, number, number][] = [
        [(rnd() - 0.5) * 0.24, (rnd() - 0.5) * 0.22, 1.0],
        [(rnd() - 0.5) * 0.34, (rnd() - 0.5) * 0.32, 1.18],
        [(rnd() - 0.5) * 0.36, (rnd() - 0.5) * 0.34, 1.24],
        [(rnd() - 0.5) * 0.28, (rnd() - 0.5) * 0.28, 1.32],
      ];

      for (let py = 0; py < H; py++) {
        for (let px = 0; px < H; px++) {
          const u = (px + 0.5) / H;
          const v = (py + 0.5) / H;
          const dx = (u - 0.5) * 2;
          const dy = (v - 0.5) * 2;

          // Domain-warped 4-octave FBM noise for shredded smoke wisps
          const w1 = sampleGrid(tile, u + 0.11, v + 0.19, 3);
          const w2 = sampleGrid(tile, u + 0.63, v + 0.41, 6);
          const uu = u + (w1 - 0.5) * 0.14;
          const vv = v + (w2 - 0.5) * 0.14;

          const n1 = sampleGrid(tile, uu, vv, 4);
          const n2 = sampleGrid(tile, uu + 0.27, vv + 0.13, 8);
          const n3 = sampleGrid(tile, uu + 0.51, vv + 0.69, 15);
          const n4 = sampleGrid(tile, uu + 0.77, vv + 0.31, 24);
          const fbm = n1 * 0.46 + n2 * 0.28 + n3 * 0.16 + n4 * 0.10;

          // Inverted ridged turbulence carves airy wisps inside the cloud
          const wisp = 1.0 - Math.abs(n2 * 2 - 1) * 0.45 - Math.abs(n3 * 2 - 1) * 0.28;

          let r = 9.0;
          for (let li = 0; li < lobes.length; li++) {
            const [lx, ly, scale] = lobes[li];
            const dist = Math.hypot(
              (dx - lx + (n1 - 0.5) * 0.26) * scale,
              (dy - ly + (n2 - 0.5) * 0.26) * scale
            );
            if (dist < r) r = dist;
          }

          // Strict radial safety falloff near sprite borders so cards never show square clips
          const boxEdge = clamp(1 - Math.hypot(dx, dy) / 0.96, 0, 1);
          const lobeEdge = clamp(1 - r / 0.92, 0, 1);
          const env = boxEdge * (lobeEdge * lobeEdge * (3 - 2 * lobeEdge));
          const density = clamp(env * (0.42 + fbm * 0.58 + wisp * 0.34), 0, 1);

          // Subtle top-lit directional cloud volume + dense interior core shading
          const volShade = clamp(0.76 + (0.5 - v) * 0.24 + (fbm - 0.45) * 0.30, 0.56, 1.0);
          const col = Math.round(volShade * 255);
          const alpha = Math.round(Math.pow(density, 1.05) * 246);

          const gx = tx * H + px;
          const gy = ty * H + py;
          const idx = (gy * S + gx) * 4;
          d[idx] = col;
          d[idx + 1] = col;
          d[idx + 2] = col;
          d[idx + 3] = alpha;
        }
      }
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.Texture(canvas);
  tex.flipY = true;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

const VERTEX_SHADER = `
  attribute vec4 iPosSize;
  attribute vec4 iColorAlpha;
  attribute vec2 iRotTile;

  uniform float uFogDensity;
  uniform float uNearFadeStart;
  uniform float uNearFadeEnd;

  varying vec2 vUv;
  varying vec2 vQuadUv;
  varying vec4 vColorAlpha;
  varying float vFogFactor;

  void main() {
    float c = cos(iRotTile.x);
    float s = sin(iRotTile.x);
    vec2 local = vec2(
      position.x * c - position.y * s,
      position.x * s + position.y * c
    ) * iPosSize.w;

    vec4 mvPos = modelViewMatrix * vec4(iPosSize.xyz, 1.0);
    mvPos.xy += local;

    float tile = floor(iRotTile.y + 0.5);
    float tx = mod(tile, 2.0);
    float ty = floor(tile * 0.5);
    vUv = (uv + vec2(tx, ty)) * 0.5;
    vQuadUv = uv;

    float viewDist = max(0.0, -mvPos.z);
    float nearFade = smoothstep(uNearFadeStart, uNearFadeEnd, viewDist);
    // Soft ground fade slightly cushions intersections
    vColorAlpha = vec4(iColorAlpha.rgb, iColorAlpha.a * nearFade);

    float fogArg = uFogDensity * viewDist;
    vFogFactor = clamp(1.0 - exp(-fogArg * fogArg), 0.0, 1.0);

    gl_Position = projectionMatrix * mvPos;
  }
`;

const FRAGMENT_SHADER = `
  uniform sampler2D uMap;
  uniform vec3 uMoodTint;
  uniform vec3 uShadowTint;
  uniform vec3 uFogColor;

  varying vec2 vUv;
  varying vec2 vQuadUv;
  varying vec4 vColorAlpha;
  varying float vFogFactor;

  void main() {
    vec4 tex = texture2D(uMap, vUv);
    float a = tex.a * vColorAlpha.a;
    if (a < 0.004) discard;
    // Directional vertical cloud volume: illuminated upper crown vs cooler grounded base
    float skySlope = smoothstep(0.15, 0.88, vQuadUv.y);
    vec3 envLit = mix(uShadowTint, uMoodTint, skySlope);
    vec3 lit = tex.rgb * vColorAlpha.rgb * envLit;
    vec3 finalCol = mix(lit, uFogColor, vFogFactor);
    gl_FragColor = vec4(finalCol, a);
  }
`;

/**
 * Zero-allocation GPU-instanced volumetric physics smoke & road dust system:
 *  - Dynamic exhaust condensation, throttle-bark puffs & heavy diesel plumes from exact pipe locations
 *  - Billowing twin rear-wheel drift smoke, high-slip corner haze, brake lockup & wheelspin launch clouds
 *  - Aerodynamic slipstream wake pull, ground-cushion roll/spread, thermal rise & 3D curl turbulence
 */
export class SmokeSystem {
  enabled = false;
  activeCount = 0;

  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly geo: THREE.InstancedBufferGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private readonly tex: THREE.Texture;

  private readonly posSizeArr = new Float32Array(MAX_PARTICLES * 4);
  private readonly colAlphaArr = new Float32Array(MAX_PARTICLES * 4);
  private readonly rotTileArr = new Float32Array(MAX_PARTICLES * 2);
  private readonly posSizeAttr: THREE.InstancedBufferAttribute;
  private readonly colAlphaAttr: THREE.InstancedBufferAttribute;
  private readonly rotTileAttr: THREE.InstancedBufferAttribute;

  // Struct-of-Arrays particle pool
  private readonly px = new Float32Array(MAX_PARTICLES);
  private readonly py = new Float32Array(MAX_PARTICLES);
  private readonly pz = new Float32Array(MAX_PARTICLES);
  private readonly vx = new Float32Array(MAX_PARTICLES);
  private readonly vy = new Float32Array(MAX_PARTICLES);
  private readonly vz = new Float32Array(MAX_PARTICLES);
  private readonly size = new Float32Array(MAX_PARTICLES);
  private readonly grow = new Float32Array(MAX_PARTICLES);
  private readonly age = new Float32Array(MAX_PARTICLES);
  private readonly maxAge = new Float32Array(MAX_PARTICLES);
  private readonly spin = new Float32Array(MAX_PARTICLES);
  private readonly spinVel = new Float32Array(MAX_PARTICLES);
  private readonly drag = new Float32Array(MAX_PARTICLES);
  private readonly buoyancy = new Float32Array(MAX_PARTICLES);
  private readonly turbStrength = new Float32Array(MAX_PARTICLES);
  private readonly colR = new Float32Array(MAX_PARTICLES);
  private readonly colG = new Float32Array(MAX_PARTICLES);
  private readonly colB = new Float32Array(MAX_PARTICLES);
  private readonly baseAlpha = new Float32Array(MAX_PARTICLES);
  private readonly tileIdx = new Float32Array(MAX_PARTICLES);
  private readonly turbSeed = new Float32Array(MAX_PARTICLES);

  private exhaustAccum = 0;
  private tireAccum = 0;
  private prevSpeed = 0;
  private prevGear = 0;
  private throttlePulse = 0;
  private time = 0;
  private rngState = 133791;

  constructor() {
    this.tex = buildSmokeAtlasTexture();

    const base = new THREE.PlaneGeometry(1, 1);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = base.index;
    this.geo.attributes.position = base.attributes.position;
    this.geo.attributes.uv = base.attributes.uv;
    this.geo.instanceCount = 0;

    this.posSizeAttr = new THREE.InstancedBufferAttribute(this.posSizeArr, 4);
    this.posSizeAttr.setUsage(THREE.DynamicDrawUsage);
    this.colAlphaAttr = new THREE.InstancedBufferAttribute(this.colAlphaArr, 4);
    this.colAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    this.rotTileAttr = new THREE.InstancedBufferAttribute(this.rotTileArr, 2);
    this.rotTileAttr.setUsage(THREE.DynamicDrawUsage);

    this.geo.setAttribute('iPosSize', this.posSizeAttr);
    this.geo.setAttribute('iColorAlpha', this.colAlphaAttr);
    this.geo.setAttribute('iRotTile', this.rotTileAttr);

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: this.tex },
        uMoodTint: { value: new THREE.Color(0xf6f8fb) },
        uShadowTint: { value: new THREE.Color(0xcfd6e0) },
        uFogColor: { value: new THREE.Color(0xdbe3ee) },
        uFogDensity: { value: 0.0045 },
        uNearFadeStart: { value: 0.65 },
        uNearFadeEnd: { value: 2.3 },
      },
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
    });

    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
  }

  private rand(): number {
    this.rngState = (Math.imul(this.rngState, 1664525) + 1013904223) >>> 0;
    return this.rngState / 4294967296;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.clear();
    }
  }

  setMood(mood: LightingMood, fogColor: THREE.ColorRepresentation, fogDensity: number): void {
    const tint = this.mat.uniforms.uMoodTint.value as THREE.Color;
    const shadow = this.mat.uniforms.uShadowTint.value as THREE.Color;
    if (mood === 'sunset') {
      tint.setHex(0xffdfc2);
      shadow.setHex(0xb88b76);
    } else if (mood === 'morning') {
      tint.setHex(0xf8fafd);
      shadow.setHex(0xc4d0de);
    } else if (mood === 'noon') {
      tint.setHex(0xfffaf0);
      shadow.setHex(0xc6cfda);
    } else {
      // Warm streetlamp-lit smoke crown against dark cool ambient night underside
      tint.setHex(0xa89b8a);
      shadow.setHex(0x464e5c);
    }
    (this.mat.uniforms.uFogColor.value as THREE.Color).set(fogColor);
    this.mat.uniforms.uFogDensity.value = fogDensity;
  }

  clear(): void {
    this.activeCount = 0;
    this.exhaustAccum = 0;
    this.tireAccum = 0;
    this.prevSpeed = 0;
    this.throttlePulse = 0;
    this.geo.instanceCount = 0;
    this.mesh.visible = false;
  }

  private spawn(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    size: number,
    grow: number,
    maxAge: number,
    drag: number,
    buoyancy: number,
    turbStrength: number,
    r: number,
    g: number,
    b: number,
    alpha: number
  ): void {
    let idx = this.activeCount;
    if (idx < MAX_PARTICLES) {
      this.activeCount++;
    } else {
      let oldestIdx = 0;
      let bestNorm = -1;
      for (let i = 0; i < MAX_PARTICLES; i++) {
        const n = this.age[i] / this.maxAge[i];
        if (n > bestNorm) {
          bestNorm = n;
          oldestIdx = i;
        }
      }
      idx = oldestIdx;
    }

    this.px[idx] = x;
    this.py[idx] = y;
    this.pz[idx] = z;
    this.vx[idx] = vx;
    this.vy[idx] = vy;
    this.vz[idx] = vz;
    this.size[idx] = size;
    this.grow[idx] = grow;
    this.age[idx] = 0;
    this.maxAge[idx] = maxAge;
    this.spin[idx] = this.rand() * Math.PI * 2;
    this.spinVel[idx] = (this.rand() - 0.5) * 2.4;
    this.drag[idx] = drag;
    this.buoyancy[idx] = buoyancy;
    this.turbStrength[idx] = turbStrength;
    this.colR[idx] = r;
    this.colG[idx] = g;
    this.colB[idx] = b;
    this.baseAlpha[idx] = alpha;
    this.tileIdx[idx] = Math.floor(this.rand() * 4);
    this.turbSeed[idx] = this.rand() * 6.283;
  }

  update(w: World, rp: PlayerPose, dtRaw: number, mode: number, inCockpit: boolean): void {
    if (!this.enabled) return;
    const dt = clamp(dtRaw, 1 / 240, 0.05);
    this.time += dt;

    // Protect cockpit windshield while preserving thick mirror plumes
    this.mat.uniforms.uNearFadeStart.value = inCockpit ? 1.4 : 0.65;
    this.mat.uniforms.uNearFadeEnd.value = inCockpit ? 3.4 : 2.3;

    const p = w.player;
    const car = getCar(p.kind);
    const live = mode === 2 || mode === 3 || mode === 5;

    const yaw = rp.angle * DEG2RAD;
    const fwdX = Math.sin(yaw);
    const fwdZ = -Math.cos(yaw);
    const rightX = -fwdZ;
    const rightZ = fwdX;

    if (live) {
      const speed = w.speed;
      const accel = (speed - this.prevSpeed) / dt;
      this.prevSpeed = speed;

      // Throttle / gear shift exhaust bark detector
      if (w.gear !== this.prevGear && (w.gear === GEAR_D || w.gear === GEAR_R)) {
        this.throttlePulse = Math.max(this.throttlePulse, 0.9);
      }
      this.prevGear = w.gear;
      if (accel > 4.2 && !p.braking) {
        this.throttlePulse = clamp(this.throttlePulse + accel * dt * 0.28, 0, 1.0);
      } else {
        this.throttlePulse = Math.max(0, this.throttlePulse - dt * 1.45);
      }

      const vX = p.v.x;
      const vZ = p.v.y;
      const vLat = Math.abs(vX * rightX + vZ * rightZ);

      // 1. Expressive Exhaust Plumes & Throttle Snap Puffs
      const spec = EXHAUST_SPECS[Math.min(p.kind, EXHAUST_SPECS.length - 1)];
      const drivingGear = w.gear === GEAR_D || w.gear === GEAR_R;
      const revving = mode === 2 || (drivingGear && !p.braking && (speed > 0.4 || this.throttlePulse > 0.1));
      const load = clamp(
        (revving ? 0.52 : 0.22) + (speed / 30) * (p.braking ? 0.1 : 0.48) + this.throttlePulse * 0.55,
        0.20,
        1.25
      );
      const exhaustRate = (spec.diesel ? 38 : spec.sport ? 28 : 22) + load * (spec.diesel ? 44 : 34);
      this.exhaustAccum += exhaustRate * dt;

      const emitCount = Math.min(6, Math.floor(this.exhaustAccum));
      if (emitCount > 0) {
        this.exhaustAccum -= emitCount;
        const pipes = spec.pipes;
        const jetSpeed = 3.2 + load * 8.5 + speed * 0.15;
        const cockpitScale = inCockpit ? 0.68 : 1.0;

        for (let ei = 0; ei < emitCount; ei++) {
          const pipe = pipes[ei % pipes.length];
          const ex = rp.cx - rightX * pipe[0] + fwdX * pipe[2];
          const ey = pipe[1];
          const ez = rp.cy - rightZ * pipe[0] + fwdZ * pipe[2];

          const jLat = (this.rand() - 0.5) * (0.9 + load * 0.9);
          const jUp = 0.28 + this.rand() * 0.55 + this.throttlePulse * 0.35;
          const pvx = vX * 0.40 - fwdX * jetSpeed + rightX * jLat;
          const pvz = vZ * 0.40 - fwdZ * jetSpeed + rightZ * jLat;
          const pvy = jUp;

          const burstDarken = this.throttlePulse * 0.16;
          const baseTone = spec.diesel
            ? 0.22 + this.rand() * 0.12
            : 0.72 + this.rand() * 0.16 - burstDarken;
          const initSize = spec.diesel ? 0.32 : (spec.sport ? 0.24 : 0.20) + this.throttlePulse * 0.12;
          const growRate = spec.diesel ? 1.85 : 1.25 + load * 0.65;
          const alpha = (spec.diesel ? 0.32 + load * 0.26 : 0.18 + load * 0.20) * cockpitScale;

          this.spawn(
            ex,
            ey,
            ez,
            pvx,
            pvy,
            pvz,
            initSize,
            growRate,
            spec.diesel ? 1.75 + this.rand() * 0.55 : 1.15 + this.rand() * 0.45,
            2.35,
            0.88,
            1.45,
            baseTone * 0.96,
            baseTone * 0.98,
            baseTone * 1.03,
            alpha
          );
        }
      }

      // 2. Thick Billowing Tire Smoke: Drift + Corner Slip + Brake Lockup + Hard Launch
      const inertiaLen = w.vecInertia.len();
      const driftSlip = w.drifting ? clamp((inertiaLen - 2.0) / 11.0, 0.45, 1.15) : 0;
      // Lateral scrub during sharp turns kicks up subtle continuous rubber smoke even before full drift
      const cornerSlip = !p.braking && speed > 10.5 && vLat > 1.85
        ? clamp((vLat - 1.85) / 5.5, 0.15, 0.75)
        : 0;
      const brakeSkid = p.braking && speed > 5.2 && w.mission !== Mission.BrokenBrake
        ? clamp((speed - 5.2) / 18.0, 0.25, 0.98)
        : 0;
      const launchSpin = !p.braking && w.gear === GEAR_D && speed > 0.4 && speed < 9.5 && this.throttlePulse > 0.2
        ? clamp((1.0 - Math.abs(speed - 3.6) / 6.0) * (0.4 + this.throttlePulse * 0.5), 0.15, 0.55)
        : 0;

      const tireIntensity = Math.max(driftSlip, cornerSlip, brakeSkid * 0.88, launchSpin);
      if (tireIntensity > 0.08) {
        const tireRate = 48 + tireIntensity * 135;
        this.tireAccum += tireRate * dt;
        const tireEmit = Math.min(10, Math.floor(this.tireAccum));
        if (tireEmit > 0) {
          this.tireAccum -= tireEmit;
          const trackHalfW = car.halfWidth * 0.84;
          const wheelZ = -car.wheelBack;
          const cockpitAlphaScale = inCockpit ? 0.80 : 1.0;
          const wakePull = clamp(speed / 35, 0, 1) * 1.3;

          for (let ti = 0; ti < tireEmit; ti++) {
            const sideSign = ti % 2 === 0 ? -1 : 1;
            const wheelJitterZ = (this.rand() - 0.5) * 0.34;
            const wheelJitterX = (this.rand() - 0.5) * 0.26;
            const wx = rp.cx + rightX * (trackHalfW * sideSign + wheelJitterX) + fwdX * (wheelZ + wheelJitterZ);
            const wy = 0.18 + this.rand() * 0.12;
            const wz = rp.cy + rightZ * (trackHalfW * sideSign + wheelJitterX) + fwdZ * (wheelZ + wheelJitterZ);

            // Vortex rollout: smoke blasts outward from tire arch then curls into trailing wake
            const kickBack = 1.8 + speed * 0.18 - wakePull;
            const latSpray = sideSign * (0.75 + tireIntensity * 2.15) + (this.rand() - 0.5) * 1.5;
            const pvx = vX * 0.26 - fwdX * kickBack + rightX * latSpray;
            const pvz = vZ * 0.26 - fwdZ * kickBack + rightZ * latSpray;
            const pvy = 0.32 + this.rand() * 0.65 + tireIntensity * 0.58;

            const isRubberSmoke = driftSlip > 0.15 || brakeSkid > 0.15 || cornerSlip > 0.15;
            const shade = isRubberSmoke ? 0.87 + this.rand() * 0.11 : 0.72 + this.rand() * 0.12;
            const r = isRubberSmoke ? shade : shade * 1.04;
            const g = isRubberSmoke ? shade : shade * 0.99;
            const b = isRubberSmoke ? shade * 1.02 : shade * 0.91;

            const initSize = isRubberSmoke ? 0.44 + tireIntensity * 0.30 : 0.34;
            const growRate = isRubberSmoke ? 2.25 + tireIntensity * 1.55 : 1.35;
            const lifeSec = isRubberSmoke ? 1.85 + this.rand() * 0.95 + tireIntensity * 0.6 : 1.1 + this.rand() * 0.4;
            const alpha = (isRubberSmoke ? 0.30 + tireIntensity * 0.38 : 0.20 + tireIntensity * 0.22) * cockpitAlphaScale;

            this.spawn(
              wx,
              wy,
              wz,
              pvx,
              pvy,
              pvz,
              initSize,
              growRate,
              lifeSec,
              1.95,
              0.46,
              2.25,
              r,
              g,
              b,
              alpha
            );
          }
        }
      } else {
        this.tireAccum = 0;
      }
    }

    // 3. Step fluid dynamics, curl swirl, ground-roll spread, buoyancy & compact GPU buffers
    let i = 0;
    while (i < this.activeCount) {
      const nextAge = this.age[i] + dt;
      const maxA = this.maxAge[i];
      if (nextAge >= maxA) {
        const last = this.activeCount - 1;
        if (i !== last) {
          this.px[i] = this.px[last];
          this.py[i] = this.py[last];
          this.pz[i] = this.pz[last];
          this.vx[i] = this.vx[last];
          this.vy[i] = this.vy[last];
          this.vz[i] = this.vz[last];
          this.size[i] = this.size[last];
          this.grow[i] = this.grow[last];
          this.age[i] = this.age[last];
          this.maxAge[i] = this.maxAge[last];
          this.spin[i] = this.spin[last];
          this.spinVel[i] = this.spinVel[last];
          this.drag[i] = this.drag[last];
          this.buoyancy[i] = this.buoyancy[last];
          this.turbStrength[i] = this.turbStrength[last];
          this.colR[i] = this.colR[last];
          this.colG[i] = this.colG[last];
          this.colB[i] = this.colB[last];
          this.baseAlpha[i] = this.baseAlpha[last];
          this.tileIdx[i] = this.tileIdx[last];
          this.turbSeed[i] = this.turbSeed[last];
        }
        this.activeCount--;
        continue;
      }

      this.age[i] = nextAge;
      const life = nextAge / maxA;

      const damp = Math.exp(-this.drag[i] * dt);
      const seed = this.turbSeed[i];
      const ts = this.turbStrength[i];
      const swirlX = Math.sin(this.time * 2.7 + this.py[i] * 2.4 + this.pz[i] * 0.35 + seed) * ts;
      const swirlZ = Math.cos(this.time * 2.3 + this.px[i] * 0.42 + this.py[i] * 1.9 + seed) * ts;

      this.vx[i] = this.vx[i] * damp + swirlX * dt;
      this.vz[i] = this.vz[i] * damp + swirlZ * dt;
      this.vy[i] = this.vy[i] * damp + this.buoyancy[i] * dt;

      this.px[i] += this.vx[i] * dt;
      this.py[i] += this.vy[i] * dt;
      this.pz[i] += this.vz[i] * dt;

      // Ground cushion spreads billowing clouds smoothly across the tarmac
      const minGroundY = this.size[i] * 0.24;
      if (this.py[i] < minGroundY) {
        this.py[i] = minGroundY;
        if (this.vy[i] < 0) {
          this.vx[i] += Math.cos(seed) * 0.35;
          this.vz[i] += Math.sin(seed) * 0.35;
          this.vy[i] = -this.vy[i] * 0.22;
        }
      }

      this.size[i] += (this.grow[i] * dt) / (1 + nextAge * 0.92);
      this.spin[i] += this.spinVel[i] * dt;

      const fadeIn = life < 0.08 ? life / 0.08 : 1.0;
      const fadeOut = Math.pow(1.0 - life, 1.45);
      const alpha = this.baseAlpha[i] * fadeIn * fadeOut;

      const i4 = i * 4;
      const i2 = i * 2;
      this.posSizeArr[i4] = this.px[i];
      this.posSizeArr[i4 + 1] = this.py[i];
      this.posSizeArr[i4 + 2] = this.pz[i];
      this.posSizeArr[i4 + 3] = this.size[i];

      this.colAlphaArr[i4] = this.colR[i];
      this.colAlphaArr[i4 + 1] = this.colG[i];
      this.colAlphaArr[i4 + 2] = this.colB[i];
      this.colAlphaArr[i4 + 3] = alpha;

      this.rotTileArr[i2] = this.spin[i];
      this.rotTileArr[i2 + 1] = this.tileIdx[i];

      i++;
    }

    this.geo.instanceCount = this.activeCount;
    if (this.activeCount > 0) {
      this.posSizeAttr.needsUpdate = true;
      this.colAlphaAttr.needsUpdate = true;
      this.rotTileAttr.needsUpdate = true;
    }
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
    this.tex.dispose();
  }
}
