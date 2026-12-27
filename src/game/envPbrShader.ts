import * as THREE from 'three';
import { LightingMood } from './pbrMaps';
import { MOOD_PRESETS } from './sky';

export interface EnvGlobalUniforms {
  uSunDir: { value: THREE.Vector3 };
  uBounceColor: { value: THREE.Color };
  uSkyTintColor: { value: THREE.Color };
  uBounceIntensity: { value: number };
  uHazeColor: { value: THREE.Color };
  uHazeSunColor: { value: THREE.Color };
  uHazeSunDir: { value: THREE.Vector3 };
  uHazeDensity: { value: number };
  uHazeBaseY: { value: number };
  uHazeHeightFalloff: { value: number };
  uHazeSunStrength: { value: number };
  uPomActive: { value: number };
  uNightMix: { value: number };
}

export interface SightlineOcclusionConfig {
  uniforms: {
    uOccActive: { value: number };
    uOccCamPos: { value: THREE.Vector3 };
    uOccTargetPos: { value: THREE.Vector3 };
  };
  radiusCam: number;
  radiusCar: number;
  tMax: number;
}

export interface EnvPbrOptions {
  /** Unique shader program cache key suffix so Three.js compiles cleanly per variant */
  cacheTag: string;
  /** Optional grayscale height/displacement texture (white = raised, black = recessed) */
  heightMap?: THREE.Texture | null;
  /** Enable 12-step tangent-space Parallax Occlusion Mapping + directional self-shadowing */
  enablePom?: boolean;
  /** POM UV depth scale (typical facade: 0.024..0.036) */
  pomScale?: number;
  /** Whether UVs wrap (tiled walls/roads) vs clamp (single facade textures) */
  wrapUv?: boolean;
  /** Minimum/maximum procedural roughness range blended from height/grime */
  procRoughMin?: number;
  procRoughMax?: number;
  /** Blend factor toward procedural roughness [0..1] */
  procRoughBlend?: number;
  /** Crevice / cavity AO darkening strength from height map [0..0.7] */
  cavityStrength?: number;
  /** Warm ground-bounce / sky-fill multiplier */
  bounceScale?: number;
  /** Optional luminance clamp ceiling (default 0.75 per physical diffuse limit) */
  albedoMaxLuma?: number;
  /** Optional camera-to-car sightline cutout (buildings & roofs) */
  occlusion?: SightlineOcclusionConfig;
  /** If true, also shift emissiveMap UVs with POM so glowing windows align cleanly */
  shiftEmissiveUv?: boolean;
  /** If true, disables grid macro-noise banding and applies fine isotropic asphalt micro-grain on dark roadbed pixels */
  flatAsphalt?: boolean;
}

/**
 * Shared global environment uniforms updated whenever the lighting mood changes
 * (sunset / noon / night). Referenced by all upgraded building, roof, plaza,
 * road, divider, and perimeter wall materials for zero per-frame allocations.
 */
export function createEnvGlobalUniforms(initialMood: LightingMood): EnvGlobalUniforms {
  const u: EnvGlobalUniforms = {
    uSunDir: { value: new THREE.Vector3(-0.6, 0.45, -0.5).normalize() },
    uBounceColor: { value: new THREE.Color('#a85d38') },
    uSkyTintColor: { value: new THREE.Color('#5b88c4') },
    uBounceIntensity: { value: 0.42 },
    uHazeColor: { value: new THREE.Color('#df9f74') },
    uHazeSunColor: { value: new THREE.Color('#ffd285') },
    uHazeSunDir: { value: new THREE.Vector3(-0.6, 0.45, -0.5).normalize() },
    uHazeDensity: { value: 0.0046 },
    uHazeBaseY: { value: 0.0 },
    uHazeHeightFalloff: { value: 0.055 },
    uHazeSunStrength: { value: 0.72 },
    uPomActive: { value: 1.0 },
    uNightMix: { value: 0.0 },
  };
  applyEnvGlobalMood(u, initialMood);
  return u;
}

