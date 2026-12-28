import * as THREE from 'three';

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// Soft-knee luminance threshold extractor (threshold = 1.2, knee = 0.55)
// Prevents harsh highlight popping while isolating true HDR speculars, headlights, brake lights, and sunset peaks.
const BRIGHT_FRAG = /* glsl */ `
uniform sampler2D tInput;
uniform float uThreshold;
uniform float uKnee;
uniform vec3 uHalationTint;
uniform vec4 uCropUv;
varying vec2 vUv;

void main() {
  // Mask out any pixels outside the active 3D viewport (e.g. dashboard margin) so bloom never bleeds behind HUD
  vec2 inViewport = step(uCropUv.xy, vUv) * step(vUv, uCropUv.zw);
  float cropMask = inViewport.x * inViewport.y;
  if (cropMask < 0.5) {
    gl_FragColor = vec4(0.0);
    return;
  }
  vec4 tex = texture2D(tInput, vUv);
  // Guard against NaN/Inf and gently premultiply by alpha so transparent garage edges never bleed bloom
  vec3 col = clamp(tex.rgb, vec3(0.0), vec3(12.0)) * tex.a;
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float soft = luma - uThreshold + uKnee;
  soft = clamp(soft, 0.0, 2.0 * uKnee);
  soft = (soft * soft) / (4.0 * uKnee + 1e-4);
  float contrib = max(soft, luma - uThreshold) / max(luma, 1e-4);
  vec3 extracted = col * clamp(contrib, 0.0, 1.0);
  extracted *= uHalationTint;
  gl_FragColor = vec4(extracted, max(max(extracted.r, extracted.g), extracted.b));
}
`;

// Bilinear-optimized 9-tap separable Gaussian blur pass (5 texture fetches per pixel).
// Direction encodes texel step with 2:1 horizontal:vertical weighting for anamorphic lens bloom.
const BLUR_FRAG = /* glsl */ `
uniform sampler2D tInput;
uniform vec2 uDirection;
varying vec2 vUv;

void main() {
  // Exact 9-tap Gaussian coefficients folded into 5 hardware-bilinear taps
  vec4 sum = texture2D(tInput, vUv) * 0.2270270270;
  vec2 off1 = uDirection * 1.3846153846;
  vec2 off2 = uDirection * 3.2307692308;
  sum += texture2D(tInput, vUv + off1) * 0.3162162162;
  sum += texture2D(tInput, vUv - off1) * 0.3162162162;
  sum += texture2D(tInput, vUv + off2) * 0.0702702703;
  sum += texture2D(tInput, vUv - off2) * 0.0702702703;
  gl_FragColor = sum;
}
`;

// Final cinematic film composite:
//  - Edge-weighted chromatic aberration (0.0015 R/B radial offset near screen edges)
//  - 2:1 anamorphic bloom / halation composite
//  - Official AgX tone mapping (Troy Sobotka inset + sigmoid + outset + subtle Punch look)
//  - Gentle radial lens vignette
//  - Fine animated filmic grain (0.015 intensity)
//  - Linear -> sRGB encoding with clean alpha preservation for the transparent garage overlay
const COMPOSITE_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tBloomTight;
uniform sampler2D tBloomWide;
uniform float uExposure;
uniform float uBloomStrength;
uniform float uChromaAmount;
uniform float uVignetteStrength;
uniform float uGrainIntensity;
uniform float uTime;
uniform float uOpaqueOutput;
uniform float uVibrance;
uniform float uWarmPreserve;
uniform float uToneMode;
uniform vec2 uTexelSize;
uniform float uSharpen;
uniform float uWideBloomWeight;
uniform vec4 uCropUv;
varying vec2 vUv;

