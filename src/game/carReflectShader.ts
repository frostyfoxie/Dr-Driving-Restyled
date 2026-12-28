import * as THREE from 'three';
import { LightingMood } from './pbrMaps';
import { MOOD_PRESETS, SkyDome } from './sky';

export interface CarReflectUniforms {
  uLiveEnvCube: { value: THREE.CubeTexture | null };
  uUseLiveEnv: { value: number };
  uLiveEnvIntensity: { value: number };
  uClearcoatStrength: { value: number };
  uEnvLod: { value: number };
  uFlakeStrength: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
  uSkyTop: { value: THREE.Color };
  uSkyHorizon: { value: THREE.Color };
  uGroundColor: { value: THREE.Color };
  /** Optional RGBA mask: R = metallic body paint weight, G = glossy glass/chrome weight, B = flake weight */
  uReflectMask: { value: THREE.Texture };
  uHasReflectMask: { value: number };
  /** Custom paint color (linear Three.js Color) applied only to colorable body panels. */
  uCustomColor: { value: THREE.Color };
  uUseCustomColor: { value: number };
  /** 0 = tinted diffuse map (SUV), 1 = solid/box-UV metallic (Mustang/Compass/Merc), 2 = Bentley Rolls-Royce two-tone, 3 = Cobra stripe-protect */
  uPaintMode: { value: number };
  /** 1.0 when rendering inside the luxury garage showroom, 0.0 outdoors. */
  uStudioMode: { value: number };
  /** Real body-mesh LED lighting uniforms (used by Bentley Mulsanne single-mesh shader; zero material swaps). */
  uLedHeadOn: { value: number };
  uLedFlash: { value: number };
  uLedDrl: { value: number };
  uLedTailRun: { value: number };
  uLedBrake: { value: number };
  uLedReverse: { value: number };
  uLedBlinkL: { value: number };
  uLedBlinkR: { value: number };
  uLedBlinkPhase: { value: number };
  uLedBlinkPulse: { value: number };
}

export interface CarReflectOptions {
  /** True for metallic clearcoat body paint & rims; false for pure tinted automotive glass. */
  isPaint: boolean;
  /** Roughness-matched cubemap mip level for the crisp outer clearcoat reflection. */
  envLod?: number;
  /** Multiplier for the Fresnel clearcoat reflection layer. */
  clearcoatStrength?: number;
  /** Subtle OEM metallic flake glint strength locked in local car coordinates. */
  flakeStrength?: number;
  /** Optional UV mask texture separating paint, glossy glass/chrome, and matte tires/underbody. */
  reflectMask?: THREE.Texture | null;
  /** Paint customization mode: 0 = diffuse tint, 1 = solid metallic, 2 = Bentley two-tone chrome, 3 = Cobra stripe-protect. */
  paintMode?: number;
  /** Optional initial custom paint hex. */
  initialColor?: string | null;
}

const _fallbackMaskData = new Uint8Array([255, 255, 255, 255]);
const _fallbackMaskTex = new THREE.DataTexture(_fallbackMaskData, 1, 1, THREE.RGBAFormat);
_fallbackMaskTex.needsUpdate = true;

export function createCarReflectUniforms(isPaint: boolean, opts: Partial<CarReflectOptions> = {}): CarReflectUniforms {
  const initialColor = opts.initialColor ? new THREE.Color(opts.initialColor) : new THREE.Color(0xffffff);
  return {
    uLiveEnvCube: { value: null },
    uUseLiveEnv: { value: 0.0 },
    uLiveEnvIntensity: { value: isPaint ? 1.15 : 1.1 },
    uClearcoatStrength: { value: opts.clearcoatStrength ?? (isPaint ? 1.18 : 1.25) },
    uEnvLod: { value: opts.envLod ?? (isPaint ? 0.25 : 0.04) },
    uFlakeStrength: { value: opts.flakeStrength ?? (isPaint ? 0.34 : 0.0) },
    uSunDir: { value: new THREE.Vector3(-0.6, 0.4, -0.5).normalize() },
    uSunColor: { value: new THREE.Color('#ffca8a') },
    uSkyTop: { value: new THREE.Color('#2c4c7e') },
    uSkyHorizon: { value: new THREE.Color('#ffd28e') },
    uGroundColor: { value: new THREE.Color('#231d1a') },
    uReflectMask: { value: opts.reflectMask ?? _fallbackMaskTex },
    uHasReflectMask: { value: opts.reflectMask ? 1.0 : 0.0 },
    uCustomColor: { value: initialColor },
    uUseCustomColor: { value: opts.initialColor ? 1.0 : 0.0 },
    uPaintMode: { value: opts.paintMode ?? 1.0 },
    uStudioMode: { value: 0.0 },
    uLedHeadOn: { value: 0.0 },
    uLedFlash: { value: 0.0 },
    uLedDrl: { value: 0.22 },
    uLedTailRun: { value: 0.0 },
    uLedBrake: { value: 0.0 },
    uLedReverse: { value: 0.0 },
    uLedBlinkL: { value: 0.0 },
    uLedBlinkR: { value: 0.0 },
    uLedBlinkPhase: { value: 0.0 },
    uLedBlinkPulse: { value: 0.0 },
  };
}

