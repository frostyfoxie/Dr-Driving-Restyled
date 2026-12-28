import * as THREE from 'three';

/**
 * Shared real-time automotive optical light shader (`MeshPhysicalMaterial` + `onBeforeCompile`).
 *
 * Designed for realistic, smooth modern automotive lighting with zero pixel/dot artifacts:
 *  - ZERO material swapping & ZERO runtime shader recompiles (pure float uniforms).
 *  - Deep smoked/chrome reflector housings beneath glossy polycarbonate clearcoat lenses.
 *  - Smooth continuous OEM projector headlamps, sleek light-tube DRL ribbons, bright wide
 *    high-beam flash surge, rich ruby OLED-style tail bars, intense crimson brake optics,
 *    clean cool-white reverse pockets, and crisp amber turn/hazard/sequential signals.
 */

export type CarLedRole =
  | 'headlight'
  | 'taillightL'
  | 'taillightR'
  | 'brakeLamp'
  | 'signalLightL'
  | 'signalLightR';

export interface CarLedUniforms {
  uHeadOn: { value: number };
  uFlash: { value: number };
  uDrlLevel: { value: number };
  uTailRun: { value: number };
  uBrake: { value: number };
  uReverse: { value: number };
  uBlinkL: { value: number };
  uBlinkR: { value: number };
  /** Normalized cycle phase [0, 1) within ~0.84s flasher period. */
  uBlinkPhase: { value: number };
  /** 1.0 when on/lit flash window, 0.0 when off window (with smooth decay). */
  uBlinkPulse: { value: number };
  /** Per-car optical geometry bounds (meters in car local space). */
  uHeadFrontZ: { value: number };
  uHeadSpanX: { value: number };
  uHeadCenterY: { value: number };
  uHeadHalfH: { value: number };
  uTailMinX: { value: number };
  uTailMaxX: { value: number };
  uTailMinY: { value: number };
  uTailMaxY: { value: number };
  /** 1.0 if car has a dedicated signalLightL/R mesh; 0.0 integrates front/side amber inside headlight slot. */
  uHasFrontSignals: { value: number };
  /** 1.0 if car uses sequential outer-sweep modern turn signals. */
  uSequentialTurn: { value: number };
  /** 1.0 if car has an upper roof light bar inside its headlight mesh (Brabus 6x6). */
  uHasRoofBar: { value: number };
  /** Z threshold below which rear brakeLamp verts are muted (clears stray interior/engine faces). */
  uBrakeLampMaxZ: { value: number };
  /** Kept for spec compatibility. */
  uLedPitch: { value: number };
  /** Style hint: 0 = modern smooth light-bar/projector, 1 = classic round halogen/sealed-beam lens. */
  uClassicRound: { value: number };
}

export interface CarLedSpec {
  headFrontZ?: number;
  headSpanX?: number;
  headCenterY?: number;
  headHalfH?: number;
  tailMinX?: number;
  tailMaxX?: number;
  tailMinY?: number;
  tailMaxY?: number;
  hasFrontSignals?: boolean;
  sequentialTurn?: boolean;
  hasRoofBar?: boolean;
  brakeLampMaxZ?: number;
  ledPitch?: number;
  classicRound?: boolean;
  emitterX?: number;
  emitterY?: number;
  emitterZ?: number;
}

export interface CarLedStateValues {
  headOn: boolean;
  flashLevel?: number;
  drlLevel: number;
  tailRun: number;
  brake: boolean;
  reverse: boolean;
  blinkL: boolean;
  blinkR: boolean;
  blinkPhase: number;
}

/** Smooth automotive flasher pulse: crisp instant-on, clean quick capacitive fade-off. */
export function computeLedBlinkPulse(blinkPhase: number): number {
  const p = ((blinkPhase % 1) + 1) % 1;
  if (p < 0.03) return p / 0.03;
  if (p < 0.48) return 1.0;
  if (p < 0.56) return Math.max(0, 1.0 - (p - 0.48) / 0.08);
  return 0.0;
}