export function applyEnvGlobalMood(u: EnvGlobalUniforms, mood: LightingMood): void {
  const p = MOOD_PRESETS[mood];
  u.uSunDir.value.set(...p.sunDir).normalize();
  u.uHazeSunDir.value.copy(u.uSunDir.value);

  if (mood === 'sunset') {
    u.uBounceColor.value.set('#b45e36'); // Rich warm terracotta street bounce
    u.uSkyTintColor.value.set('#6392cf'); // Cool coastal blue sky fill
    u.uBounceIntensity.value = 0.42;
    u.uHazeColor.value.set('#e6a273'); // Warm golden-peach horizon haze
    u.uHazeSunColor.value.set('#ffd480'); // Bright amber Mie sun scatter
    u.uHazeDensity.value = 0.0044;
    u.uHazeBaseY.value = 0.0;
    u.uHazeHeightFalloff.value = 0.055;
    u.uHazeSunStrength.value = 0.74;
  } else if (mood === 'morning') {
    u.uBounceColor.value.set('#524f4d'); // Neutral warm concrete gray vec3(0.32, 0.31, 0.30)
    u.uSkyTintColor.value.set('#73adff'); // Clean cerulean/azure sky vec3(0.45, 0.68, 1.0)
    u.uBounceIntensity.value = 0.28;
    u.uHazeColor.value.set('#d9eeff');
    u.uHazeSunColor.value.set('#fff5e6');
    u.uHazeDensity.value = 0.0; // Zero haze for crisp 8:30 AM daylight visibility
    u.uHazeBaseY.value = 0.0;
    u.uHazeHeightFalloff.value = 0.05;
    u.uHazeSunStrength.value = 0.0;
  } else if (mood === 'noon') {
    u.uBounceColor.value.set('#75685d'); // Subtle natural spring concrete/stone bounce
    u.uSkyTintColor.value.set('#8fc2f5'); // Fresh spring blue sky fill
    u.uBounceIntensity.value = 0.28;
    u.uHazeColor.value.set('#e2f1ff');
    u.uHazeSunColor.value.set('#fff7ea');
    u.uHazeDensity.value = 0.00025; // Crystal clear visibility without milky white fog
    u.uHazeBaseY.value = 0.0;
    u.uHazeHeightFalloff.value = 0.05;
    u.uHazeSunStrength.value = 0.06;
  } else {
    u.uBounceColor.value.set('#362c22'); // Subtle warm architectural wall bounce
    u.uSkyTintColor.value.set('#0c0c0e'); // Pure dark night sky fill
    u.uBounceIntensity.value = 0.22;
    u.uHazeColor.value.set('#000000');
    u.uHazeSunColor.value.set('#000000');
    u.uHazeDensity.value = 0.0108;
    u.uHazeBaseY.value = 0.0;
    u.uHazeHeightFalloff.value = 0.018;
    u.uHazeSunStrength.value = 0.0;
    u.uPomActive.value = 0.0;
    u.uNightMix.value = 1.0;
  }
  if (mood !== 'night') {
    u.uPomActive.value = 1.0;
    u.uNightMix.value = 0.0;
  }
}

/**
 * Ensures any color texture assigned to a material is flagged SRGBColorSpace so
 * WebGL decodes sRGB -> linear once with zero double-gamma correction.
 */
export function ensureLinearColorPipeline(mat: THREE.MeshStandardMaterial): void {
  if (mat.map && mat.map.colorSpace !== THREE.SRGBColorSpace) {
    mat.map.colorSpace = THREE.SRGBColorSpace;
    mat.map.needsUpdate = true;
  }
  if (mat.emissiveMap && mat.emissiveMap.colorSpace !== THREE.SRGBColorSpace) {
    mat.emissiveMap.colorSpace = THREE.SRGBColorSpace;
    mat.emissiveMap.needsUpdate = true;
  }
  if (mat.normalMap) {
    mat.normalMap.colorSpace = THREE.NoColorSpace;
  }
  if (mat.roughnessMap) {
    mat.roughnessMap.colorSpace = THREE.NoColorSpace;
  }
  if (mat.aoMap) {
    mat.aoMap.colorSpace = THREE.NoColorSpace;
  }
}

/**
 * Upgrades a MeshStandardMaterial via onBeforeCompile to the cinematic GTA 6
 * environment PBR pipeline:
 *  1. Linear-space albedo clamping (0.03..0.75 luminance) preventing sunlit washout
 *  2. Procedural roughness variation (mix(0.65, 0.95, grimeMask)) & crevice cavity AO
 *  3. 12-step tangent-space Parallax Occlusion Mapping (POM) + directional self-shadowing
 *  4. Warm saturated hemisphere ground-bounce / cool sky fill (color bleed)
 *  5. Exponential distance + height-based atmospheric haze with golden-hour sun scattering
 *  6. Optional 4x4 Bayer camera-to-car sightline cutout merged cleanly into the same shader
 */