/**
 * Shared GLSL helpers for next-gen automotive metallic clearcoat rendering:
 *  - High-contrast analytic horizon ribbon + overhead studio light strips (always active, zero texture cost)
 *  - Seamless blending with real-time CubeCamera environment reflections outdoors when enabled
 *  - Per-pixel Rolls-Royce chrome two-tone masking for Bentley Mulsanne (locked front hood, roof, rear trunk lid)
 *  - Stripe-lock masking for Shelby Cobra 427 (twin white stripes never change color)
 */
const GLSL_CAR_HELPERS = `
float carHash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

// Per-pixel Rolls-Royce two-tone Chrome Silver mask in Bentley local space (meters).
// Covers: front hood (bonnet), roof + upper greenhouse, and rear trunk (boot) lid.
float bentleyChromeZone(vec3 lp, vec3 ln) {
  float absX = abs(lp.x);
  // Front hood / bonnet (tapers cleanly toward the grille nose)
  float hoodHalfW = mix(0.68, 0.49, smoothstep(1.10, 2.22, lp.z));
  float inFrontHood = smoothstep(0.76, 0.90, lp.z)
    * (1.0 - smoothstep(2.28, 2.38, lp.z))
    * (1.0 - smoothstep(hoodHalfW - 0.035, hoodHalfW + 0.02, absX))
    * smoothstep(0.70, 0.77, lp.y)
    * smoothstep(0.18, 0.38, ln.y);

  // Roof & upper greenhouse pillars above the iconic shoulder beltline
  float inRoof = smoothstep(0.91, 0.96, lp.y)
    * smoothstep(-1.58, -1.42, lp.z)
    * (1.0 - smoothstep(0.84, 1.02, lp.z));

  // Rear hood / trunk lid (boot deck)
  float trunkHalfW = mix(0.67, 0.56, smoothstep(-1.72, -2.30, lp.z));
  float inRearTrunk = smoothstep(-1.52, -1.66, lp.z)
    * (1.0 - smoothstep(-2.34, -2.42, lp.z))
    * (1.0 - smoothstep(trunkHalfW - 0.035, trunkHalfW + 0.02, absX))
    * smoothstep(0.73, 0.80, lp.y)
    * smoothstep(0.14, 0.34, ln.y);

  return clamp(max(inFrontHood, max(inRoof, inRearTrunk)), 0.0, 1.0);
}

// Soft, cinematic HDR reflection dome (zero extra texture lookups).
// Modeled after Gran Turismo 7 / GTA 6 photography cycloramas: broad diffused softboxes,
// smooth horizon gradients, and gentle dark-ground bounce (no harsh laser stripes or crushed blacks).
vec3 sampleCarAnalyticEnv(vec3 r, float studioMode, vec3 skyTop, vec3 skyHoriz, vec3 groundCol, vec3 sunDir, vec3 sunCol) {
  float y = r.y;
  if (studioMode > 0.5) {
    vec3 col;
    if (y >= 0.0) {
      // Balanced slate studio cyclorama (silky gradient from warm horizon to deep cool overhead)
      vec3 horiz = vec3(0.38, 0.36, 0.33);
      vec3 wall = vec3(0.085, 0.10, 0.13);
      vec3 ceilCol = vec3(0.04, 0.05, 0.07);
      col = mix(horiz, wall, smoothstep(0.0, 0.24, y));
      col = mix(col, ceilCol, smoothstep(0.26, 0.80, y));
      // Broad velvety horizon band wrapping smoothly across curved doors
      col += vec3(0.50, 0.46, 0.40) * exp(-abs(y - 0.055) * 11.0);
      // Wide overhead diffused softbox tent (rich sculpted gloss without laser lines)
      float overhead = smoothstep(0.34, 0.88, y) * (0.55 + 0.45 * cos(r.x * 2.4));
      col += vec3(0.76, 0.80, 0.88) * overhead;
      // Gentle elongated side softboxes (warm key right, cool fill left)
      float srX = (r.x - 0.78) * 2.4;
      float srY = (y - 0.24) * 3.2;
      float slX = (r.x + 0.78) * 2.4;
      float slY = (y - 0.28) * 3.0;
      float kfZ = (r.z - 0.72) * 2.2;
      float kfY = (y - 0.34) * 2.8;
      float softRight = exp(-(srX * srX) - (srY * srY));
      float softLeft = exp(-(slX * slX) - (slY * slY));
      float keyFront = exp(-(kfZ * kfZ) - (kfY * kfY));
      col += vec3(0.95, 0.78, 0.58) * softRight + vec3(0.58, 0.74, 0.94) * softLeft + vec3(0.84, 0.85, 0.90) * keyFront * 0.72;
    } else {
      // Soft dark-slate floor bounce prevents pitch-black rockers without turning black cars grey
      col = mix(vec3(0.14, 0.135, 0.13), vec3(0.035, 0.04, 0.048), smoothstep(0.0, -0.35, y));
    }
    return col;
  }

  vec3 col;
  if (y >= 0.0) {
    vec3 low = mix(skyHoriz * 1.18, mix(skyHoriz, skyTop, 0.42), smoothstep(0.0, 0.24, y));
    col = mix(low, skyTop * 1.04, smoothstep(0.22, 0.82, y));
    // Soft atmospheric horizon glow wrapping gently over curved body lines
    float horizonBand = exp(-abs(y - 0.05) * 9.0);
    col += skyHoriz * horizonBand * 0.55;
    // Subtle wide sky cloud/zenith sheen
    float skyScrim = smoothstep(0.30, 0.85, y) * (0.6 + 0.4 * cos(r.x * 1.8 - r.z * 1.2));
    col += mix(skyHoriz, vec3(1.0), 0.55) * skyScrim * 0.22;
  } else {
    // Soft road bounce lifts underside panels naturally instead of harsh black cutoffs
    col = mix(skyHoriz * 0.34, groundCol * 0.78, smoothstep(0.0, -0.22, y));
    col = mix(col, groundCol * 0.48, smoothstep(-0.22, -0.75, y));
  }
  float sDot = max(dot(r, sunDir), 0.0);
  // Broad silky sun halo + restrained HDR peak (>1.2 triggers soft 2:1 anamorphic bloom)
  col += sunCol * (pow(sDot, 88.0) * 1.55 + pow(sDot, 16.0) * 0.24);
  return col;
}
`;