export function createCarLedUniforms(spec: CarLedSpec = {}): CarLedUniforms {
  return {
    uHeadOn: { value: 0.0 },
    uFlash: { value: 0.0 },
    uDrlLevel: { value: 0.22 },
    uTailRun: { value: 0.0 },
    uBrake: { value: 0.0 },
    uReverse: { value: 0.0 },
    uBlinkL: { value: 0.0 },
    uBlinkR: { value: 0.0 },
    uBlinkPhase: { value: 0.0 },
    uBlinkPulse: { value: 0.0 },
    uHeadFrontZ: { value: spec.headFrontZ ?? 1.9 },
    uHeadSpanX: { value: spec.headSpanX ?? 0.65 },
    uHeadCenterY: { value: spec.headCenterY ?? 0.68 },
    uHeadHalfH: { value: spec.headHalfH ?? 0.14 },
    uTailMinX: { value: spec.tailMinX ?? 0.40 },
    uTailMaxX: { value: spec.tailMaxX ?? 0.84 },
    uTailMinY: { value: spec.tailMinY ?? 0.55 },
    uTailMaxY: { value: spec.tailMaxY ?? 0.80 },
    uHasFrontSignals: { value: spec.hasFrontSignals ? 1.0 : 0.0 },
    uSequentialTurn: { value: spec.sequentialTurn ? 1.0 : 0.0 },
    uHasRoofBar: { value: spec.hasRoofBar ? 1.0 : 0.0 },
    uBrakeLampMaxZ: { value: spec.brakeLampMaxZ ?? -1.5 },
    uLedPitch: { value: spec.ledPitch ?? 58.0 },
    uClassicRound: { value: spec.classicRound ? 1.0 : 0.0 },
  };
}

export function updateCarLedUniforms(u: CarLedUniforms, st: CarLedStateValues): void {
  u.uHeadOn.value = st.headOn ? 1.0 : 0.0;
  u.uFlash.value = st.flashLevel ?? 0.0;
  u.uDrlLevel.value = st.drlLevel;
  u.uTailRun.value = st.tailRun;
  u.uBrake.value = st.brake ? 1.0 : 0.0;
  u.uReverse.value = st.reverse ? 1.0 : 0.0;
  u.uBlinkL.value = st.blinkL ? 1.0 : 0.0;
  u.uBlinkR.value = st.blinkR ? 1.0 : 0.0;
  u.uBlinkPhase.value = st.blinkPhase;
  u.uBlinkPulse.value = computeLedBlinkPulse(st.blinkPhase);
}

const GLSL_OPTIC_HELPERS = `
float optSeqSweep(float uOut, float blinkPhase, float blinkPulse, float sequential) {
  if (sequential < 0.5) return blinkPulse;
  float p = fract(blinkPhase);
  float sweepOn = smoothstep(uOut * 0.24 - 0.05, uOut * 0.24 + 0.04, p);
  float fadeOff = 1.0 - smoothstep(0.47, 0.56, p);
  return clamp(sweepOn * fadeOff, 0.0, 1.0);
}
`;

function roleIdFor(role: CarLedRole): number {
  switch (role) {
    case 'headlight': return 0;
    case 'taillightL': return 1;
    case 'taillightR': return 2;
    case 'brakeLamp': return 3;
    case 'signalLightL': return 4;
    case 'signalLightR': return 5;
  }
}

export function createCarLedMaterial(
  role: CarLedRole,
  uniforms: CarLedUniforms,
  mirrored: boolean
): THREE.MeshPhysicalMaterial {
  const isRear = role === 'taillightL' || role === 'taillightR' || role === 'brakeLamp';
  const isSignal = role === 'signalLightL' || role === 'signalLightR';

  const mat = new THREE.MeshPhysicalMaterial({
    color: isRear ? 0x3b090b : isSignal ? 0x422508 : 0x2e343c,
    roughness: isRear ? 0.09 : 0.06,
    metalness: isRear ? 0.14 : 0.36,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    reflectivity: 1.0,
    envMapIntensity: isRear ? 1.4 : 1.65,
    transparent: false,
    side: mirrored ? THREE.DoubleSide : THREE.FrontSide,
    depthWrite: true,
  });

  attachCarLedShader(mat, role, uniforms, mirrored);
  return mat;
}

