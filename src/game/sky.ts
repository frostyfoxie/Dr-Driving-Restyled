import * as THREE from 'three';
import { LightingMood } from './pbrMaps';

export interface MoodPreset {
  id: LightingMood;
  label: string;
  shortLabel: string;
  sunDir: [number, number, number];
  sunColor: string;
  sunIntensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  fillColor: string;
  fillIntensity: number;
  fillDir: [number, number, number];
  fogColor: string;
  fogDensity: number;
  exposure: number;
  envIntensity: number;
  buildingEmissive: number;
  trafficEmissive: number;
  skyTop: string;
  skyMid: string;
  skyHorizon: string;
  sunDiscColor: string;
  cloudTint: string;
  cloudLit: string;
  starOpacity: number;
}

export const MOOD_ORDER: LightingMood[] = ['sunset', 'morning', 'noon', 'night'];

export const MOOD_PRESETS: Record<LightingMood, MoodPreset> = {
  sunset: {
    id: 'sunset',
    label: 'Goa Evening',
    shortLabel: 'Evening',
    sunDir: [-68, 42, -55],
    sunColor: '#ffca8a',
    sunIntensity: 2.95,
    hemiSky: '#a0c4e8',
    hemiGround: '#8d664f',
    hemiIntensity: 1.35,
    fillColor: '#8cb8e8',
    fillIntensity: 1.12,
    fillDir: [55, 42, 60],
    fogColor: '#f2ba8c',
    fogDensity: 0.0044,
    exposure: 1.24,
    envIntensity: 1.12,
    buildingEmissive: 0.55,
    trafficEmissive: 1.6,
    skyTop: '#234a84',
    skyMid: '#df7d61',
    skyHorizon: '#ffd296',
    sunDiscColor: '#fff2d0',
    cloudTint: '#7a556e',
    cloudLit: '#ffd4a1',
    starOpacity: 0.0,
  },
  morning: {
    id: 'morning',
    label: 'Crisp Morning (8:30 AM)',
    shortLabel: 'Morning',
    // 35 deg elevation (within 32-38 deg), angled across street architecture
    sunDir: [64.5, 57.4, -50.4],
    // 5200K-5500K neutral warm-white: vec3(1.0, 0.96, 0.90) -> #FFF5E6
    sunColor: '#fff5e6',
    sunIntensity: 2.85,
    // Bright cerulean/azure sky fill vec3(0.45, 0.68, 1.0) & neutral concrete gray ground vec3(0.32, 0.31, 0.30)
    hemiSky: '#73adff',
    hemiGround: '#524f4d',
    hemiIntensity: 0.7,
    fillColor: '#9ec8ff',
    fillIntensity: 0.55,
    fillDir: [-55, 38, 48],
    fogColor: '#d9eeff',
    // Zero atmospheric haze in clean 8:30 AM morning daylight
    fogDensity: 0.0,
    exposure: 1.1,
    envIntensity: 0.85,
    buildingEmissive: 0.0,
    trafficEmissive: 1.0,
    skyTop: '#1e6ae0',
    skyMid: '#73adff',
    skyHorizon: '#d9eeff',
    sunDiscColor: '#fffaf0',
    cloudTint: '#c8d9eb',
    cloudLit: '#ffffff',
    starOpacity: 0.0,
  },
  noon: {
    id: 'noon',
    label: 'Spring Noon',
    shortLabel: 'Noon',
    sunDir: [52, 74, -46],
    sunColor: '#fff7ea',
    sunIntensity: 2.95,
    hemiSky: '#8fc2f5',
    hemiGround: '#635c54',
    hemiIntensity: 0.78,
    fillColor: '#c4e0ff',
    fillIntensity: 0.56,
    fillDir: [-60, 40, 50],
    fogColor: '#e2f1ff',
    fogDensity: 0.00035,
    exposure: 1.09,
    envIntensity: 0.92,
    buildingEmissive: 0.0,
    trafficEmissive: 1.0,
    skyTop: '#3e84db',
    skyMid: '#94c5f7',
    skyHorizon: '#e2f1ff',
    sunDiscColor: '#fffcf2',
    cloudTint: '#c8d9eb',
    cloudLit: '#ffffff',
    starOpacity: 0.0,
  },
  night: {
    id: 'night',
    label: 'Night',
    shortLabel: 'Night',
    sunDir: [52, 48, -60],
    sunColor: '#b4bcc8',
    sunIntensity: 0.42,
    hemiSky: '#2e3036',
    hemiGround: '#1e1914',
    hemiIntensity: 0.56,
    fillColor: '#ffdfb8',
    fillIntensity: 0.30,
    fillDir: [-45, 26, 48],
    fogColor: '#000000',
    fogDensity: 0.0108,
    exposure: 1.08,
    envIntensity: 0.62,
    buildingEmissive: 1.05,
    trafficEmissive: 2.25,
    skyTop: '#000000',
    skyMid: '#000000',
    skyHorizon: '#000000',
    sunDiscColor: '#000000',
    cloudTint: '#000000',
    cloudLit: '#000000',
    starOpacity: 0.0,
  },
};