export function attachEnvPbrShader(
  mat: THREE.MeshStandardMaterial,
  globals: EnvGlobalUniforms,
  opts: EnvPbrOptions
): void {
  ensureLinearColorPipeline(mat);

  const hasHeight = Boolean(opts.heightMap);
  const usePom = Boolean(opts.enablePom && opts.heightMap);
  const pomScale = opts.pomScale ?? 0.028;
  const wrapUv = Boolean(opts.wrapUv);
  const procRoughMin = opts.procRoughMin ?? 0.65;
  const procRoughMax = opts.procRoughMax ?? 0.95;
  const procRoughBlend = opts.procRoughBlend ?? 0.72;
  const cavityStrength = opts.cavityStrength ?? 0.48;
  const bounceScale = opts.bounceScale ?? 1.0;
  const albedoMaxLuma = opts.albedoMaxLuma ?? 0.75;
  const occ = opts.occlusion;
  const flatAsphalt = Boolean(opts.flatAsphalt);

  const key = `gta6-env-pbr-v2-${opts.cacheTag}-${usePom ? 'pom' : 'nopom'}-${occ ? 'occ' : 'noocc'}-${flatAsphalt ? 'asph' : 'std'}`;
  mat.customProgramCacheKey = () => key;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = globals.uSunDir;
    shader.uniforms.uBounceColor = globals.uBounceColor;
    shader.uniforms.uSkyTintColor = globals.uSkyTintColor;
    shader.uniforms.uBounceIntensity = globals.uBounceIntensity;
    shader.uniforms.uHazeColor = globals.uHazeColor;
    shader.uniforms.uHazeSunColor = globals.uHazeSunColor;
    shader.uniforms.uHazeSunDir = globals.uHazeSunDir;
    shader.uniforms.uHazeDensity = globals.uHazeDensity;
    shader.uniforms.uHazeBaseY = globals.uHazeBaseY;
    shader.uniforms.uHazeHeightFalloff = globals.uHazeHeightFalloff;
    shader.uniforms.uHazeSunStrength = globals.uHazeSunStrength;
    shader.uniforms.uPomActive = globals.uPomActive;
    shader.uniforms.uNightMix = globals.uNightMix;

    if (hasHeight) {
      shader.uniforms.uHeightMap = { value: opts.heightMap };
    }
    shader.uniforms.uPomScale = { value: pomScale };
    shader.uniforms.uProcRoughMin = { value: procRoughMin };
    shader.uniforms.uProcRoughMax = { value: procRoughMax };
    shader.uniforms.uProcRoughBlend = { value: procRoughBlend };
    shader.uniforms.uCavityStrength = { value: cavityStrength };
    shader.uniforms.uBounceScale = { value: bounceScale };
    shader.uniforms.uAlbedoMaxLuma = { value: albedoMaxLuma };

    if (occ) {
      shader.uniforms.uOccActive = occ.uniforms.uOccActive;
      shader.uniforms.uOccCamPos = occ.uniforms.uOccCamPos;
      shader.uniforms.uOccTargetPos = occ.uniforms.uOccTargetPos;
    }

    // ---- Vertex Shader: pass world position & world normal ----
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vEnvWorldPos;
varying vec3 vEnvWorldNormal;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 envWp = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  envWp = instanceMatrix * envWp;
#endif
envWp = modelMatrix * envWp;
vEnvWorldPos = envWp.xyz;
mat3 envNormMat = mat3( modelMatrix );
#ifdef USE_INSTANCING
  envNormMat = envNormMat * mat3( instanceMatrix );
#endif
vEnvWorldNormal = normalize( envNormMat * objectNormal );`
      );

    // ---- Fragment Shader Declarations ----
    const fragDecls = `
#include <common>
uniform vec3 uSunDir;
uniform vec3 uBounceColor;
uniform vec3 uSkyTintColor;
uniform float uBounceIntensity;
uniform vec3 uHazeColor;
uniform vec3 uHazeSunColor;
uniform vec3 uHazeSunDir;
uniform float uHazeDensity;
uniform float uHazeBaseY;
uniform float uHazeHeightFalloff;
uniform float uHazeSunStrength;
uniform float uPomActive;
uniform float uNightMix;
${hasHeight ? 'uniform sampler2D uHeightMap;' : ''}
uniform float uPomScale;
uniform float uProcRoughMin;
uniform float uProcRoughMax;
uniform float uProcRoughBlend;
uniform float uCavityStrength;
uniform float uBounceScale;
uniform float uAlbedoMaxLuma;
varying vec3 vEnvWorldPos;
varying vec3 vEnvWorldNormal;
${
  occ
    ? `uniform float uOccActive;
uniform vec3 uOccCamPos;
uniform vec3 uOccTargetPos;`
    : ''
}

vec2 envWrapUv( vec2 u ) {
  ${wrapUv ? 'return fract( u );' : 'return clamp( u, vec2( 0.002 ), vec2( 0.998 ) );'}
}

// Builds orthonormal world-space TBN frame from screen-space derivatives (no tangent attribute needed)
void envComputeTbn( vec3 wp, vec2 uv, vec3 nW, out vec3 T, out vec3 B ) {
  vec3 dp1 = dFdx( wp );
  vec3 dp2 = dFdy( wp );
  vec2 duv1 = dFdx( uv );
  vec2 duv2 = dFdy( uv );
  float det = duv1.x * duv2.y - duv1.y * duv2.x;
  float invDet = abs( det ) > 1e-8 ? 1.0 / det : 0.0;
  vec3 tRaw = ( dp1 * duv2.y - dp2 * duv1.y ) * invDet;
  vec3 bRaw = ( dp2 * duv1.x - dp1 * duv2.x ) * invDet;
  // Gram-Schmidt orthogonalize against geometric normal
  vec3 tOrtho = tRaw - nW * dot( nW, tRaw );
  float tLen = length( tOrtho );
  T = tLen > 1e-5 ? tOrtho / tLen : normalize( abs( nW.y ) < 0.9 ? cross( vec3( 0.0, 1.0, 0.0 ), nW ) : cross( vec3( 1.0, 0.0, 0.0 ), nW ) );
  vec3 bCross = cross( nW, T );
  B = dot( bCross, bRaw ) < 0.0 ? -bCross : bCross;
}
${
  flatAsphalt
    ? `float envAsphHash( vec2 p ) {
  vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
  p3 += dot( p3, p3.yzx + 33.33 );
  return fract( ( p3.x + p3.y ) * p3.z );
}
float envAsphNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  float a = envAsphHash( i );
  float b = envAsphHash( i + vec2( 1.0, 0.0 ) );
  float c = envAsphHash( i + vec2( 0.0, 1.0 ) );
  float d = envAsphHash( i + vec2( 1.0, 1.0 ) );
  return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
}`
    : ''
}
`;

    let frag = shader.fragmentShader.replace('#include <common>', fragDecls);

    // ---- Optional Sightline Occlusion (merged cleanly inside clipping_planes_fragment) ----
    if (occ) {
      frag = frag.replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
if ( uOccActive > 0.5 ) {
  vec3 occSeg = uOccTargetPos - uOccCamPos;
  float occLen2 = max( dot( occSeg, occSeg ), 0.001 );
  float occT = dot( vEnvWorldPos - uOccCamPos, occSeg ) / occLen2;
  if ( occT > -0.05 && occT < ${occ.tMax.toFixed(3)} ) {
    float occTc = clamp( occT, 0.0, 1.0 );
    vec3 occClosest = uOccCamPos + occSeg * occTc;
    float occDist = length( vEnvWorldPos - occClosest );
    float occRadius = mix( ${occ.radiusCam.toFixed(3)}, ${occ.radiusCar.toFixed(3)}, occTc );
    float occClear = smoothstep( occRadius * 0.50, occRadius, occDist );
    float occBx = floor( mod( gl_FragCoord.x, 4.0 ) );
    float occBy = floor( mod( gl_FragCoord.y, 4.0 ) );
    float occBi = occBy * 4.0 + occBx;
    float occBayer = ( occBi < 0.5 ) ? 0.0625 :
      ( occBi < 1.5 ) ? 0.5625 :
      ( occBi < 2.5 ) ? 0.1875 :
      ( occBi < 3.5 ) ? 0.6875 :
      ( occBi < 4.5 ) ? 0.8125 :
      ( occBi < 5.5 ) ? 0.3125 :
      ( occBi < 6.5 ) ? 0.9375 :
      ( occBi < 7.5 ) ? 0.4375 :
      ( occBi < 8.5 ) ? 0.2500 :
      ( occBi < 9.5 ) ? 0.7500 :
      ( occBi < 10.5 ) ? 0.1250 :
      ( occBi < 11.5 ) ? 0.6250 :
      ( occBi < 12.5 ) ? 1.0000 :
      ( occBi < 13.5 ) ? 0.5000 :
      ( occBi < 14.5 ) ? 0.8750 : 0.3750;
    if ( occClear < occBayer ) discard;
  }
}`
      );
    }

    // ---- 1. POM + Albedo Linear-Space Clamp inside #include <map_fragment> ----
    const pomAndAlbedoBlock = `
vec3 envNrmW = normalize( vEnvWorldNormal );
vec3 envToCam = cameraPosition - vEnvWorldPos;
float envCamDist = length( envToCam );
vec3 envViewW = envToCam / max( envCamDist, 1e-4 );
vec2 envUv = vec2( 0.0 );
#ifdef USE_MAP
  envUv = vMapUv;
#endif
float envPomHeight = 0.5;
float envPomShadow = 1.0;
${
  usePom
    ? `