// Official AgX matrices (sRGB/Rec.709 linear -> AgX log -> sigmoid -> sRGB/Rec.709 linear)
const mat3 AGX_INSET = mat3(
  0.842479062253094, 0.0423282422610123, 0.0423756549057051,
  0.0784335999999992, 0.878468636469772, 0.0784336,
  0.0792237451477643, 0.0791661274605434, 0.879142973793104
);

const mat3 AGX_OUTSET = mat3(
  1.19687900512017, -0.0528968517574562, -0.0529716355144438,
  -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
  -0.0990297440797205, -0.0989611768448433, 1.15107367264116
);

vec3 agxDefaultContrastApprox(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return + 15.5 * x4 * x2
    - 40.14 * x4 * x
    + 31.96 * x4
    - 6.868 * x2 * x
    + 0.4298 * x2
    + 0.1191 * x
    - 0.00232;
}

vec3 agxFilmicLook(vec3 val) {
  const float minEv = -12.47393;
  const float maxEv = 4.026069;
  val = max(val, vec3(0.0));
  vec3 preCol = val;
  val = AGX_INSET * val;
  val = max(val, vec3(1e-10));
  val = log2(val);
  val = (val - minEv) / (maxEv - minEv);
  val = clamp(val, 0.0, 1.0);
  val = agxDefaultContrastApprox(val);
  // GT7 / GTA 6 "AgX Punchy" look: rich shadows, vivid pigments, and smooth highlight roll-off
  vec3 luma = vec3(dot(val, vec3(0.2126, 0.7152, 0.0722)));
  val = pow(max(val, vec3(0.0)), vec3(1.24));
  val = mix(luma, val, 1.26);
  val = AGX_OUTSET * val;
  val = pow(max(val, vec3(0.0)), vec3(2.2));
  val = clamp(val, 0.0, 1.0);

  // Preserve warm golden-hour sunset/sunlight hues in bright mid-high walls so they never turn chalky white
  if (uWarmPreserve > 0.001) {
    float preLuma = dot(preCol, vec3(0.2126, 0.7152, 0.0722));
    float warmth = clamp((preCol.r - preCol.b) / max(preLuma, 0.08), 0.0, 1.0);
    float wallBand = smoothstep(0.18, 0.55, preLuma) * (1.0 - smoothstep(1.35, 3.2, preLuma));
    vec3 warmBias = vec3(1.0 + 0.09 * warmth, 1.0 + 0.025 * warmth, 1.0 - 0.07 * warmth);
    val = clamp(mix(val, val * warmBias, uWarmPreserve * wallBand), 0.0, 1.0);
  }
  return val;
}

// Exact Three.js ACESFilmicToneMapping (RRTAndODTFit) for crisp nocturnal contrast & soft specular bloom roll-off
vec3 rrtAndOdtFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}

vec3 acesFilmicLook(vec3 color) {
  const mat3 ACESInputMat = mat3(
    vec3(0.59719, 0.07600, 0.02840),
    vec3(0.35458, 0.90834, 0.13383),
    vec3(0.04823, 0.01566, 0.83777)
  );
  const mat3 ACESOutputMat = mat3(
    vec3(1.60475, -0.10208, -0.00327),
    vec3(-0.53108, 1.10813, -0.07276),
    vec3(-0.07367, -0.00605, 1.07602)
  );
  color = max(color, vec3(0.0)) / 0.6;
  color = ACESInputMat * color;
  color = rrtAndOdtFit(color);
  color = ACESOutputMat * color;
  return clamp(color, 0.0, 1.0);
}

vec3 linearToSRGBExact(vec3 lin) {
  vec3 lo = lin * 12.92;
  vec3 hi = 1.055 * pow(max(lin, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), lin));
}