export function attachCarLedShader(
  mat: THREE.MeshPhysicalMaterial,
  role: CarLedRole,
  uniforms: CarLedUniforms,
  mirrored: boolean
): void {
  const roleId = roleIdFor(role);
  const cacheKey = `car-led-optic-v3-r${roleId}-${mirrored ? 'm' : 'f'}`;
  mat.customProgramCacheKey = () => cacheKey;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uHeadOn = uniforms.uHeadOn;
    shader.uniforms.uFlash = uniforms.uFlash;
    shader.uniforms.uDrlLevel = uniforms.uDrlLevel;
    shader.uniforms.uTailRun = uniforms.uTailRun;
    shader.uniforms.uBrake = uniforms.uBrake;
    shader.uniforms.uReverse = uniforms.uReverse;
    shader.uniforms.uBlinkL = uniforms.uBlinkL;
    shader.uniforms.uBlinkR = uniforms.uBlinkR;
    shader.uniforms.uBlinkPhase = uniforms.uBlinkPhase;
    shader.uniforms.uBlinkPulse = uniforms.uBlinkPulse;
    shader.uniforms.uHeadFrontZ = uniforms.uHeadFrontZ;
    shader.uniforms.uHeadSpanX = uniforms.uHeadSpanX;
    shader.uniforms.uHeadCenterY = uniforms.uHeadCenterY;
    shader.uniforms.uHeadHalfH = uniforms.uHeadHalfH;
    shader.uniforms.uTailMinX = uniforms.uTailMinX;
    shader.uniforms.uTailMaxX = uniforms.uTailMaxX;
    shader.uniforms.uTailMinY = uniforms.uTailMinY;
    shader.uniforms.uTailMaxY = uniforms.uTailMaxY;
    shader.uniforms.uHasFrontSignals = uniforms.uHasFrontSignals;
    shader.uniforms.uSequentialTurn = uniforms.uSequentialTurn;
    shader.uniforms.uHasRoofBar = uniforms.uHasRoofBar;
    shader.uniforms.uBrakeLampMaxZ = uniforms.uBrakeLampMaxZ;
    shader.uniforms.uLedPitch = uniforms.uLedPitch;
    shader.uniforms.uClassicRound = uniforms.uClassicRound;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vLedLocalPos;
varying vec3 vLedLocalNorm;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vLedLocalPos = position;
vLedLocalNorm = normalize(objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uHeadOn;
uniform float uFlash;
uniform float uDrlLevel;
uniform float uTailRun;
uniform float uBrake;
uniform float uReverse;
uniform float uBlinkL;
uniform float uBlinkR;
uniform float uBlinkPhase;
uniform float uBlinkPulse;
uniform float uHeadFrontZ;
uniform float uHeadSpanX;
uniform float uHeadCenterY;
uniform float uHeadHalfH;
uniform float uTailMinX;
uniform float uTailMaxX;
uniform float uTailMinY;
uniform float uTailMaxY;
uniform float uHasFrontSignals;
uniform float uSequentialTurn;
uniform float uHasRoofBar;
uniform float uBrakeLampMaxZ;
uniform float uLedPitch;
uniform float uClassicRound;
varying vec3 vLedLocalPos;
varying vec3 vLedLocalNorm;
${GLSL_OPTIC_HELPERS}`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
vec3 _ledBase = diffuseColor.rgb;
vec3 _ledEmission = vec3(0.0);
{
  vec3 lp = vLedLocalPos;
  vec3 ln = normalize(vLedLocalNorm);
  float absX = abs(lp.x);
  vec3 an = abs(ln);

  ${roleId === 0 ? `
  // === SMOOTH REALISTIC HEADLIGHT / PROJECTOR / DRL / ROOF BAR ===
  bool isRoofBar = uHasRoofBar > 0.5 && lp.y > 1.85;
  bool isSideMarker = lp.z < (uHeadFrontZ - 0.36);

  if (isRoofBar) {
    // Smooth wide roof-mounted light bar pods (no square pixels)
    float barFace = smoothstep(0.10, 0.60, max(ln.z, 0.0));
    float pod = 0.65 + 0.35 * cos(lp.x * 28.0);
    _ledBase = mix(vec3(0.06, 0.07, 0.08), vec3(0.45, 0.49, 0.54), pod * 0.7);
    float barOn = uHeadOn * 1.9 + uFlash * 3.8 + uDrlLevel * 0.12;
    _ledEmission = vec3(0.95, 0.97, 1.0) * (0.55 + 0.45 * pod) * barFace * barOn;
  } else if (isSideMarker) {
    float sideBlink = lp.x > 0.0 ? uBlinkL : uBlinkR;
    float mkPulse = sideBlink * uBlinkPulse;
    _ledBase = vec3(0.32, 0.16, 0.03);
    _ledEmission = vec3(1.0, 0.50, 0.06) * (uHeadOn * 0.45 + uDrlLevel * 0.22 + mkPulse * 2.4);
  } else {
    float headDir = smoothstep(-0.10, 0.45, max(ln.z, 0.0) + an.y * 0.22);
    float hY = (lp.y - uHeadCenterY) / max(uHeadHalfH, 0.04);
    float dxCenter = (absX - uHeadSpanX) / 0.22;
    float r2 = dxCenter * dxCenter * 1.05 + hY * hY * 1.45;

    // Realistic parabolic chrome reflector bowl + bright center projector bulb hotspot
    float bowl = exp(-r2 * 0.85);
    float coreHot = exp(-r2 * 2.4);
    _ledBase = mix(vec3(0.10, 0.11, 0.13), vec3(0.66, 0.70, 0.76), bowl * 0.85 + 0.15);

    // Smooth continuous DRL light-tube ribbon along lower edge & soft outer rim
    float drlTube = exp(-pow((hY + 0.50) / 0.20, 2.0));
    float drlHalo = smoothstep(0.62, 0.95, abs(hY)) * 0.32;
    float drlShape = mix(max(drlTube, drlHalo), exp(-pow(abs(sqrt(max(r2, 0.0)) - 0.82) / 0.14, 2.0)) * 0.85, uClassicRound);

    // Integrated outer amber turn signal (only on cars without dedicated signal meshes)
    float sideBlink = lp.x > 0.0 ? uBlinkL : uBlinkR;
    float outerBand = smoothstep(uHeadSpanX + 0.035, uHeadSpanX + 0.14, absX);
    float ambOn = (1.0 - uHasFrontSignals) * sideBlink * outerBand * optSeqSweep(clamp((absX - uHeadSpanX) / 0.18, 0.0, 1.0), uBlinkPhase, uBlinkPulse, uSequentialTurn);

    // Authentic color temperatures: warm halogen/HID low beam, crisp pure white high-beam flash
    vec3 beamCol = mix(vec3(1.0, 0.92, 0.78), vec3(1.0, 0.97, 0.91), 1.0 - uClassicRound * 0.65);
    beamCol = mix(beamCol, vec3(1.0, 1.0, 1.0), coreHot * 0.55);
    vec3 flashCol = mix(vec3(0.94, 0.97, 1.0), vec3(1.0, 1.0, 1.0), coreHot);
    vec3 drlCol = vec3(0.92, 0.96, 1.0);
    vec3 ambCol = vec3(1.0, 0.54, 0.05);

    float headMask = 1.0 - clamp(ambOn * 0.92, 0.0, 0.92);
    vec3 beamEmit = beamCol * (0.48 + 1.15 * bowl + 0.65 * coreHot) * uHeadOn * 1.65 * headDir;
    vec3 flashEmit = flashCol * (0.72 + 1.15 * bowl + 0.75 * coreHot) * uFlash * 2.85 * headDir;
    vec3 drlEmit = drlCol * drlShape * uDrlLevel * 0.95 * headDir;
    vec3 ambEmit = ambCol * (0.75 + 0.45 * bowl) * ambOn * 2.85 * max(headDir, 0.5);

    _ledEmission = (beamEmit + flashEmit + drlEmit) * headMask + ambEmit;
  }
  ` : (roleId === 1 || roleId === 2) ? `
  // === SMOOTH REALISTIC REAR TAILLIGHT (Running + Brake + Reverse + Amber Turn Signal) ===
  float sideBlink = ${roleId === 1 ? 'uBlinkL' : 'uBlinkR'};
  float uOut = clamp((absX - uTailMinX) / max(uTailMaxX - uTailMinX, 0.08), 0.0, 1.0);
  float vUp = clamp((lp.y - uTailMinY) / max(uTailMaxY - uTailMinY, 0.06), 0.0, 1.0);

  // Inner lower clear pocket = smooth white reverse lamp (Reverse gear only)
  float revZone = (1.0 - smoothstep(0.24, 0.40, uOut)) * (1.0 - smoothstep(0.28, 0.48, vUp));
  // Outer band = smooth amber turn indicator
  float turnZone = smoothstep(0.58, 0.72, uOut) * smoothstep(0.16, 0.36, vUp);
  float turnSig = sideBlink * optSeqSweep(clamp((uOut - 0.58) / 0.42, 0.0, 1.0), uBlinkPhase, uBlinkPulse, uSequentialTurn) * turnZone;

  // Glossy smoked ruby lens housing
  float lensDepth = 0.55 + 0.45 * exp(-pow((vUp - 0.5) / 0.38, 2.0));
  _ledBase = mix(vec3(0.08, 0.01, 0.012), vec3(0.32, 0.025, 0.022), lensDepth);
  _ledBase = mix(_ledBase, vec3(0.36, 0.19, 0.04), turnZone * 0.55);
  _ledBase = mix(_ledBase, vec3(0.52, 0.55, 0.58), revZone * 0.50);

  // Smooth continuous ruby tail light signature ribbon (modern sleek bar or classic oval lens)
  float runBar = exp(-pow((vUp - 0.52) / 0.24, 2.0));
  float runShape = mix(runBar, 0.85, uClassicRound);
  float hotCore = exp(-pow((vUp - 0.50) / 0.36, 2.0));
  float redMask = (1.0 - clamp(turnSig * 0.94, 0.0, 0.94)) * (1.0 - clamp(uReverse * revZone * 0.94, 0.0, 0.94));

  vec3 redRunCol = vec3(0.95, 0.04, 0.015) * (0.45 + 0.65 * runShape) * uTailRun * 0.95;
  vec3 redBrakeCol = mix(vec3(1.0, 0.055, 0.018), vec3(1.0, 0.24, 0.08), hotCore * 0.42) * (0.68 + 0.72 * hotCore) * uBrake * 2.55;
  vec3 ambCol = mix(vec3(1.0, 0.46, 0.02), vec3(1.0, 0.74, 0.18), hotCore * 0.35) * turnSig * 2.85;
  vec3 revCol = vec3(0.92, 0.96, 1.0) * (uReverse * revZone * 2.40);

  _ledEmission = (redRunCol + redBrakeCol) * redMask + ambCol + revCol;
  ` : roleId === 3 ? `
  // === CENTER HIGH-MOUNT / LOWER BRAKE BAR (SMOOTH CRIMSON GLOW) ===
  float rearValid = 1.0 - smoothstep(uBrakeLampMaxZ - 0.06, uBrakeLampMaxZ + 0.06, lp.z);
  _ledBase = vec3(0.24, 0.018, 0.016);
  _ledEmission = vec3(1.0, 0.08, 0.02) * uBrake * rearValid * 2.65;
  ` : `
  // === DEDICATED FRONT / SIDE / MIRROR / REAR-CORNER SIGNAL (SMOOTH AMBER) ===
  float sideBlink = ${roleId === 4 ? 'uBlinkL' : 'uBlinkR'};
  float pulse = sideBlink * uBlinkPulse;
  _ledBase = vec3(0.32, 0.15, 0.025);
  float markerDim = uHeadOn * 0.22 + uDrlLevel * 0.08;
  _ledEmission = vec3(1.0, 0.50, 0.04) * (pulse * 2.95 + markerDim);
  `}
}
diffuseColor.rgb = _ledBase;`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
totalEmissiveRadiance += _ledEmission;`
      );
  };
}