#ifdef USE_MAP
float envPomFade = smoothstep( 54.0, 14.0, envCamDist ) * uPomScale * uPomActive;
if ( envPomFade > 0.002 ) {
  vec3 envT, envB;
  envComputeTbn( vEnvWorldPos, vMapUv, envNrmW, envT, envB );
  vec3 envViewTS = vec3( dot( envViewW, envT ), dot( envViewW, envB ), max( abs( dot( envViewW, envNrmW ) ), 0.24 ) );
  vec2 envParallaxDir = ( envViewTS.xy / envViewTS.z ) * envPomFade;
  // 8-step adaptive Parallax Occlusion Mapping with linear depth intersection
  const int POM_STEPS = 8;
  float layerDepth = 1.0 / float( POM_STEPS );
  vec2 dUv = envParallaxDir * layerDepth;
  vec2 curUv = envUv;
  float curLayer = 0.0;
  float curDepth = 1.0 - texture2D( uHeightMap, envWrapUv( curUv ) ).r;
  vec2 hitUv = curUv;
  float prevLayer = 0.0;
  float prevDepth = curDepth;
  for ( int i = 0; i < POM_STEPS; i++ ) {
    if ( curLayer >= curDepth ) {
      hitUv = curUv;
      break;
    }
    prevLayer = curLayer;
    prevDepth = curDepth;
    curUv -= dUv;
    curLayer += layerDepth;
    curDepth = 1.0 - texture2D( uHeightMap, envWrapUv( curUv ) ).r;
    hitUv = curUv;
  }
  vec2 pUv = hitUv + dUv;
  float afterD = curDepth - curLayer;
  float beforeD = prevDepth - prevLayer;
  float weight = clamp( afterD / ( afterD - beforeD + 1e-4 ), 0.0, 1.0 );
  envUv = envWrapUv( mix( hitUv, pUv, weight ) );
  envPomHeight = texture2D( uHeightMap, envUv ).r;

  // Directional POM self-shadowing within close view (3-tap ray march toward sun)
  if ( envCamDist < 38.0 ) {
    vec3 envSunTS = vec3( dot( uSunDir, envT ), dot( uSunDir, envB ), dot( uSunDir, envNrmW ) );
    if ( envSunTS.z > 0.08 ) {
      vec2 shStep = ( envSunTS.xy / max( envSunTS.z, 0.26 ) ) * ( envPomFade * 0.26 );
      float shMaxOcc = 0.0;
      float baseDepth = 1.0 - envPomHeight;
      for ( int s = 1; s <= 3; s++ ) {
        float sf = float( s ) * 0.333;
        float rayD = baseDepth * ( 1.0 - sf );
        float sampleD = 1.0 - texture2D( uHeightMap, envWrapUv( envUv + shStep * sf ) ).r;
        shMaxOcc = max( shMaxOcc, ( rayD - sampleD ) * ( 1.0 - sf * 0.6 ) );
      }
      envPomShadow = clamp( 1.0 - shMaxOcc * 2.15, 0.44, 1.0 );
    }
  }
} else {
  envPomHeight = texture2D( uHeightMap, envWrapUv( envUv ) ).r;
}
#endif
`
    : hasHeight
    ? `#ifdef USE_MAP
  envPomHeight = texture2D( uHeightMap, envWrapUv( envUv ) ).r;