/**
 * Procedural Goa atmospheric sky dome with scattering gradient, glowing sun/moon disc,
 * drifting FBM cumulus clouds lit by the sun, and subtle night starfield.
 */
export class SkyDome {
  mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;

  constructor(initialMood: LightingMood) {
    const geo = new THREE.SphereGeometry(260, 32, 20);
    const p = MOOD_PRESETS[initialMood];
    const dir = new THREE.Vector3(...p.sunDir).normalize();

    this.mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uTop: { value: new THREE.Color(p.skyTop) },
        uMid: { value: new THREE.Color(p.skyMid) },
        uHorizon: { value: new THREE.Color(p.skyHorizon) },
        uSunColor: { value: new THREE.Color(p.sunDiscColor) },
        uSunDir: { value: dir },
        uCloudTint: { value: new THREE.Color(p.cloudTint) },
        uCloudLit: { value: new THREE.Color(p.cloudLit) },
        uStars: { value: p.starOpacity },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uTop;
        uniform vec3 uMid;
        uniform vec3 uHorizon;
        uniform vec3 uSunColor;
        uniform vec3 uSunDir;
        uniform vec3 uCloudTint;
        uniform vec3 uCloudLit;
        uniform float uStars;
        varying vec3 vDir;

        float hash(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
            mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
          for (int i = 0; i < 4; i++) {
            v += a * noise(p);
            p = m * p * 2.05;
            a *= 0.5;
          }
          return v;
        }

        void main() {
          vec3 d = normalize(vDir);
          float h = clamp(d.y, 0.0, 1.0);

          // Multi-band Rayleigh sky gradient matching scene fog at horizon
          vec3 sky = mix(uHorizon, uMid, smoothstep(0.0, 0.24, h));
          sky = mix(sky, uTop, smoothstep(0.18, 0.78, h));

          // Sun / Moon Mie glow, atmospheric scatter, and crisp HDR disc
          float s = max(dot(d, uSunDir), 0.0);
          float halo = pow(s, 4.0) * 0.24 + pow(s, 14.0) * 0.36 + pow(s, 96.0) * 0.85;
          float disc = smoothstep(0.9974, 0.9991, s);
          sky += uSunColor * halo * smoothstep(-0.04, 0.06, d.y);
          sky = mix(sky, uSunColor * 2.8, disc * smoothstep(-0.02, 0.02, d.y));

          // Soft drifting cumulus clouds with rim-lit silver/gold edges
          if (d.y > 0.015) {
            vec2 cuv = d.xz / (d.y + 0.16) * 1.38 + vec2(uTime * 0.012, uTime * 0.005);
            float n = fbm(cuv);
            float coverage = smoothstep(0.45, 0.78, n) * smoothstep(0.015, 0.15, d.y) * smoothstep(0.96, 0.42, d.y);
            float litFactor = clamp(pow(s, 2.2) * 0.78 + 0.22 + (1.0 - n) * 0.32, 0.0, 1.0);
            vec3 cloudCol = mix(uCloudTint, uCloudLit * 1.08, litFactor);
            sky = mix(sky, cloudCol, coverage * 0.66);
          }

          // Subtle twinkling starfield in Arabian Night mode
          if (uStars > 0.01 && d.y > 0.06) {
            vec2 suv = floor(d.xz / (d.y + 0.15) * 160.0);
            float st = hash(suv);
            if (st > 0.992) {
              float tw = 0.65 + 0.35 * sin(uTime * 3.0 + st * 200.0);
              sky += vec3(0.85, 0.92, 1.0) * uStars * tw * smoothstep(0.06, 0.3, d.y) * 0.9;
            }
          }

          // Below horizon softly matches fog color
          if (d.y < 0.0) {
            sky = mix(uHorizon, uHorizon * 0.88, clamp(-d.y * 4.0, 0.0, 1.0));
          }

          gl_FragColor = vec4(sky, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });

    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
  }

  applyMood(mood: LightingMood): void {
    const p = MOOD_PRESETS[mood];
    this.mat.uniforms.uTop.value.set(p.skyTop);
    this.mat.uniforms.uMid.value.set(p.skyMid);
    this.mat.uniforms.uHorizon.value.set(p.skyHorizon);
    this.mat.uniforms.uSunColor.value.set(p.sunDiscColor);
    this.mat.uniforms.uSunDir.value.set(...p.sunDir).normalize();
    this.mat.uniforms.uCloudTint.value.set(p.cloudTint);
    this.mat.uniforms.uCloudLit.value.set(p.cloudLit);
    this.mat.uniforms.uStars.value = p.starOpacity;
  }

  update(time: number, x: number, z: number): void {
    this.mat.uniforms.uTime.value = time;
    this.mesh.position.set(x, 0, z);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