/**
 * Extends a MeshPhysicalMaterial via onBeforeCompile with next-gen GTA-style metallic
 * clearcoat reflections, dynamic metallic flop, dual-scale sparkle flakes, Rolls-Royce
 * two-tone Chrome Silver masking, and instant GPU custom color tinting (zero texture rebuilds).
 */
export function attachCarReflectShader(
  mat: THREE.MeshPhysicalMaterial,
  uniforms: CarReflectUniforms,
  isPaint: boolean
): void {
  const key = isPaint ? 'car-live-reflect-paint-v9' : 'car-live-reflect-glass-v9';
  mat.customProgramCacheKey = () => key;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uLiveEnvCube = uniforms.uLiveEnvCube;
    shader.uniforms.uUseLiveEnv = uniforms.uUseLiveEnv;
    shader.uniforms.uLiveEnvIntensity = uniforms.uLiveEnvIntensity;
    shader.uniforms.uClearcoatStrength = uniforms.uClearcoatStrength;
    shader.uniforms.uEnvLod = uniforms.uEnvLod;
    shader.uniforms.uFlakeStrength = uniforms.uFlakeStrength;
    shader.uniforms.uSunDir = uniforms.uSunDir;
    shader.uniforms.uSunColor = uniforms.uSunColor;
    shader.uniforms.uSkyTop = uniforms.uSkyTop;
    shader.uniforms.uSkyHorizon = uniforms.uSkyHorizon;
    shader.uniforms.uGroundColor = uniforms.uGroundColor;
    shader.uniforms.uReflectMask = uniforms.uReflectMask;
    shader.uniforms.uHasReflectMask = uniforms.uHasReflectMask;
    shader.uniforms.uCustomColor = uniforms.uCustomColor;
    shader.uniforms.uUseCustomColor = uniforms.uUseCustomColor;
    shader.uniforms.uPaintMode = uniforms.uPaintMode;
    shader.uniforms.uStudioMode = uniforms.uStudioMode;
    shader.uniforms.uLedHeadOn = uniforms.uLedHeadOn;
    shader.uniforms.uLedFlash = uniforms.uLedFlash;
    shader.uniforms.uLedDrl = uniforms.uLedDrl;
    shader.uniforms.uLedTailRun = uniforms.uLedTailRun;
    shader.uniforms.uLedBrake = uniforms.uLedBrake;
    shader.uniforms.uLedReverse = uniforms.uLedReverse;
    shader.uniforms.uLedBlinkL = uniforms.uLedBlinkL;
    shader.uniforms.uLedBlinkR = uniforms.uLedBlinkR;
    shader.uniforms.uLedBlinkPhase = uniforms.uLedBlinkPhase;
    shader.uniforms.uLedBlinkPulse = uniforms.uLedBlinkPulse;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vCarToCamWorld;
varying vec3 vCarWorldNormal;
varying vec3 vCarLocalPos;
varying vec3 vCarLocalNormal;
varying vec2 vCarReflectUv;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vCarLocalPos = position;
vCarLocalNormal = normalize(objectNormal);
vCarReflectUv = uv;
vec4 carMv = modelViewMatrix * vec4(transformed, 1.0);
vec3 carNegMv = -carMv.xyz;
vCarToCamWorld = vec3(
  dot(viewMatrix[0].xyz, carNegMv),
  dot(viewMatrix[1].xyz, carNegMv),
  dot(viewMatrix[2].xyz, carNegMv)
);
vCarWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
      );

    const fragCommon = `#include <common>
uniform samplerCube uLiveEnvCube;
uniform float uUseLiveEnv;
uniform float uLiveEnvIntensity;
uniform float uClearcoatStrength;
uniform float uEnvLod;
uniform float uFlakeStrength;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSkyTop;
uniform vec3 uSkyHorizon;
uniform vec3 uGroundColor;
uniform sampler2D uReflectMask;
uniform float uHasReflectMask;
uniform vec3 uCustomColor;
uniform float uUseCustomColor;
uniform float uPaintMode;
uniform float uStudioMode;
uniform float uLedHeadOn;
uniform float uLedFlash;
uniform float uLedDrl;
uniform float uLedTailRun;
uniform float uLedBrake;
uniform float uLedReverse;
uniform float uLedBlinkL;
uniform float uLedBlinkR;
uniform float uLedBlinkPhase;
uniform float uLedBlinkPulse;
varying vec3 vCarToCamWorld;
varying vec3 vCarWorldNormal;
varying vec3 vCarLocalPos;
varying vec3 vCarLocalNormal;
varying vec2 vCarReflectUv;
${GLSL_CAR_HELPERS}`;

    const fragColor = isPaint
      ? `#include <color_fragment>
float _carPaintMask = 1.0;
float _carFlakeMask = 1.0;
if (uHasReflectMask > 0.5) {
  vec3 _rmC = texture2D(uReflectMask, vCarReflectUv).rgb;
  _carPaintMask = _rmC.r;
  _carFlakeMask = _rmC.b;
}
float _chromeZone = 0.0;
if (uPaintMode > 1.5 && uPaintMode < 2.5) {
  // Bentley Mulsanne: Rolls-Royce chrome silvery finish on front hood, roof & rear trunk lid
  _chromeZone = bentleyChromeZone(vCarLocalPos, normalize(vCarLocalNormal)) * smoothstep(0.32, 0.58, _carPaintMask);
}
if (_chromeZone > 0.01) {
  // Pure liquid silver mirror chrome (locked — never affected by garage color picker)
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.94, 0.97), _chromeZone);
}
if (uUseCustomColor > 0.5) {
  if (uPaintMode < 0.5) {
    // Mode 0 (SUV 4x4): keep authored body shading/seams while cleanly recoloring panel pigment
    float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
    float shade = clamp(mix(0.45, 1.65, lum * 1.45), 0.18, 1.28);
    // Avoid tinting near-white headlight/emblem trim pixels if baked into diffuse
    float tintW = smoothstep(0.94, 0.72, lum);
    diffuseColor.rgb = mix(diffuseColor.rgb, uCustomColor * shade, mix(0.92, tintW, 0.15));
  } else if (uPaintMode < 1.5) {
    // Mode 1 (High-poly box-UV cars: 300 SEL, 560 SEL, Mustang, Compass)
    float grain = clamp(dot(diffuseColor.rgb, vec3(0.333)) * 1.12, 0.72, 1.12);
    diffuseColor.rgb = uCustomColor * grain;
  } else if (uPaintMode < 2.5) {
    // Mode 2 (Bentley Mulsanne): recolor ONLY painted lower body (never chrome top, windows, grille, lights, or tires)
    float lowerPaint = smoothstep(0.35, 0.62, _carPaintMask) * (1.0 - _chromeZone);
    float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
    float shade = clamp(mix(0.42, 1.42, lum * 1.38), 0.20, 1.22);
    diffuseColor.rgb = mix(diffuseColor.rgb, uCustomColor * shade, lowerPaint);
  } else {
    // Mode 3 (Shelby Cobra 427): lock twin white racing stripes (rm.b is low on stripes, 1.0 on body paint)
    float isBlueBody = smoothstep(0.28, 0.62, _carFlakeMask);
    diffuseColor.rgb = mix(diffuseColor.rgb, uCustomColor, isBlueBody);
  }
}`
      : `#include <color_fragment>`;

    const fragRough = isPaint
      ? `#include <roughnessmap_fragment>
if (uPaintMode > 1.5 && uPaintMode < 2.5) {
  float _rmR = texture2D(uReflectMask, vCarReflectUv).r;
  float _czR = bentleyChromeZone(vCarLocalPos, normalize(vCarLocalNormal)) * smoothstep(0.32, 0.58, _rmR);
  float _lpR = smoothstep(0.35, 0.62, _rmR) * (1.0 - _czR);
  roughnessFactor = mix(roughnessFactor, 0.24, _lpR);
  roughnessFactor = mix(roughnessFactor, 0.11, _czR);
}`
      : `#include <roughnessmap_fragment>`;

    const fragMetal = isPaint
      ? `#include <metalnessmap_fragment>
if (uPaintMode > 1.5 && uPaintMode < 2.5) {
  float _rmM = texture2D(uReflectMask, vCarReflectUv).r;
  float _czM = bentleyChromeZone(vCarLocalPos, normalize(vCarLocalNormal)) * smoothstep(0.32, 0.58, _rmM);
  float _lpM = smoothstep(0.35, 0.62, _rmM) * (1.0 - _czM);
  metalnessFactor = mix(metalnessFactor, 0.72, _lpM);
  metalnessFactor = mix(metalnessFactor, 0.94, _czM);
}`
      : `#include <metalnessmap_fragment>`;

    const fragReflect = isPaint
      ? `{
  float paintMask = 1.0;
  float glossMask = 0.0;
  float flakeMask = 1.0;
  if (uHasReflectMask > 0.5) {
    vec3 rm = texture2D(uReflectMask, vCarReflectUv).rgb;
    paintMask = rm.r;
    glossMask = rm.g;
    flakeMask = rm.b;
  }
  float chromeMask = 0.0;
  if (uPaintMode > 1.5 && uPaintMode < 2.5) {
    chromeMask = bentleyChromeZone(vCarLocalPos, normalize(vCarLocalNormal)) * smoothstep(0.32, 0.58, paintMask);
  }
  float reflTotal = max(max(paintMask, glossMask), chromeMask);
  if (reflTotal > 0.02) {
    vec3 cN = normalize(vCarWorldNormal);
    if (!gl_FrontFacing) cN = -cN;

    vec3 cV = normalize(vCarToCamWorld);
    vec3 cR = reflect(-cV, cN);
    vec3 sunN = uSunDir;
    float cNdotV = max(dot(cN, cV), 0.0);
    float oneMinus = 1.0 - cNdotV;

    // 1. Soft Wrap-Diffuse Grazing Light Wrap so shadow transitions never drop to pitch black
    float wrapDiff = clamp((dot(cN, sunN) + 0.42) / 1.42, 0.0, 1.0);
    vec3 skyBounce = mix(uGroundColor, uSkyHorizon, 0.55) * (0.42 + 0.58 * max(cN.y, 0.0));
    vec3 wrapColor = mix(skyBounce * 0.45, uSunColor * 0.42, wrapDiff);
    outgoingLight += diffuseColor.rgb * wrapColor * 0.20 * paintMask * (1.0 - chromeMask);

    // Single analytic atmospheric / studio dome lookup + ultra-fast broad diffuse dome for basecoat flop
    vec3 envSoft = sampleCarAnalyticEnv(cR, uStudioMode, uSkyTop, uSkyHorizon, uGroundColor, uSunDir, uSunColor);
    vec3 envWide = uStudioMode > 0.5
      ? mix(vec3(0.09, 0.10, 0.12), vec3(0.42, 0.45, 0.52), smoothstep(-0.35, 0.72, cN.y))
      : mix(uGroundColor * 0.74, mix(uSkyHorizon, uSkyTop, clamp(cN.y * 1.1, 0.0, 1.0)), smoothstep(-0.28, 0.38, cN.y));

    if (uUseLiveEnv > 0.5 && uStudioMode < 0.5) {
      vec3 liveSoft = min(textureCube(uLiveEnvCube, cR, uEnvLod + 0.65).rgb, vec3(2.2));
      vec3 liveWide = min(textureCube(uLiveEnvCube, cR, uEnvLod + 2.0).rgb, vec3(1.8));
      envSoft = mix(envSoft, liveSoft * 0.96 + envSoft * 0.30, 0.62);
      envWide = mix(envWide, liveWide * 0.92 + envWide * 0.26, 0.58);
    }

    // Dual-layer automotive clearcoat Schlick Fresnel
    float f0 = mix(0.04, 0.80, chromeMask);
    float oneMinus2 = oneMinus * oneMinus;
    float fresPow4 = oneMinus2 * oneMinus2;
    float cFresnel = f0 + (1.0 - f0) * fresPow4;
    float envPower = uLiveEnvIntensity * uClearcoatStrength * 0.64;

    // Silky metallic basecoat flop (preserves deep candy pigment core, lush satin roll-off)
    vec3 baseTint = diffuseColor.rgb;
    vec3 flopTint = mix(baseTint * 0.90, baseTint * 1.32, pow(cNdotV, 0.76));
    outgoingLight = mix(
      outgoingLight,
      outgoingLight * 0.92 + envWide * flopTint * 0.46 * envPower,
      0.42 * paintMask * (1.0 - chromeMask)
    );

    // Subtle fine metallic mica sparkle (evaluated only when aligned near sun specular lobe)
    float sunAlign = max(dot(cR, sunN), 0.0);
    vec3 flakeGlow = vec3(0.0);
    if (sunAlign > 0.42 && uFlakeStrength > 0.01 && flakeMask > 0.05) {
      vec3 flakeCell = floor(vCarLocalPos * 280.0);
      float fSpark = smoothstep(0.92, 0.995, carHash13(flakeCell)) * smoothstep(0.42, 0.95, sunAlign);
      vec3 flakeColor = mix(uSunColor, baseTint * 1.45 + uSunColor * 0.55, 0.45);
      flakeGlow = flakeColor * fSpark * (uFlakeStrength * 0.42) * flakeMask * (0.4 + 0.6 * cNdotV) * (1.0 - chromeMask * 0.9);
    }

    // Soft velvety clearcoat specular roll-off (gentle HDR peak feeds the 2:1 anamorphic bloom cleanly)
    vec3 sunGlint = uSunColor * (pow(sunAlign, 108.0) * 1.55 + pow(sunAlign, 22.0) * 0.24);

    // Outer clearcoat reflection blend (restrained to preserve deep car paint color!)
    float paintReflMix = clamp(cFresnel * 0.68 + 0.045, 0.045, 0.64) * max(paintMask, glossMask);
    vec3 paintClearcoat = envSoft * envPower * paintReflMix;
    outgoingLight += paintClearcoat * (1.0 - chromeMask) + sunGlint * (0.28 + 0.72 * cFresnel) * reflTotal + flakeGlow;

    // Rolls-Royce Liquid Satin-Mirror Chrome composite on Bentley upper hood, roof & rear trunk lid
    if (chromeMask > 0.01) {
      float chromeRefl = clamp(0.84 + cFresnel * 0.14, 0.84, 0.98);
      vec3 mirrorSoft = mix(envSoft, envWide * 1.15, 0.10);
      float reflBand = smoothstep(0.05, 0.92, abs(cR.x * 0.65 + cR.z * 0.75));
      vec3 chromeBase = mix(vec3(0.22, 0.24, 0.28), vec3(0.56, 0.59, 0.65), reflBand * (0.45 + 0.55 * cFresnel));
      vec3 chromeCol = mix(chromeBase, mirrorSoft * vec3(0.95, 0.97, 1.02) * 1.18, 0.74);
      chromeCol += sunGlint * 0.88;
      outgoingLight = mix(outgoingLight, chromeCol, chromeMask * chromeRefl);
    }

    // 2. Directional Schlick Fresnel Rim-Light Boost separating dark silhouettes crisply from road/sky
    vec3 rimTint = mix(
      mix(uSkyHorizon, uSkyTop, 0.28),
      vec3(0.84, 0.89, 0.96),
      uStudioMode
    );
    outgoingLight += rimTint * fresPow4 * mix(0.28, 0.40, chromeMask) * smoothstep(-0.30, 0.55, cN.y) * reflTotal;
  }
  // Bentley Mulsanne real body-mesh headlight & taillight pixelated LED optics (zero floating planes!)
  if (uPaintMode > 1.5 && uPaintMode < 2.5) {
    vec3 blp = vCarLocalPos;
    vec3 bln = normalize(vCarLocalNormal);
    float bAbsX = abs(blp.x);
    vec3 bEm = vec3(0.0);

    // Real front dual-headlamp bezels (smooth continuous projector optics & DRL ring)
    if (blp.z > 2.02 && blp.y > 0.44 && blp.y < 0.84 && bAbsX > 0.36 && bAbsX < 0.96 && bln.z > 0.28 && paintMask < 0.40) {
      float outerDx = (bAbsX - 0.66) / 0.18;
      float outerDy = (blp.y - 0.63) / 0.12;
      float r = sqrt(outerDx * outerDx + outerDy * outerDy);
      float projector = exp(-r * r * 1.15);
      float coreHot = exp(-r * r * 2.8);
      float drlRing = smoothstep(0.55, 0.82, r) * (1.0 - smoothstep(0.95, 1.22, r));
      float fBlink = blp.x > 0.0 ? uLedBlinkL : uLedBlinkR;
      float fAmbZone = smoothstep(0.76, 0.85, bAbsX);
      float fAmb = fBlink * uLedBlinkPulse * fAmbZone;
      vec3 headCol = mix(vec3(1.0, 0.95, 0.86), vec3(1.0, 1.0, 1.0), coreHot) * (0.45 + 1.1 * projector + 0.6 * coreHot) * uLedHeadOn * 1.65;
      vec3 flashCol = mix(vec3(0.94, 0.97, 1.0), vec3(1.0, 1.0, 1.0), coreHot) * (0.7 + 1.1 * projector + 0.7 * coreHot) * uLedFlash * 2.85;
      vec3 drlCol = vec3(0.92, 0.96, 1.0) * drlRing * uLedDrl * 0.95;
      vec3 ambCol = vec3(1.0, 0.54, 0.05) * fAmb * 2.85;
      bEm += (headCol + flashCol + drlCol) * (1.0 - fAmb * 0.92) + ambCol;
    }

    // Real rear taillight housings (smooth glossy ruby tail/brake, reverse inner lower, outer amber blinker)
    if (blp.z < -1.96 && bAbsX > 0.34 && bAbsX < 0.95 && blp.y > 0.52 && blp.y < 0.92 && bln.z < -0.20) {
      float tailRedMask = clamp(smoothstep(0.28, 0.62, diffuseColor.r - max(diffuseColor.g, diffuseColor.b) * 1.25), 0.0, 1.0);
      if (tailRedMask > 0.05) {
        float uOut = clamp((bAbsX - 0.52) / 0.36, 0.0, 1.0);
        float vUp = clamp((blp.y - 0.58) / 0.24, 0.0, 1.0);
        float tBlink = blp.x > 0.0 ? uLedBlinkL : uLedBlinkR;
        float turnZ = smoothstep(0.58, 0.74, uOut) * smoothstep(0.18, 0.42, vUp);
        float turnOn = tBlink * uLedBlinkPulse * turnZ;
        float revZ = (1.0 - smoothstep(0.22, 0.42, uOut)) * (1.0 - smoothstep(0.26, 0.48, vUp));
        float revOn = uLedReverse * revZ;
        float hotCore = exp(-pow((vUp - 0.50) / 0.38, 2.0));
        float redMask = (1.0 - clamp(turnOn * 0.94, 0.0, 0.94)) * (1.0 - clamp(revOn * 0.94, 0.0, 0.94));
        vec3 runCol = vec3(0.95, 0.04, 0.015) * (0.55 + 0.5 * hotCore) * uLedTailRun * 0.95;
        vec3 brkCol = mix(vec3(1.0, 0.055, 0.018), vec3(1.0, 0.24, 0.08), hotCore * 0.4) * (0.7 + 0.65 * hotCore) * uLedBrake * 2.55;
        vec3 ambCol = vec3(1.0, 0.50, 0.04) * turnOn * 2.85;
        vec3 revCol = vec3(0.92, 0.96, 1.0) * revOn * 2.4;
        bEm += ((runCol + brkCol) * redMask + ambCol + revCol) * tailRedMask;
      }
    }

    outgoingLight += bEm;
  }
}
#include <opaque_fragment>`
      : `{
  vec3 cN = normalize(vCarWorldNormal);
  if (!gl_FrontFacing) cN = -cN;
  vec3 cV = normalize(vCarToCamWorld);
  vec3 cR = reflect(-cV, cN);
  float cNdotV = max(dot(cN, cV), 0.0);
  float oneMinus = 1.0 - cNdotV;
  float om2 = oneMinus * oneMinus;

  float cFresnel = 0.08 + 0.92 * (om2 * om2);
  vec3 envMirror = sampleCarAnalyticEnv(cR, uStudioMode, uSkyTop, uSkyHorizon, uGroundColor, uSunDir, uSunColor);
  if (uUseLiveEnv > 0.5 && uStudioMode < 0.5) {
    vec3 liveMirror = min(textureCube(uLiveEnvCube, cR, uEnvLod + 0.45).rgb, vec3(2.2));
    envMirror = mix(envMirror, liveMirror * 0.96 + envMirror * 0.30, 0.65);
  }
  envMirror *= uLiveEnvIntensity * uClearcoatStrength * 0.72;
  float sunAlign = max(dot(cR, uSunDir), 0.0);
  vec3 sunGlint = uSunColor * pow(sunAlign, 110.0) * 1.45;

  outgoingLight = mix(outgoingLight, envMirror + sunGlint, clamp(cFresnel * 0.72, 0.14, 0.76));
  diffuseColor.a = clamp(diffuseColor.a + cFresnel * 0.22, 0.0, 0.88);
}
#include <opaque_fragment>`;

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', fragCommon)
      .replace('#include <color_fragment>', fragColor)
      .replace('#include <roughnessmap_fragment>', fragRough)
      .replace('#include <metalnessmap_fragment>', fragMetal)
      .replace('#include <opaque_fragment>', fragReflect);
  };

  mat.needsUpdate = true;
}