#endif`
    : ''
}
float envOrigLuma = 0.5;
#ifdef USE_MAP
  vec4 sampledDiffuseColor = texture2D( map, envUv );
  #ifdef DECODE_VIDEO_TEXTURE
    sampledDiffuseColor = sRGBTransferEOTF( sampledDiffuseColor );
  #endif
  // Note: Three.js SRGBColorSpace textures are decoded to linear automatically on sample (zero double-gamma).
  vec3 envLin = max( sampledDiffuseColor.rgb, vec3( 0.0 ) );
  envOrigLuma = dot( envLin, vec3( 0.2126, 0.7152, 0.0722 ) );
  // Clamp diffuse reflectance into realistic physical range [0.03, uAlbedoMaxLuma] (default 0.75)
  float envTargetLuma = max( envOrigLuma, 0.03 );
  if ( envTargetLuma > uAlbedoMaxLuma ) {
    envTargetLuma = uAlbedoMaxLuma - 0.035 * ( 1.0 - exp( -( envTargetLuma - uAlbedoMaxLuma ) * 2.4 ) );
  }
  vec3 envClamped = envLin * ( envTargetLuma / max( envOrigLuma, 1e-4 ) );
  // Gently retain natural chroma when pulling blown-out whites down under sunlight
  float envChromaKeep = smoothstep( uAlbedoMaxLuma * 0.75, 1.1, envOrigLuma );
  envClamped = mix( envClamped, clamp( mix( vec3( envTargetLuma ), envClamped, 1.16 ), vec3( 0.0 ), vec3( 0.9 ) ), envChromaKeep * 0.55 );
  diffuseColor.rgb *= clamp( envClamped, vec3( 0.015 ), vec3( 0.85 ) );
  diffuseColor.a *= sampledDiffuseColor.a;