float hashGrain(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  // In opaque driving/cockpit modes, any region outside the active 3D viewport (such as under the dashboard)
  // outputs pure solid black with zero bloom bleed, grain, or invalid premultiplied alpha.
  vec2 inViewport = step(uCropUv.xy, vUv) * step(vUv, uCropUv.zw);
  float cropMask = inViewport.x * inViewport.y;
  if (uOpaqueOutput > 0.5 && cropMask < 0.5) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  vec2 uvMinSafe = min(uCropUv.xy + uTexelSize * 0.75, uCropUv.zw);
  vec2 uvMaxSafe = max(uCropUv.zw - uTexelSize * 0.75, uCropUv.xy);

  vec2 centered = vUv - 0.5;
  float r2 = dot(centered, centered);
  vec4 cG = texture2D(tScene, vUv);
  float alpha = cG.a;
  vec3 sceneCol = cG.rgb;
  // Preserve clean un-fringed transparency around the garage car silhouette & viewport borders
  if (uChromaAmount > 0.00001) {
    vec2 chromaOff = centered * (r2 * 4.0) * uChromaAmount;
    vec4 cR = texture2D(tScene, clamp(vUv + chromaOff, uvMinSafe, uvMaxSafe));
    vec4 cB = texture2D(tScene, clamp(vUv - chromaOff, uvMinSafe, uvMaxSafe));
    sceneCol.r = mix(cG.r, cR.r, step(0.95, cR.a));
    sceneCol.b = mix(cG.b, cB.b, step(0.95, cB.a));
  }

  // Halo-free contrast-adaptive 4-tap micro-sharpen (restricted strictly inside opaque viewport pixels)
  if (uSharpen > 0.001 && alpha > 0.98) {
    vec4 sN = texture2D(tScene, clamp(vUv + vec2(0.0, uTexelSize.y), uvMinSafe, uvMaxSafe));
    vec4 sS = texture2D(tScene, clamp(vUv - vec2(0.0, uTexelSize.y), uvMinSafe, uvMaxSafe));
    vec4 sE = texture2D(tScene, clamp(vUv + vec2(uTexelSize.x, 0.0), uvMinSafe, uvMaxSafe));
    vec4 sW = texture2D(tScene, clamp(vUv - vec2(uTexelSize.x, 0.0), uvMinSafe, uvMaxSafe));
    float minAlphaN = min(min(sN.a, sS.a), min(sE.a, sW.a));
    if (minAlphaN > 0.98) {
      vec3 nN = sN.rgb;
      vec3 nS = sS.rgb;
      vec3 nE = sE.rgb;
      vec3 nW = sW.rgb;
      vec3 avgN = (nN + nS + nE + nW) * 0.25;
      vec3 minN = min(min(nN, nS), min(nE, min(nW, sceneCol)));
      vec3 maxN = max(max(nN, nS), max(nE, max(nW, sceneCol)));
      sceneCol = clamp(sceneCol + (sceneCol - avgN) * uSharpen, minN, maxN);
    }
  }

  // Combine tight + optional wide 2:1 anamorphic halation bloom
  vec3 bloomSum = texture2D(tBloomTight, vUv).rgb * 0.62;
  if (uWideBloomWeight > 0.001) {
    bloomSum += texture2D(tBloomWide, vUv).rgb * uWideBloomWeight;
  }
  vec3 bloom = bloomSum * mix(1.0, cropMask, uOpaqueOutput);
  vec3 hdr = sceneCol + bloom * uBloomStrength;

  // Apply exposure and selected tone mapper (AgX Punchy by day, exact ACESFilmic by night)
  vec3 graded = uToneMode > 0.5
    ? acesFilmicLook(hdr * uExposure)
    : agxFilmicLook(hdr * uExposure);

  // Subtle selective mid-tone vibrance boost (lifts muted walls & sky without clipping already saturated paint)
  float postLuma = dot(graded, vec3(0.2126, 0.7152, 0.0722));
  float maxC = max(max(graded.r, graded.g), graded.b);
  float minC = min(min(graded.r, graded.g), graded.b);
  float sat = maxC - minC;
  float midMask = smoothstep(0.02, 0.24, postLuma) * (1.0 - smoothstep(0.68, 0.96, postLuma));
  float vibAmt = uVibrance * (1.0 - clamp(sat * 1.25, 0.0, 1.0)) * (0.42 + 0.58 * midMask);
  graded = clamp(mix(vec3(postLuma), graded, 1.0 + vibAmt), 0.0, 1.0);

  // Gentle radial lens vignette (soft optical falloff without darkening the driving road center)
  float vig = 1.0 - smoothstep(0.28, 0.92, r2 * 2.15) * uVignetteStrength;
  graded *= mix(1.0, vig, mix(alpha, 1.0, uOpaqueOutput));

  // Encode to display sRGB
  vec3 outCol = linearToSRGBExact(graded);

  // Fine animated filmic grain (0.015 intensity) — weighted slightly higher in midtones like real 35mm stock
  if (uGrainIntensity > 0.0001) {
    float g1 = hashGrain(gl_FragCoord.xy + vec2(fract(uTime * 17.3) * 213.7, fract(uTime * 11.7) * 149.3));
    float g2 = hashGrain(gl_FragCoord.xy + vec2(fract(uTime * 23.1) * 97.1, fract(uTime * 13.9) * 311.9));
    float grain = (g1 + g2 - 1.0) * uGrainIntensity;
    float midWeight = 0.55 + 0.45 * (1.0 - abs(dot(outCol, vec3(0.299, 0.587, 0.114)) * 2.0 - 1.0));
    outCol = clamp(outCol + vec3(grain * midWeight) * mix(alpha, 1.0, uOpaqueOutput), 0.0, 1.0);
  }

  if (uOpaqueOutput > 0.5) {
    gl_FragColor = vec4(outCol, 1.0);
  } else {
    // Transparent garage mode: output valid premultiplied alpha so RGB never exceeds A in browser compositor
    float bloomPeak = max(max(bloom.r, bloom.g), bloom.b) * uBloomStrength;
    float bloomAlpha = smoothstep(0.04, 0.85, bloomPeak) * 0.45;
    float outAlpha = clamp(max(alpha, bloomAlpha), 0.0, 1.0);
    gl_FragColor = vec4(outCol * outAlpha, outAlpha);
  }
}
`;

export interface CinematicPostOptions {
  exposure: number;
  bloomStrength?: number;
  bloomThreshold?: number;
  bloomKnee?: number;
  bloomRadiusScale?: number;
  vignetteStrength?: number;
  toneMapper?: 'agx' | 'aces';
  vibrance?: number;
  warmPreserve?: number;
  halationNeutral?: boolean;
  sharpen?: number;
  quality?: 'balanced' | 'ultra';
  cropUv?: [number, number, number, number];
  opaqueOutput: boolean;
  time: number;
}

/**
 * Lightweight, zero-allocation HDR post-processing pipeline producing a soft, cinematic
 * Gran Turismo 7 / GTA 6 film look:
 *  1. Soft-knee thresholded luminance extraction (threshold = 1.2)
 *  2. Multi-pass separable Gaussian blur with 2:1 horizontal:vertical anamorphic bloom ratio
 *  3. Subtle edge chromatic aberration (0.0015), gentle lens vignette, fine filmic grain (0.015)
 *  4. Official AgX tone mapping with soft highlight desaturation toward creamy white
 */
export class CinematicPost {
  sceneRT: THREE.WebGLRenderTarget;
  private rtBright: THREE.WebGLRenderTarget;
  private rtBlurA: THREE.WebGLRenderTarget;
  private rtBlurB: THREE.WebGLRenderTarget;
  private rtWideA: THREE.WebGLRenderTarget;
  private rtWideB: THREE.WebGLRenderTarget;

  private postScene = new THREE.Scene();
  private postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quadGeo: THREE.PlaneGeometry;
  private quadMesh: THREE.Mesh;

  private brightMat: THREE.ShaderMaterial;
  private blurMat: THREE.ShaderMaterial;
  private compositeMat: THREE.ShaderMaterial;

  private width = 1;
  private height = 1;
  private readonly rtType: THREE.TextureDataType;
  private readonly supportsMsaaFloat: boolean;
  private msaaSamples = 0;
  private quality: 'balanced' | 'ultra' = 'balanced';
  private lastHalationNeutral: boolean | null = null;

  constructor(renderer: THREE.WebGLRenderer, readonly isSoftwareGl: boolean) {
    const gl = renderer.getContext();
    const isWebGL2 = renderer.capabilities.isWebGL2;
    const hasFloatBuf =
      isWebGL2 &&
      Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    this.rtType = hasFloatBuf ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.supportsMsaaFloat = isWebGL2 && !isSoftwareGl && Boolean(gl.getExtension('EXT_color_buffer_float'));

    // Default 'balanced' mode runs with 0x MSAA for fast frame times; 'ultra' switches to 2x MSAA.
    this.msaaSamples = 0;

    const bloomOpts: THREE.RenderTargetOptions = {
      type: this.rtType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      depthBuffer: false,
      stencilBuffer: false,
      colorSpace: THREE.LinearSRGBColorSpace,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
    };

    this.sceneRT = this.createSceneRT(64, 64, this.msaaSamples);
    this.rtBright = new THREE.WebGLRenderTarget(32, 32, bloomOpts);
    this.rtBlurA = new THREE.WebGLRenderTarget(16, 16, bloomOpts);
    this.rtBlurB = new THREE.WebGLRenderTarget(16, 16, bloomOpts);
    this.rtWideA = new THREE.WebGLRenderTarget(8, 8, bloomOpts);
    this.rtWideB = new THREE.WebGLRenderTarget(8, 8, bloomOpts);

    this.brightMat = new THREE.ShaderMaterial({
      uniforms: {
        tInput: { value: null },
        uThreshold: { value: 1.2 },
        uKnee: { value: 0.55 },
        uHalationTint: { value: new THREE.Vector3(1.04, 1.0, 0.96) },
        uCropUv: { value: new THREE.Vector4(0, 0, 1, 1) },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BRIGHT_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });

    this.blurMat = new THREE.ShaderMaterial({
      uniforms: {
        tInput: { value: null },
        uDirection: { value: new THREE.Vector2(1, 0) },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BLUR_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });

    this.compositeMat = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: this.sceneRT.texture },
        tBloomTight: { value: this.rtBlurB.texture },
        tBloomWide: { value: this.rtWideB.texture },
        uExposure: { value: 1.05 },
        uBloomStrength: { value: 0.42 },
        uChromaAmount: { value: 0.0015 },
        uVignetteStrength: { value: 0.24 },
        uGrainIntensity: { value: 0.015 },
        uTime: { value: 0 },
        uOpaqueOutput: { value: 1.0 },
        uVibrance: { value: 0.26 },
        uWarmPreserve: { value: 0.65 },
        uToneMode: { value: 0.0 },
        uTexelSize: { value: new THREE.Vector2(1 / 64, 1 / 64) },
        uSharpen: { value: 0.0 },
        uWideBloomWeight: { value: 0.0 },
        uCropUv: { value: new THREE.Vector4(0, 0, 1, 1) },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: COMPOSITE_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      transparent: false,
    });

    this.quadGeo = new THREE.PlaneGeometry(2, 2);
    this.quadMesh = new THREE.Mesh(this.quadGeo, this.compositeMat);
    this.quadMesh.frustumCulled = false;
    this.quadMesh.matrixAutoUpdate = false;
    this.quadMesh.updateMatrixWorld(true);
    this.postScene.add(this.quadMesh);
    this.postScene.matrixWorldAutoUpdate = false;
    this.postCam.matrixAutoUpdate = false;
    this.postCam.updateMatrixWorld(true);
  }

  private createSceneRT(w: number, h: number, samples: number): THREE.WebGLRenderTarget {
    return new THREE.WebGLRenderTarget(w, h, {
      type: this.rtType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      depthBuffer: true,
      stencilBuffer: false,
      colorSpace: THREE.LinearSRGBColorSpace,
      samples,
    });
  }

  setQuality(mode: 'balanced' | 'ultra'): void {
    this.quality = mode;
    const desiredSamples = mode === 'ultra' && this.supportsMsaaFloat ? 2 : 0;
    if (desiredSamples !== this.msaaSamples) {
      this.msaaSamples = desiredSamples;
      const oldRT = this.sceneRT;
      this.sceneRT = this.createSceneRT(this.width, this.height, desiredSamples);
      this.compositeMat.uniforms.tScene.value = this.sceneRT.texture;
      oldRT.dispose();
    }
  }

  resize(drawingWidth: number, drawingHeight: number): void {
    const w = Math.max(2, Math.round(drawingWidth));
    const h = Math.max(2, Math.round(drawingHeight));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;

    this.sceneRT.setSize(w, h);
    this.rtBright.setSize(Math.max(2, w >> 1), Math.max(2, h >> 1));
    this.rtBlurA.setSize(Math.max(2, w >> 2), Math.max(2, h >> 2));
    this.rtBlurB.setSize(Math.max(2, w >> 2), Math.max(2, h >> 2));
    this.rtWideA.setSize(Math.max(2, w >> 3), Math.max(2, h >> 3));
    this.rtWideB.setSize(Math.max(2, w >> 3), Math.max(2, h >> 3));
    this.compositeMat.uniforms.uTexelSize.value.set(1 / w, 1 / h);
  }

  private renderPass(
    renderer: THREE.WebGLRenderer,
    mat: THREE.ShaderMaterial,
    target: THREE.WebGLRenderTarget | null
  ): void {
    this.quadMesh.material = mat;
    renderer.setRenderTarget(target);
    renderer.render(this.postScene, this.postCam);
  }

  /**
   * Runs soft-knee threshold extraction + multi-pass 2:1 anamorphic Gaussian blur +
   * AgX tone mapping + chromatic aberration + vignette + film grain into the screen buffer.
   */
  compositeToScreen(renderer: THREE.WebGLRenderer, opts: CinematicPostOptions): void {
    const prevAutoClear = renderer.autoClear;
    const prevScissor = renderer.getScissorTest();
    const prevTone = renderer.toneMapping;

    renderer.setScissorTest(false);
    renderer.autoClear = false;
    renderer.toneMapping = THREE.NoToneMapping;

    // 1. Soft-knee bright pass
    const cUv = opts.cropUv ?? [0, 0, 1, 1];
    this.brightMat.uniforms.tInput.value = this.sceneRT.texture;
    this.brightMat.uniforms.uThreshold.value = opts.bloomThreshold ?? 1.2;
    this.brightMat.uniforms.uKnee.value = opts.bloomKnee ?? 0.55;
    this.brightMat.uniforms.uCropUv.value.set(cUv[0], cUv[1], cUv[2], cUv[3]);
    const neutral = Boolean(opts.halationNeutral);
    if (this.lastHalationNeutral !== neutral) {
      this.lastHalationNeutral = neutral;
      if (neutral) {
        this.brightMat.uniforms.uHalationTint.value.set(1.0, 1.0, 1.0);
      } else {
        this.brightMat.uniforms.uHalationTint.value.set(1.04, 1.0, 0.96);
      }
    }
    this.renderPass(renderer, this.brightMat, this.rtBright);

    // 2. Tight bloom (quarter-res; isotropic radius scale softens night streetlamps & windows naturally)
    const rScale = opts.bloomRadiusScale ?? 1.0;
    const isNightBloom = opts.toneMapper === 'aces';
    const txQ = 1 / this.rtBlurA.width;
    const tyQ = 1 / this.rtBlurA.height;

    this.blurMat.uniforms.tInput.value = this.rtBright.texture;
    this.blurMat.uniforms.uDirection.value.set(txQ * (isNightBloom ? 1.55 : 1.4) * rScale, 0);
    this.renderPass(renderer, this.blurMat, this.rtBlurA);

    this.blurMat.uniforms.tInput.value = this.rtBlurA.texture;
    this.blurMat.uniforms.uDirection.value.set(0, tyQ * (isNightBloom ? 1.35 : 0.7) * rScale);
    this.renderPass(renderer, this.blurMat, this.rtBlurB);

    const isUltra = (opts.quality ?? this.quality) === 'ultra';

    // 3. Wide atmospheric halation pass (ultra only; balanced uses tight quarter-res bloom for higher FPS)
    if (isUltra) {
      const txE = 1 / this.rtWideA.width;
      const tyE = 1 / this.rtWideA.height;

      this.blurMat.uniforms.tInput.value = this.rtBlurB.texture;
      this.blurMat.uniforms.uDirection.value.set(txE * (isNightBloom ? 2.45 : 2.1) * rScale, 0);
      this.renderPass(renderer, this.blurMat, this.rtWideA);

      this.blurMat.uniforms.tInput.value = this.rtWideA.texture;
      this.blurMat.uniforms.uDirection.value.set(0, tyE * (isNightBloom ? 2.25 : 1.05) * rScale);
      this.renderPass(renderer, this.blurMat, this.rtWideB);
    }

    // 4. Composite directly to screen framebuffer
    this.compositeMat.uniforms.uExposure.value = opts.exposure;
    this.compositeMat.uniforms.uBloomStrength.value = opts.bloomStrength ?? 0.42;
    this.compositeMat.uniforms.uVignetteStrength.value = opts.vignetteStrength ?? 0.24;
    this.compositeMat.uniforms.uVibrance.value = opts.vibrance ?? 0.26;
    this.compositeMat.uniforms.uWarmPreserve.value = opts.warmPreserve ?? 0.65;
    this.compositeMat.uniforms.uToneMode.value = opts.toneMapper === 'aces' ? 1.0 : 0.0;
    this.compositeMat.uniforms.uTime.value = opts.time;
    this.compositeMat.uniforms.uChromaAmount.value = isUltra ? 0.0015 : 0.0;
    this.compositeMat.uniforms.uGrainIntensity.value = isUltra ? 0.015 : 0.0;
    this.compositeMat.uniforms.uWideBloomWeight.value = isUltra ? 0.54 : 0.0;
    this.compositeMat.uniforms.uSharpen.value = isUltra ? (opts.sharpen ?? 0.34) : 0.0;
    this.compositeMat.uniforms.uCropUv.value.set(cUv[0], cUv[1], cUv[2], cUv[3]);
    this.compositeMat.uniforms.uOpaqueOutput.value = opts.opaqueOutput ? 1.0 : 0.0;

    renderer.setRenderTarget(null);
    const dpr = renderer.getPixelRatio();
    renderer.setViewport(0, 0, renderer.domElement.width / dpr, renderer.domElement.height / dpr);
    if (!opts.opaqueOutput) {
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, true);
    }
    this.quadMesh.material = this.compositeMat;
    renderer.render(this.postScene, this.postCam);

    renderer.toneMapping = prevTone;
    renderer.setScissorTest(prevScissor);
    renderer.autoClear = prevAutoClear;
  }

  dispose(): void {
    this.sceneRT.dispose();
    this.rtBright.dispose();
    this.rtBlurA.dispose();
    this.rtBlurB.dispose();
    this.rtWideA.dispose();
    this.rtWideB.dispose();
    this.quadGeo.dispose();
    this.brightMat.dispose();
    this.blurMat.dispose();
    this.compositeMat.dispose();
  }
}