const _savedViewport = new THREE.Vector4();
const _savedScissor = new THREE.Vector4();
const _savedClearColor = new THREE.Color();
const _sunVec = new THREE.Vector3();
const _tmpSunCol = new THREE.Color();
const _tmpSkyTop = new THREE.Color();
const _tmpSkyHor = new THREE.Color();
const _tmpGroundCol = new THREE.Color();

/**
 * Manages a real-time 6-face WebGLCubeRenderTarget probe anchored at the player car
 * so its body paint, rims, and windows reflect actual surrounding Roman buildings,
 * arches, floral fences, roads, sky dome, and traffic.
 */
export class CarEnvProbe {
  readonly cubeRT: THREE.WebGLCubeRenderTarget;
  readonly cubeCamera: THREE.CubeCamera;
  private enabled = false;
  private hasCapture = false;
  private frameCounter = 0;
  private activeFace = 0;
  private lastMood: LightingMood | null = null;
  private lastX = 0;
  private lastY = 0;
  private lastZ = 0;
  private faceInterval: number;
  private readonly targets: CarReflectUniforms[] = [];

  constructor(renderer: THREE.WebGLRenderer, readonly isSoftwareGl: boolean) {
    const gl = renderer.getContext();
    const canHalfFloat =
      renderer.capabilities.isWebGL2 &&
      Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));

    const size = 128;
    // Update 1 cube face every N frames after initial full capture so reflections stay live with zero stutter spike
    this.faceInterval = isSoftwareGl ? 12 : 6;

    this.cubeRT = new THREE.WebGLCubeRenderTarget(size, {
      type: canHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      colorSpace: THREE.LinearSRGBColorSpace,
      depthBuffer: true,
    });

    this.cubeCamera = new THREE.CubeCamera(0.7, 240, this.cubeRT);
    this.cubeCamera.renderTarget.texture.colorSpace = THREE.LinearSRGBColorSpace;
  }

  register(uniforms: CarReflectUniforms): void {
    uniforms.uLiveEnvCube.value = this.cubeRT.texture;
    this.targets.push(uniforms);
  }

  setStudioMode(on: boolean): void {
    const v = on ? 1.0 : 0.0;
    for (const u of this.targets) {
      u.uStudioMode.value = v;
    }
  }

  applyMood(mood: LightingMood): void {
    const p = MOOD_PRESETS[mood];
    _sunVec.set(...p.sunDir).normalize();
    _tmpSunCol.set(p.sunColor);
    _tmpSkyTop.set(
      mood === 'sunset' ? '#2c4c7e' : mood === 'morning' ? '#1e6ae0' : mood === 'noon' ? '#3e84db' : '#000000'
    );
    _tmpSkyHor.set(
      mood === 'sunset' ? '#ffd28e' : mood === 'morning' ? '#d9eeff' : mood === 'noon' ? '#e4f2ff' : '#000000'
    );
    _tmpGroundCol.set(
      mood === 'sunset' ? '#3c302b' : mood === 'morning' ? '#524f4d' : mood === 'noon' ? '#59544e' : '#0e0d0c'
    );
    const intensity = mood === 'night' ? 1.12 : mood === 'morning' ? 1.02 : mood === 'noon' ? 1.06 : 1.18;

    for (const u of this.targets) {
      u.uSunDir.value.copy(_sunVec);
      u.uSunColor.value.copy(_tmpSunCol);
      u.uSkyTop.value.copy(_tmpSkyTop);
      u.uSkyHorizon.value.copy(_tmpSkyHor);
      u.uGroundColor.value.copy(_tmpGroundCol);
      u.uLiveEnvIntensity.value = intensity;
    }
    this.invalidate();
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) {
      for (const u of this.targets) {
        u.uUseLiveEnv.value = 0.0;
      }
    } else {
      this.invalidate();
    }
  }

  setFaceInterval(frames: number): void {
    this.faceInterval = Math.max(1, Math.round(frames));
  }

  invalidate(): void {
    this.hasCapture = false;
    this.activeFace = 0;
  }

  update(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    carX: number,
    carY: number,
    carZ: number,
    mood: LightingMood,
    skyDome: SkyDome,
    elapsed: number,
    restoreCamPos: [number, number, number],
    hiddenObj: THREE.Object3D | null,
    restoreOcclusion?: () => void,
    disableOcclusion?: () => void,
    force = false
  ): void {
    if (!this.enabled) return;
    this.frameCounter++;
    const fullCapture = force || !this.hasCapture || this.lastMood !== mood;
    const stepOneFace = !fullCapture && this.frameCounter >= this.faceInterval;

    if (!fullCapture && !stepOneFace) return;

    this.frameCounter = 0;
    this.lastMood = mood;
    if (fullCapture) {
      this.hasCapture = true;
      this.activeFace = 0;
      this.lastX = carX;
      this.lastY = carY;
      this.lastZ = carZ;
    } else if (this.activeFace === 0) {
      // Start each six-face cycle at the car's current position. Keep that
      // origin fixed until all faces are refreshed to prevent reflection wobble.
      this.lastX = carX;
      this.lastY = carY;
      this.lastZ = carZ;
    }

    const probeX = this.lastX;
    const probeY = this.lastY;
    const probeZ = this.lastZ;

    const prevTarget = renderer.getRenderTarget();
    const prevScissorTest = renderer.getScissorTest();
    const prevAutoClear = renderer.autoClear;
    const prevShadowNeeds = renderer.shadowMap.needsUpdate;
    const prevShadowAuto = renderer.shadowMap.autoUpdate;
    renderer.getViewport(_savedViewport);
    renderer.getScissor(_savedScissor);
    renderer.getClearColor(_savedClearColor);
    const prevClearAlpha = renderer.getClearAlpha();

    const prevVis = hiddenObj ? hiddenObj.visible : false;
    if (hiddenObj) hiddenObj.visible = false;
    disableOcclusion?.();

    const prevSkyVis = skyDome.mesh.visible;
    skyDome.mesh.visible = true;
    skyDome.update(elapsed, probeX, probeZ);

    renderer.setScissorTest(false);
    renderer.autoClear = true;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = false;
    if (scene.fog) renderer.setClearColor((scene.fog as THREE.FogExp2).color, 1);
    else renderer.setClearColor(0x181c24, 1);

    this.cubeCamera.position.set(probeX, probeY, probeZ);
    if (fullCapture) {
      this.cubeCamera.update(renderer, scene);
    } else {
      // Render a single cube face per cycle and rebuild mipmaps once all 6 faces complete
      const face = this.activeFace;
      const faceCam = this.cubeCamera.children[face] as THREE.PerspectiveCamera | undefined;
      if (faceCam) {
        this.cubeCamera.updateMatrixWorld();
        const prevMip = this.cubeRT.texture.generateMipmaps;
        this.cubeRT.texture.generateMipmaps = face === 5;
        renderer.setRenderTarget(this.cubeRT, face);
        renderer.clear();
        renderer.render(scene, faceCam);
        this.cubeRT.texture.generateMipmaps = prevMip;
      }
      this.activeFace = (face + 1) % 6;
    }

    if (hiddenObj) hiddenObj.visible = prevVis;
    skyDome.mesh.visible = prevSkyVis;
    skyDome.update(elapsed, restoreCamPos[0], restoreCamPos[2]);
    restoreOcclusion?.();

    renderer.setRenderTarget(prevTarget);
    renderer.setViewport(_savedViewport);
    renderer.setScissor(_savedScissor);
    renderer.setScissorTest(prevScissorTest);
    renderer.setClearColor(_savedClearColor, prevClearAlpha);
    renderer.autoClear = prevAutoClear;
    renderer.shadowMap.autoUpdate = prevShadowAuto;
    renderer.shadowMap.needsUpdate = prevShadowNeeds;

    for (const u of this.targets) {
      u.uLiveEnvCube.value = this.cubeRT.texture;
      u.uUseLiveEnv.value = 1.0;
    }
  }

  dispose(): void {
    this.cubeRT.dispose();
  }
}