#endif
`;

    frag = frag.replace('#include <map_fragment>', pomAndAlbedoBlock);

    // Shift normal, AO, and optional emissive UVs to match POM offset
    if (usePom) {
      frag = frag.replace(
        '#include <normal_fragment_maps>',
        `#ifdef USE_NORMALMAP_OBJECTSPACE
  normal = texture2D( normalMap, envUv ).xyz * 2.0 - 1.0;
  #ifdef FLIP_SIDED
    normal = - normal;
  #endif
  #ifdef DOUBLE_SIDED
    normal = normal * faceDirection;
  #endif
  normal = normalize( normalMatrix * normal );
#elif defined( USE_NORMALMAP_TANGENTSPACE )
  vec3 mapN = texture2D( normalMap, envUv ).xyz * 2.0 - 1.0;
  mapN.xy *= normalScale;
  normal = normalize( tbn * mapN );
#elif defined( USE_BUMPMAP )
  normal = perturbNormalArb( - vViewPosition, normal, dHdxy_fwd(), faceDirection );
#endif`
      );
      frag = frag.replace(
        '#include <aomap_fragment>',
        `#ifdef USE_AOMAP
  float ambientOcclusion = ( texture2D( aoMap, envUv ).r - 1.0 ) * aoMapIntensity + 1.0;
  reflectedLight.indirectDiffuse *= ambientOcclusion;
  #if defined( USE_CLEARCOAT )
    clearcoatSpecularIndirect *= ambientOcclusion;
  #endif
  #if defined( USE_ENVMAP ) && defined( STANDARD )
    float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
    reflectedLight.indirectSpecular *= computeSpecularOcclusion( dotNV, ambientOcclusion, material.roughness );
  #endif
#endif`
      );
      if (opts.shiftEmissiveUv) {
        frag = frag.replace(
          '#include <emissivemap_fragment>',
          `#ifdef USE_EMISSIVEMAP
  vec4 emissiveColor = texture2D( emissiveMap, envUv );
  totalEmissiveRadiance *= emissiveColor.rgb;
#endif`
        );
      }
    }

    // ---- 2. Procedural Roughness Variation + Driven Asphalt Tire-Wear Polish ----
    const roughUvExpr = usePom ? 'envUv' : 'vRoughnessMapUv';
    const heightExpr = hasHeight ? 'envPomHeight' : 'clamp( envOrigLuma * 1.15, 0.0, 1.0 )';
    const roughBlock = flatAsphalt
      ? `float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
  vec4 texelRoughness = texture2D( roughnessMap, ${roughUvExpr} );
  roughnessFactor *= texelRoughness.g;
#endif
float envAsphFade = 1.0 - smoothstep( 18.0, 86.0, envCamDist );
float envAsphMask = ( 1.0 - smoothstep( 0.14, 0.36, envOrigLuma ) ) * smoothstep( 0.65, 0.96, envNrmW.y );
float envAsphFine = 0.5;
float envAsphMed = 0.5;
float envAsphRoughMod = 0.0;
if ( envAsphMask > 0.02 && ( envAsphFade > 0.005 || uNightMix > 0.01 ) ) {
  envAsphFine = envAsphHash( vEnvWorldPos.xz * 19.5 );
  envAsphMed = envAsphNoise( vEnvWorldPos.xz * 6.8 + vec2( 13.7, 7.1 ) );
  float envAsphGrain = ( envAsphFine * 0.62 + envAsphMed * 0.38 ) - 0.5;
  diffuseColor.rgb *= 1.0 + envAsphGrain * 0.22 * envAsphMask * envAsphFade;
  envAsphRoughMod = envAsphGrain * 0.08 * envAsphMask * envAsphFade;
}
// Driven lane tire-track polish gives roads tangible GTA 6 depth in sunlight & streetlamp glare
vec2 laneMod = abs( mod( vEnvWorldPos.xz + 70.0, 140.0 ) - 70.0 );
float trackNS = exp( -pow( abs( laneMod.x - 2.6 ) * 1.1, 2.0 ) ) + exp( -pow( abs( laneMod.x - 5.4 ) * 1.1, 2.0 ) );
float trackEW = exp( -pow( abs( laneMod.y - 2.6 ) * 1.1, 2.0 ) ) + exp( -pow( abs( laneMod.y - 5.4 ) * 1.1, 2.0 ) );
float tireTrack = clamp( max( trackNS, trackEW ), 0.0, 1.0 ) * envAsphMask;
float envHeightForRough = ${heightExpr};
float envGrimeMask = clamp( ( 1.0 - envHeightForRough ) * 0.50 + ( 1.0 - clamp( envOrigLuma, 0.0, 1.0 ) ) * 0.35, 0.0, 1.0 );
float envProcRough = mix( uProcRoughMin, uProcRoughMax, envGrimeMask );
roughnessFactor = clamp( mix( roughnessFactor, envProcRough, uProcRoughBlend ) + envAsphRoughMod - tireTrack * 0.11, 0.68, 0.98 );`
      : `float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
  vec4 texelRoughness = texture2D( roughnessMap, ${roughUvExpr} );
  roughnessFactor *= texelRoughness.g;
#endif
float envHeightForRough = ${heightExpr};
float envMacroNoise = fract( sin( dot( floor( vEnvWorldPos.xz * 0.55 + vEnvWorldPos.y * 0.45 ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
float envGrimeMask = clamp( ( 1.0 - envHeightForRough ) * 0.62 + ( 1.0 - clamp( envOrigLuma, 0.0, 1.0 ) ) * 0.28 + envMacroNoise * 0.14, 0.0, 1.0 );
float envProcRough = mix( uProcRoughMin, uProcRoughMax, envGrimeMask );
roughnessFactor = clamp( mix( roughnessFactor, envProcRough, uProcRoughBlend ), 0.35, 0.98 );`;
    frag = frag.replace('#include <roughnessmap_fragment>', roughBlock);

    // ---- 3. Cavity Micro-Shadowing + POM Self-Shadow + Ground-Bounce + Fast Night City Lamps ----
    frag = frag.replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
float envCavityH = ${heightExpr};
float envCavityAo = mix( 1.0 - uCavityStrength, 1.0, smoothstep( 0.0, 0.4, envCavityH ) );
reflectedLight.directDiffuse *= envCavityAo * envPomShadow;
reflectedLight.indirectDiffuse *= envCavityAo;
reflectedLight.directSpecular *= ${flatAsphalt ? '0.32' : 'mix( 0.5, 1.0, envCavityAo )'} * mix( 0.55, 1.0, envPomShadow );
${flatAsphalt ? 'reflectedLight.indirectSpecular *= 0.46;' : ''}
// Warm saturated hemisphere ground-bounce / cool sky fill (color bleed into shadow walls)
float envHemiT = clamp( envNrmW.y * 0.5 + 0.5, 0.0, 1.0 );
vec3 envBounceTerm = mix( uBounceColor, uSkyTintColor, envHemiT );
reflectedLight.indirectDiffuse += diffuseColor.rgb * envBounceTerm * ( uBounceIntensity * uBounceScale ) * envCavityAo;
// Infinite GPU Night City Illumination with 28m fast radius early-out
if ( uNightMix > 0.01 ) {
  vec2 nLocal = mod( vEnvWorldPos.xz + 70.0, 140.0 ) - 70.0;
  float nsStep = clamp( floor( ( abs( nLocal.y ) + 14.0 ) / 28.0 ), 1.0, 2.0 ) * 28.0;
  vec3 nsBulb = vec3( nLocal.x < 0.0 ? -7.311 : 7.311, 8.105, ( nLocal.y < 0.0 ? -1.0 : 1.0 ) * nsStep );
  float ewStep = clamp( floor( ( abs( nLocal.x ) + 14.0 ) / 28.0 ), 1.0, 2.0 ) * 28.0;
  vec3 ewBulb = vec3( ( nLocal.x < 0.0 ? -1.0 : 1.0 ) * ewStep, 8.105, nLocal.y < 0.0 ? -7.311 : 7.311 );
  vec3 fragLocal = vec3( nLocal.x, vEnvWorldPos.y, nLocal.y );
  vec3 dNs = nsBulb - fragLocal;
  vec3 dEw = ewBulb - fragLocal;
  float dist2Ns = dot( dNs, dNs );
  float dist2Ew = dot( dEw, dEw );
  float d2 = min( dist2Ns, dist2Ew );
  if ( d2 < 784.0 ) {
    vec3 lVec = dist2Ns < dist2Ew ? dNs : dEw;
    float d = sqrt( d2 );
    vec3 lDir = lVec / max( d, 0.001 );
    float atten = smoothstep( 28.0, 3.5, d ) / ( 1.0 + d2 * 0.0085 );
    float nDotL = clamp( dot( envNrmW, lDir ) * 0.72 + 0.28, 0.0, 1.0 );
    vec3 sodiumCol = vec3( 1.0, 0.73, 0.42 );
    reflectedLight.indirectDiffuse += diffuseColor.rgb * sodiumCol * ( atten * nDotL * 0.54 * uNightMix );
    ${
      flatAsphalt
        ? `vec3 dampHalf = normalize( lDir + envViewW );
    float dampSpec = pow( max( dot( envNrmW, dampHalf ), 0.0 ), mix( 18.0, 56.0, envAsphFine ) );
    float dampPatch = ( smoothstep( 0.36, 0.76, envAsphMed ) * ( 1.0 - smoothstep( 18.0, 82.0, envCamDist ) ) ) + tireTrack * 0.55;
    reflectedLight.indirectSpecular += sodiumCol * dampSpec * atten * ( 0.10 + dampPatch * 0.26 ) * uNightMix;`
        : ''
    }
  }
}`
    );

    // ---- 4. Height-Based Atmospheric Haze with Golden-Hour Sun Scattering ----
    frag = frag.replace(
      '#include <fog_fragment>',
      `#ifdef USE_FOG
  if ( uHazeDensity > 0.0001 ) {
    float envHeightAtten = exp( -max( vEnvWorldPos.y - uHazeBaseY, 0.0 ) * uHazeHeightFalloff );
    float envFogAmt = 1.0 - exp( -envCamDist * uHazeDensity * mix( 0.30, 1.0, envHeightAtten ) );
    float envSunScatter = pow( max( dot( -envViewW, uHazeSunDir ), 0.0 ), 4.0 );
    vec3 envHazeFinal = mix( uHazeColor, uHazeSunColor, envSunScatter * uHazeSunStrength );
    gl_FragColor.rgb = mix( gl_FragColor.rgb, envHazeFinal, clamp( envFogAmt, 0.0, 1.0 ) );
  }
#endif`
    );

    shader.fragmentShader = frag;
  };

  mat.needsUpdate = true;
}
