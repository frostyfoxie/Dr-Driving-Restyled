import * as THREE from 'three';
import { getCar, PLAYER_CARS } from '../core/cars';
import { Mission } from '../core/mission';
import {
  interpolatePlayerPose,
  lerpAngleDeg,
  PlayerPose,
  WorldPoseSnapshot,
} from '../core/renderPose';
import { GraphicsMode } from '../core/save';
import { GEAR_R, World } from '../core/world';
import { Assets } from './assets';
import { Gfx } from './gfx';
import { CarEnvProbe } from './carReflectShader';
import { CinematicPost } from './cinematicPost';
import { applyEnvGlobalMood, attachEnvPbrShader } from './envPbrShader';
import { createCoastalEnvMap, createGarageStudioEnvMap, detectSoftwareWebGL, LightingMood } from './pbrMaps';
import { MOOD_ORDER, MOOD_PRESETS, SkyDome } from './sky';
import { BentleyCarRig } from './bentleyCar';
import { CarLightState, HighPolyCarRig } from './highPolyCars';
import { NightLightRig } from './nightCity';
import { SuvCarRig } from './suvCar';
import {
  CameraRigDynamics,
  CarChassisDynamics,
  CarRigVisualState,
  RIG_NEUTRAL,
} from './carRigPhysics';
import {
  FLICKER_LAMP_INDICES,
  isTileLampFlickering,
  TILE_STREET_LAMPS,
} from './streetLamp';
import { SmokeSystem } from './smokeSystem';

const DEG = Math.PI / 180;
const _sunDir = new THREE.Vector3();
const _frustum = new THREE.Frustum();
const _projScreenMatrix = new THREE.Matrix4();
const _carSphere = new THREE.Sphere(new THREE.Vector3(), 4.8);
const _tileSphere = new THREE.Sphere(new THREE.Vector3(), 106);
const _tileGroundSphere = new THREE.Sphere(new THREE.Vector3(), 100);
const COCKPIT_EYE_LIFT = [0.06, 0.08, 0.05, 0.04, 0.08, 0.08, 0.08, 0.04, 0.06];
// Measured real headlamp slot positions [halfWidthX, heightY, frontZ] in car-local meters per car kind (0..8)
const CAR_HEADLIGHT_EMITTERS: readonly [number, number, number][] = [
  [0.56, 0.67, 1.98], // 0: SUV 4x4
  [0.66, 0.63, 2.18], // 1: Bentley Mulsanne
  [0.72, 0.70, 2.34], // 2: Mercedes 300
  [0.62, 0.63, 2.24], // 3: Mercedes 560
  [0.62, 0.56, 2.12], // 4: Mustang
  [0.64, 0.82, 2.08], // 5: Jeep
  [0.58, 0.49, 1.93], // 6: Cobra
  [0.64, 0.55, 2.05], // 7: Audi R8
  [0.58, 1.18, 2.81], // 8: Brabus G63 6x6
];
const SHADOW_EXTENT = 44;
const TILE_SHADOW_REACH = SHADOW_EXTENT + 72;

export interface RenderInterpState {
  prev: WorldPoseSnapshot;
  alpha: number;
}

export interface DriftMark {
  x: number;
  y: number;
  angle: number;
}

export class DriftMarks {
  marks: DriftMark[] = [];
  private next = 0;

  clear(): void {
    this.marks = [];
    this.next = 0;
  }

  push(m: DriftMark): void {
    if (this.marks.length < 50) this.marks.push(m);
    else this.marks[this.next] = m;
    this.next = (this.next + 1) % 50;
  }
}

export interface CamView {
  camera: THREE.PerspectiveCamera;
  radius: number;
  /** (x, y_from_bottom, w, h) in physical pixels */
  viewport: [number, number, number, number];
  mirrored: boolean;
}

export class SceneRenderer {
  renderer: THREE.WebGLRenderer;
  readonly isSoftwareGl: boolean;
  private scene = new THREE.Scene();
  private fog: THREE.FogExp2;
  private skyDome: SkyDome;
  private sunLight: THREE.DirectionalLight;
  private fillLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private envCache = new Map<LightingMood, THREE.Texture>();
  private garageEnv: THREE.Texture;
  private mood: LightingMood = 'sunset';
  private graphicsMode: GraphicsMode = 'balanced';
  private currentShadowSize = 1024;
  private glCleared = false;
  private elapsed = 0;
  private lastElapsedMs = 0;
  private nightRig: NightLightRig;

  private envMats: THREE.Material[] = [];
  private envMatsMirror: THREE.Material[] = [];
  private indianDividerMat: THREE.MeshStandardMaterial;
  private indianDividerMatMirror: THREE.MeshStandardMaterial;
  private shortWallMat: THREE.MeshStandardMaterial;
  private shortWallMatMirror: THREE.MeshStandardMaterial;
  private buildingMats: THREE.MeshStandardMaterial[] = [];
  private trafficOnMats: THREE.MeshStandardMaterial[] = [];

  private pool: THREE.Mesh[] = [];
  private poolIdx = 0;
  private suvPool: SuvCarRig[] = [];
  private suvPoolIdx = 0;
  private suvMainEnd = 0;
  private bentleyPool: BentleyCarRig[] = [];
  private bentleyPoolIdx = 0;
  private bentleyMainEnd = 0;
  private highPolyPools: HighPolyCarRig[][] = [];
  private highPolyPoolIdx: number[] = [];
  private highPolyMainEnd: number[] = [];
  private playerHeroRoot: THREE.Object3D | null = null;
  private carEnvProbe: CarEnvProbe;
  private post: CinematicPost;
  private camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.5, 360);
  private shadowFrame = 0;
  private shadowAnchorX = 1e9;
  private shadowAnchorZ = 1e9;
  private shadowDirty = true;
  private lastShadowSig = 0;
  private interpPlayer: PlayerPose = { x: 0, y: 0, cx: 0, cy: 0, angle: 0, angDistance: 0, pitch: 1 };
  private cameraRigEnabled = false;
  private chassisDyn = new CarChassisDynamics();
  private cameraDyn = new CameraRigDynamics();
  private activePlayerRig: CarRigVisualState = RIG_NEUTRAL;
  private lastRigTime = 0;
  private smokeSystem: SmokeSystem;

  constructor(canvas: HTMLCanvasElement, private a: Assets) {
    this.isSoftwareGl = detectSoftwareWebGL();
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !this.isSoftwareGl,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = MOOD_PRESETS[this.mood].exposure;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.setClearColor(0x000000, 0);
    this.post = new CinematicPost(this.renderer, this.isSoftwareGl);

    // Enable crisp grazing-angle anisotropic filtering across all colour + PBR maps
    this.a.applyAnisotropy(Math.min(this.renderer.capabilities.getMaxAnisotropy(), 4));

    // Horizon-matched atmospheric fog
    const initial = MOOD_PRESETS[this.mood];
    this.fog = new THREE.FogExp2(initial.fogColor, initial.fogDensity);
    this.scene.fog = this.fog;

    // Procedural Goa sky dome (follows camera XZ, excluded from garage transparent render)
    this.skyDome = new SkyDome(this.mood);
    this.scene.add(this.skyDome.mesh);

    // 3-point outdoor PBR lighting rig: warm key sun/moon, sky/ground hemisphere, cool rim/fill
    this.sunLight = new THREE.DirectionalLight(initial.sunColor, initial.sunIntensity);
    this.sunLight.castShadow = !this.isSoftwareGl;
    this.sunLight.shadow.mapSize.width = this.currentShadowSize;
    this.sunLight.shadow.mapSize.height = this.currentShadowSize;
    const shadowExtent = SHADOW_EXTENT;
    this.sunLight.shadow.camera.left = -shadowExtent;
    this.sunLight.shadow.camera.right = shadowExtent;
    this.sunLight.shadow.camera.top = shadowExtent;
    this.sunLight.shadow.camera.bottom = -shadowExtent;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 220;
    this.sunLight.shadow.bias = -0.0008;
    this.sunLight.shadow.normalBias = 0.08;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.hemiLight = new THREE.HemisphereLight(initial.hemiSky, initial.hemiGround, initial.hemiIntensity);
    this.scene.add(this.hemiLight);

    this.fillLight = new THREE.DirectionalLight(initial.fillColor, initial.fillIntensity);
    this.fillLight.castShadow = false;
    this.scene.add(this.fillLight);

    this.nightRig = new NightLightRig(this.scene);
    this.smokeSystem = new SmokeSystem();
    this.scene.add(this.smokeSystem.mesh);

    // Build PBR materials for roadTex[0..14]
    const envGlobals = this.a.romanDistrict.envGlobals;
    for (let i = 0; i < a.roadTex.length; i++) {
      const pbr = a.roadPbr[i];
      const tex = a.roadTex[i];
      const makeMat = (mirrored: boolean): THREE.Material => {
        const side = mirrored ? THREE.DoubleSide : THREE.FrontSide;
        const tagSuffix = mirrored ? 'm' : 'f';
        if (i === 0) {
          // Grainy dark charcoal asphalt road + sharp markings + curbs
          const mat = new THREE.MeshStandardMaterial({
            map: tex,
            normalMap: pbr?.normalMap ?? null,
            normalScale: new THREE.Vector2(0.65, 0.65),
            roughnessMap: pbr?.roughnessMap ?? null,
            roughness: 1.0,
            metalness: 0.0,
            envMapIntensity: 0.34,
            side,
            depthWrite: true,
          });
          attachEnvPbrShader(mat, envGlobals, {
            cacheTag: `road0-${tagSuffix}`,
            wrapUv: true,
            flatAsphalt: true,
            procRoughMin: 0.84,
            procRoughMax: 0.96,
            procRoughBlend: 0.32,
            cavityStrength: 0.22,
            bounceScale: 0.42,
            albedoMaxLuma: 0.78,
          });
          return mat;
        }
        if (i === 13 || i === 14) {
          // Buildings (plaster/concrete walls + glossy glass + night emissive windows)
          const mat = new THREE.MeshStandardMaterial({
            map: tex,
            normalMap: pbr?.normalMap ?? null,
            normalScale: new THREE.Vector2(0.75, 0.75),
            roughnessMap: pbr?.roughnessMap ?? null,
            metalnessMap: pbr?.metalnessMap ?? null,
            emissive: new THREE.Color(0xffdfa8),
            emissiveMap: pbr?.emissiveMap ?? null,
            emissiveIntensity: initial.buildingEmissive,
            roughness: 1.0,
            metalness: 1.0,
            envMapIntensity: 0.75,
            side,
            depthWrite: true,
          });
          attachEnvPbrShader(mat, envGlobals, {
            cacheTag: `roadbldg${i}-${tagSuffix}`,
            wrapUv: true,
            procRoughMin: 0.65,
            procRoughMax: 0.95,
            procRoughBlend: 0.72,
            cavityStrength: 0.46,
            bounceScale: 1.0,
            albedoMaxLuma: 0.75,
          });
          this.buildingMats.push(mat);
          return mat;
        }
        if (i === 7) {
          // Tire rubber
          const mat = new THREE.MeshStandardMaterial({
            map: tex,
            normalMap: pbr?.normalMap ?? null,
            normalScale: new THREE.Vector2(0.65, 0.65),
            roughnessMap: pbr?.roughnessMap ?? null,
            roughness: 1.0,
            metalness: 0.05,
            envMapIntensity: 0.35,
            transparent: false,
            alphaTest: 0.1,
            side,
            depthWrite: true,
          });
          attachEnvPbrShader(mat, envGlobals, {
            cacheTag: `tire-${tagSuffix}`,
            wrapUv: true,
            procRoughMin: 0.72,
            procRoughMax: 0.94,
            procRoughBlend: 0.50,
            cavityStrength: 0.32,
            bounceScale: 0.55,
            albedoMaxLuma: 0.68,
          });
          return mat;
        }
        if (i === 5) {
          // Lit traffic signal
          const mat = new THREE.MeshStandardMaterial({
            map: tex,
            emissive: new THREE.Color(0xffffff),
            emissiveMap: tex,
            emissiveIntensity: initial.trafficEmissive,
            roughness: 0.45,
            metalness: 0.35,
            transparent: true,
            alphaTest: 0.05,
            side,
            depthWrite: true,
          });
          this.trafficOnMats.push(mat);
          return mat;
        }
        if (i === 4) {
          // Traffic signal pole (lights off)
          const mat = new THREE.MeshStandardMaterial({
            map: tex,
            roughness: 0.52,
            metalness: 0.52,
            envMapIntensity: 0.85,
            transparent: true,
            alphaTest: 0.05,
            side,
            depthWrite: true,
          });
          attachEnvPbrShader(mat, envGlobals, {
            cacheTag: `envpole-${tagSuffix}`,
            wrapUv: false,
            procRoughMin: 0.50,
            procRoughMax: 0.82,
            procRoughBlend: 0.35,
            cavityStrength: 0.25,
            bounceScale: 0.65,
            albedoMaxLuma: 0.75,
          });
          return mat;
        }
        if (i === 6) {
          // Tire skid mark decal
          return new THREE.MeshStandardMaterial({
            map: tex,
            roughness: 0.92,
            metalness: 0.0,
            transparent: true,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: -1,
            polygonOffsetUnits: -1,
            side,
          });
        }
        if (i === 2 || i === 12) {
          // Mission checkpoint & parking lot marker (subtle glow for clarity at sunset/night)
          return new THREE.MeshStandardMaterial({
            map: tex,
            emissive: new THREE.Color(i === 2 ? 0x66ccff : 0xffcc44),
            emissiveMap: tex,
            emissiveIntensity: 0.45,
            roughness: 0.5,
            metalness: 0.1,
            transparent: true,
            alphaTest: 0.02,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: -2,
            polygonOffsetUnits: -2,
            side,
          });
        }
        if (i === 3) {
          // Fallback sky mesh (unused while procedural SkyDome is active)
          return new THREE.MeshBasicMaterial({ map: tex, side, fog: false });
        }
        if (i === 10) {
          // Indian Traffic Police officer (2K authored albedo, OpenGL normal, roughness maps)
          const mat = new THREE.MeshStandardMaterial({
            map: tex,
            normalMap: pbr?.normalMap ?? null,
            normalScale: new THREE.Vector2(1.0, 1.0),
            roughnessMap: pbr?.roughnessMap ?? null,
            roughness: 1.0,
            metalness: 0.08,
            envMapIntensity: 0.85,
            transparent: false,
            side: THREE.DoubleSide,
            depthWrite: true,
          });
          attachEnvPbrShader(mat, envGlobals, {
            cacheTag: `npc-police-${tagSuffix}`,
            wrapUv: false,
            procRoughMin: 0.65,
            procRoughMax: 0.90,
            procRoughBlend: 0.35,
            cavityStrength: 0.25,
            bounceScale: 0.70,
            albedoMaxLuma: 0.75,
          });
          return mat;
        }
        if (i === 8 || i === 11) {
          // Solid 3D Driver & VIP characters (DoubleSide keeps open sleeve/collar/hair edges full-bodied)
          const mat = new THREE.MeshStandardMaterial({
            map: tex,
            normalMap: pbr?.normalMap ?? null,
            normalScale: new THREE.Vector2(0.85, 0.85),
            roughnessMap: pbr?.roughnessMap ?? null,
            roughness: pbr ? 1.0 : 0.78,
            metalness: 0.04,
            envMapIntensity: 0.7,
            transparent: false,
            side: THREE.DoubleSide,
            depthWrite: true,
          });
          attachEnvPbrShader(mat, envGlobals, {
            cacheTag: `npc-${i}-${tagSuffix}`,
            wrapUv: false,
            procRoughMin: 0.65,
            procRoughMax: 0.90,
            procRoughBlend: 0.35,
            cavityStrength: 0.25,
            bounceScale: 0.70,
            albedoMaxLuma: 0.75,
          });
          return mat;
        }
        // Barricades
        const mat = new THREE.MeshStandardMaterial({
          map: tex,
          normalMap: pbr?.normalMap ?? null,
          normalScale: new THREE.Vector2(0.5, 0.5),
          roughnessMap: pbr?.roughnessMap ?? null,
          roughness: pbr ? 1.0 : 0.72,
          metalness: 0.18,
          envMapIntensity: 0.55,
          transparent: true,
          alphaTest: 0.05,
          side,
          depthWrite: true,
        });
        attachEnvPbrShader(mat, envGlobals, {
          cacheTag: `barricade-${tagSuffix}`,
          wrapUv: false,
          procRoughMin: 0.65,
          procRoughMax: 0.92,
          procRoughBlend: 0.50,
          cavityStrength: 0.35,
          bounceScale: 0.75,
          albedoMaxLuma: 0.74,
        });
        return mat;
      };

      this.envMats.push(makeMat(false));
      this.envMatsMirror.push(makeMat(true));
    }

    // 3D Indian-style road divider PBR material (yellow/black concrete NJ barrier + amber studs)
    const divPbr = a.indianDividerPbr;
    this.indianDividerMat = new THREE.MeshStandardMaterial({
      map: divPbr.map,
      normalMap: divPbr.normalMap,
      normalScale: new THREE.Vector2(1.0, 1.0),
      roughnessMap: divPbr.roughnessMap,
      metalnessMap: divPbr.metalnessMap ?? null,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: divPbr.emissiveMap ?? null,
      emissiveIntensity: 1.0,
      roughness: 1.0,
      metalness: 1.0,
      envMapIntensity: 0.85,
      side: THREE.FrontSide,
      shadowSide: THREE.FrontSide,
      depthWrite: true,
    });
    attachEnvPbrShader(this.indianDividerMat, envGlobals, {
      cacheTag: 'indian-divider',
      wrapUv: true,
      procRoughMin: 0.65,
      procRoughMax: 0.94,
      procRoughBlend: 0.64,
      cavityStrength: 0.46,
      bounceScale: 0.90,
      albedoMaxLuma: 0.74,
    });
    this.indianDividerMatMirror = this.indianDividerMat.clone();
    this.indianDividerMatMirror.side = THREE.DoubleSide;

    // Terracotta carved floral mosaic perimeter fence wall on the building side of both sides of every road
    const wallPbr = a.shortWallPbr;
    this.shortWallMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: wallPbr.map,
      normalMap: wallPbr.normalMap,
      normalScale: new THREE.Vector2(1.1, 1.1),
      aoMap: wallPbr.aoMap ?? null,
      aoMapIntensity: 0.65,
      roughnessMap: wallPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.02,
      envMapIntensity: 0.82,
      side: THREE.FrontSide,
      shadowSide: THREE.FrontSide,
      depthWrite: true,
    });
    attachEnvPbrShader(this.shortWallMat, envGlobals, {
      cacheTag: 'short-wall',
      wrapUv: true,
      procRoughMin: 0.66,
      procRoughMax: 0.95,
      procRoughBlend: 0.68,
      cavityStrength: 0.50,
      bounceScale: 1.0,
      albedoMaxLuma: 0.74,
    });
    this.shortWallMatMirror = this.shortWallMat.clone();
    this.shortWallMatMirror.side = THREE.DoubleSide;

    // Real-time CubeCamera reflection probe for player high-detail cars (disabled by default)
    this.carEnvProbe = new CarEnvProbe(this.renderer, this.isSoftwareGl);
    this.carEnvProbe.register(this.a.suvCar.paintReflectUniforms);
    this.carEnvProbe.register(this.a.suvCar.glassReflectUniforms);
    this.carEnvProbe.register(this.a.bentleyCar.reflectUniforms);
    for (const hc of this.a.highPolyCars) {
      if (hc) {
        this.carEnvProbe.register(hc.paintReflectUniforms);
        this.carEnvProbe.register(hc.glassReflectUniforms);
      }
      this.highPolyPools.push([]);
      this.highPolyPoolIdx.push(0);
      this.highPolyMainEnd.push(0);
    }
    this.garageEnv = createGarageStudioEnvMap(this.renderer);
    this.setLiveReflections(false);

    // Apply initial PMREM environment, lighting mood, and balanced graphics profile
    this.applyMood(this.mood);
    this.applyGraphicsMode();
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }
  }

  setCarColor(kind: number, hex: string | null): void {
    const clean = hex && hex.trim() ? hex.trim() : null;
    if (kind === 0) {
      this.a.suvCar.setCustomColor(clean);
    } else if (kind === 1) {
      this.a.bentleyCar.setCustomColor(clean);
    } else if (kind >= 2 && kind < 2 + this.a.highPolyCars.length) {
      this.a.highPolyCars[kind - 2]?.setCustomColor(clean);
    }
  }

  applyCarColors(colors: readonly string[]): void {
    for (let i = 0; i < PLAYER_CARS; i++) {
      this.setCarColor(i, colors[i] || null);
    }
  }

  setLiveReflections(enabled: boolean): void {
    this.carEnvProbe.setEnabled(enabled);
    const paintEnv = enabled ? 1.05 : 1.55;
    const glassEnv = enabled ? 1.0 : 1.65;
    const suv = this.a.suvCar;
    suv.paintMat.envMapIntensity = paintEnv;
    suv.paintMatMirror.envMapIntensity = paintEnv;
    suv.glassMat.envMapIntensity = glassEnv;
    suv.glassMatMirror.envMapIntensity = glassEnv;

    const bentleyEnv = enabled ? 1.12 : 1.48;
    const bm = this.a.bentleyCar;
    bm.playerMat.envMapIntensity = bentleyEnv;
    bm.playerMatMirror.envMapIntensity = bentleyEnv;
    bm.playerBrakeMat.envMapIntensity = bentleyEnv;
    bm.playerBrakeMatMirror.envMapIntensity = bentleyEnv;

    for (const hc of this.a.highPolyCars) {
      hc?.setLiveReflections(enabled);
    }
  }

  setCameraRigEnabled(enabled: boolean): void {
    this.cameraRigEnabled = enabled;
    if (!enabled) {
      this.activePlayerRig = RIG_NEUTRAL;
    }
  }

  setSmokeEnabled(enabled: boolean): void {
    this.smokeSystem.setEnabled(enabled);
  }

  getGraphicsMode(): GraphicsMode {
    return this.graphicsMode;
  }

  setGraphicsMode(mode: GraphicsMode): void {
    if (this.graphicsMode === mode) return;
    this.graphicsMode = mode;
    this.applyGraphicsMode();
  }

  getEffectiveDpr(dpr: number): number {
    if (this.isSoftwareGl) return 1;
    if (this.graphicsMode === 'smooth') return Math.min(dpr, 0.85);
    if (this.graphicsMode === 'balanced') return Math.min(dpr, 1.15);
    return Math.min(dpr, 1.5);
  }

  private applyPomScale(): void {
    const u = this.a.romanDistrict.envGlobals.uPomActive;
    if (this.mood === 'night' || this.graphicsMode === 'smooth') {
      u.value = 0.0;
    } else if (this.graphicsMode === 'balanced') {
      u.value = 0.65;
    } else {
      u.value = 1.0;
    }
  }

  private applyGraphicsMode(): void {
    const mode = this.graphicsMode;
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    const wantShadows = !this.isSoftwareGl && mode !== 'smooth';
    const wantShadowType = mode === 'ultra' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    const wantShadowSize = mode === 'ultra' ? 2048 : 1024;

    const shadowChanged =
      this.renderer.shadowMap.enabled !== wantShadows ||
      this.renderer.shadowMap.type !== wantShadowType ||
      this.currentShadowSize !== wantShadowSize;

    this.renderer.shadowMap.enabled = wantShadows;
    this.renderer.shadowMap.type = wantShadowType;
    this.sunLight.castShadow = wantShadows;

    if (shadowChanged) {
      this.currentShadowSize = wantShadowSize;
      this.sunLight.shadow.mapSize.width = wantShadowSize;
      this.sunLight.shadow.mapSize.height = wantShadowSize;
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
      this.shadowDirty = true;
      this.lastShadowSig = 0;
    }

    if (mode !== 'smooth') {
      this.post.setQuality(mode);
    }

    const targetAniso =
      mode === 'smooth' ? Math.min(maxAniso, 2) :
      mode === 'balanced' ? Math.min(maxAniso, 4) :
      Math.min(maxAniso, 8);
    this.a.applyAnisotropy(targetAniso);

    this.carEnvProbe.setFaceInterval(mode === 'smooth' ? 16 : mode === 'balanced' ? 8 : 4);
    this.applyPomScale();
  }

  private advanceElapsed(): void {
    const now = performance.now();
    const dt = this.lastElapsedMs > 0 ? Math.min(0.05, Math.max(0.001, (now - this.lastElapsedMs) / 1000)) : 1 / 60;
    this.lastElapsedMs = now;
    this.elapsed += dt;
  }

  resetCameraRig(w?: World): void {
    this.chassisDyn.reset(w ? w.player.angle : 180);
    if (w) {
      this.cameraDyn.reset(w, w.player, 4);
    }
    this.activePlayerRig = RIG_NEUTRAL;
    this.lastRigTime = performance.now();
    this.smokeSystem.clear();
  }

  getMood(): LightingMood {
    return this.mood;
  }

  getMoodLabel(): string {
    return MOOD_PRESETS[this.mood].label;
  }

  cycleMood(): LightingMood {
    const idx = MOOD_ORDER.indexOf(this.mood);
    const next = MOOD_ORDER[(idx + 1) % MOOD_ORDER.length];
    this.setMood(next);
    return next;
  }

  setMood(mood: LightingMood): void {
    this.mood = mood;
    this.applyMood(mood);
  }

  private applyMood(mood: LightingMood): void {
    const p = MOOD_PRESETS[mood];
    const isNight = mood === 'night';
    this.renderer.toneMapping = isNight ? THREE.ACESFilmicToneMapping : THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = p.exposure;

    this.sunLight.color.set(p.sunColor);
    this.sunLight.intensity = p.sunIntensity;
    this.hemiLight.color.set(p.hemiSky);
    this.hemiLight.groundColor.set(p.hemiGround);
    this.hemiLight.intensity = p.hemiIntensity;
    this.fillLight.color.set(p.fillColor);
    this.fillLight.intensity = p.fillIntensity;
    this.fillLight.position.set(...p.fillDir);

    this.fog.color.set(p.fogColor);
    this.fog.density = p.fogDensity;

    this.skyDome.applyMood(mood);
    this.a.streetLamp.setNightMode(isNight);
    this.a.nightCity.setNightMode(isNight);
    this.a.suvCar.setNightMode(isNight);
    this.a.bentleyCar.setNightMode(isNight);
    for (const hc of this.a.highPolyCars) hc?.setNightMode(isNight);
    this.nightRig.setActive(isNight);
    this.smokeSystem.setMood(mood, p.fogColor, p.fogDensity);

    // Keep asphalt deeply matte & dark charcoal at night while white lane lines and yellow/black stripes stay sharp
    const roadMat = this.envMats[0] as THREE.MeshStandardMaterial | undefined;
    const roadMatM = this.envMatsMirror[0] as THREE.MeshStandardMaterial | undefined;
    if (roadMat) {
      roadMat.color.setHex(isNight ? 0x8a8e94 : 0xffffff);
      roadMat.roughness = 1.0;
      roadMat.envMapIntensity = isNight ? 0.14 : 0.34;
      roadMat.normalScale.set(isNight ? 0.55 : 0.65, isNight ? 0.55 : 0.65);
    }
    if (roadMatM) {
      roadMatM.color.setHex(isNight ? 0x8a8e94 : 0xffffff);
      roadMatM.roughness = 1.0;
      roadMatM.envMapIntensity = isNight ? 0.14 : 0.34;
      roadMatM.normalScale.set(isNight ? 0.55 : 0.65, isNight ? 0.55 : 0.65);
    }

    for (const m of this.buildingMats) m.emissiveIntensity = p.buildingEmissive;
    this.a.romanDistrict.setNightEmissive(p.buildingEmissive);
    for (const m of this.trafficOnMats) m.emissiveIntensity = p.trafficEmissive;
    const studEmissive = isNight ? 1.85 : mood === 'sunset' ? 1.15 : 0.4;
    this.indianDividerMat.emissiveIntensity = studEmissive;
    this.indianDividerMatMirror.emissiveIntensity = studEmissive;

    // Generate & cache procedural coastal PMREM environment map per mood
    let env = this.envCache.get(mood);
    if (!env) {
      env = createCoastalEnvMap(this.renderer, mood);
      this.envCache.set(mood, env);
    }
    this.scene.environment = env;
    this.scene.environmentIntensity = p.envIntensity;
    this.carEnvProbe.applyMood(mood);
    applyEnvGlobalMood(this.a.romanDistrict.envGlobals, mood);
    this.applyPomScale();
    this.shadowDirty = true;
  }

  resize(width: number, height: number, dpr: number): void {
    const effectiveDpr = this.getEffectiveDpr(dpr);
    this.renderer.setPixelRatio(effectiveDpr);
    this.renderer.setSize(width, height, false);
    if (this.graphicsMode !== 'smooth') {
      this.post.resize(this.renderer.domElement.width, this.renderer.domElement.height);
    }
  }

  private resetScene(mirrored = false): void {
    for (let i = 0; i < this.poolIdx; i++) {
      this.pool[i].visible = false;
    }
    this.poolIdx = 0;
    for (let i = 0; i < this.suvPool.length; i++) {
      this.suvPool[i].root.visible = false;
    }
    for (let i = 0; i < this.bentleyPool.length; i++) {
      this.bentleyPool[i].root.visible = false;
    }
    for (let ci = 0; ci < this.highPolyPools.length; ci++) {
      const pool = this.highPolyPools[ci];
      for (let i = 0; i < pool.length; i++) {
        pool[i].root.visible = false;
      }
    }
    if (mirrored) {
      // Partition mirror car rigs after main-view rigs so normal/mirror materials never thrash every frame
      this.suvPoolIdx = this.suvMainEnd;
      this.bentleyPoolIdx = this.bentleyMainEnd;
      for (let ci = 0; ci < this.highPolyPools.length; ci++) {
        this.highPolyPoolIdx[ci] = this.highPolyMainEnd[ci];
      }
    } else {
      this.suvPoolIdx = 0;
      this.bentleyPoolIdx = 0;
      for (let ci = 0; ci < this.highPolyPools.length; ci++) {
        this.highPolyPoolIdx[ci] = 0;
      }
    }
    this.playerHeroRoot = null;
  }

  private drawMesh(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    yawDeg: number,
    sx = 1,
    sy = 1,
    sz = 1,
    spinXDeg = 0,
    castShadow = false,
    receiveShadow = false
  ): void {
    if (!geo || !mat) return;
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    let mesh: THREE.Mesh;
    if (this.poolIdx < this.pool.length) {
      mesh = this.pool[this.poolIdx];
      if (mesh.geometry !== geo) mesh.geometry = geo;
      if (mesh.material !== mat) mesh.material = mat;
      mesh.visible = true;
    } else {
      mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.order = 'YXZ';
      mesh.frustumCulled = true;
      mesh.matrixAutoUpdate = false;
      this.pool.push(mesh);
      this.scene.add(mesh);
    }
    this.poolIdx++;
    if (mesh.castShadow !== castShadow) mesh.castShadow = castShadow;
    if (mesh.receiveShadow !== receiveShadow) mesh.receiveShadow = receiveShadow;
    mesh.position.set(x, y, z);
    mesh.rotation.set(spinXDeg * DEG, yawDeg * DEG, 0);
    mesh.scale.set(sx, sy, sz);
    mesh.updateMatrix();
    mesh.matrixWorld.copy(mesh.matrix);
  }

  private drawCar(
    kind: number,
    cx: number,
    cz: number,
    yawDeg: number,
    braking: boolean,
    wheelH: number,
    front: number,
    back: number,
    ratio: number,
    spinDeg: number,
    mirrored: boolean,
    isPlayer = false,
    lights?: CarLightState,
    hoodOnly = false,
    _castShadow = false,
    rig?: CarRigVisualState
  ): void {
    const canShadow = false;
    if (kind === 0) {
      let rigObj: SuvCarRig;
      if (this.suvPoolIdx < this.suvPool.length) {
        rigObj = this.suvPool[this.suvPoolIdx];
      } else {
        rigObj = this.a.suvCar.createRig();
        this.suvPool.push(rigObj);
        this.scene.add(rigObj.root);
      }
      this.suvPoolIdx++;
      rigObj.setState(cx, cz, yawDeg * DEG, spinDeg * DEG, braking, mirrored, canShadow, true, lights, hoodOnly, rig);
      if (isPlayer) this.playerHeroRoot = rigObj.root;
      return;
    }
    if (kind === 1) {
      let rigObj: BentleyCarRig;
      if (this.bentleyPoolIdx < this.bentleyPool.length) {
        rigObj = this.bentleyPool[this.bentleyPoolIdx];
      } else {
        rigObj = this.a.bentleyCar.createRig();
        this.bentleyPool.push(rigObj);
        this.scene.add(rigObj.root);
      }
      this.bentleyPoolIdx++;
      rigObj.setState(cx, cz, yawDeg * DEG, spinDeg * DEG, braking, mirrored, isPlayer, canShadow, true, lights, hoodOnly, rig);
      if (isPlayer) this.playerHeroRoot = rigObj.root;
      return;
    }
    if (kind >= 2 && kind < 2 + this.a.highPolyCars.length) {
      const hi = kind - 2;
      const hc = this.a.highPolyCars[hi];
      if (hc) {
        const pool = this.highPolyPools[hi];
        const idx = this.highPolyPoolIdx[hi];
        let rigObj: HighPolyCarRig;
        if (idx < pool.length) {
          rigObj = pool[idx];
        } else {
          rigObj = hc.createRig();
          pool.push(rigObj);
          this.scene.add(rigObj.root);
        }
        this.highPolyPoolIdx[hi]++;
        rigObj.setState(cx, cz, yawDeg * DEG, spinDeg * DEG, braking, mirrored, canShadow, true, lights, hoodOnly, rig);
        if (isPlayer) this.playerHeroRoot = rigObj.root;
        return;
      }
    }
    if (hoodOnly) return;
    const cm = mirrored ? this.a.carMatMirror : this.a.carMat;
    const lm = mirrored ? this.a.lightMatMirror : this.a.lightMat;
    const bodyGeo = this.a.carGeo[kind];
    const bodyMat = cm[kind];
    if (!bodyGeo || !bodyMat) return;
    this.drawMesh(bodyGeo, bodyMat, cx, 0, cz, yawDeg, 1, 1, 1, 0, canShadow, true);
    const sg = this.a.carShadowGeo[kind];
    const sm = this.a.carShadowMat[kind];
    if (sg && sm) {
      this.drawMesh(sg, sm, cx, 0, cz, yawDeg, 1, 1, 1, 0, false, false);
    }
    const lg = this.a.lightGeo[kind];
    if (braking && lg) {
      this.drawMesh(lg, lm, cx, 0, cz, yawDeg, 1, 1, 1, 0, false, false);
    }
    this.drawWheels(cx, cz, yawDeg, wheelH, front, back, ratio, spinDeg, mirrored);
  }

  private drawWheels(
    cx: number,
    cz: number,
    yawDeg: number,
    h: number,
    front: number,
    back: number,
    ratio: number,
    spinDeg: number,
    mirrored: boolean
  ): void {
    const yaw = yawDeg * DEG;
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const mat = mirrored ? this.envMatsMirror[7] : this.envMats[7];
    const geo = this.a.roadGeo[7];
    for (const zOff of [front, -back]) {
      this.drawMesh(geo, mat, cx + zOff * sinY, h, cz + zOff * cosY, yawDeg, ratio, h, h, spinDeg, false, false);
    }
  }

  clear(): void {
    if (this.glCleared) return;
    const dpr = this.renderer.getPixelRatio();
    const w = this.renderer.domElement.width;
    const h = this.renderer.domElement.height;
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, w / dpr, h / dpr);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear(true, true, true);
    this.glCleared = true;
  }

  private makeCam(
    fov: number,
    near: number,
    far: number,
    pos: [number, number, number],
    tgt: [number, number, number],
    up: [number, number, number],
    aspect: number
  ): THREE.PerspectiveCamera {
    const cam = this.camera;
    cam.fov = fov;
    cam.near = near;
    const isNight = this.mood === 'night';
    const modeFarCap =
      this.graphicsMode === 'smooth' ? (isNight ? 155 : 210) :
      this.graphicsMode === 'balanced' ? (isNight ? 185 : 265) :
      (isNight ? 215 : 320);
    // Cap far plane to the active graphics mode horizon so distant geometry is culled automatically
    cam.far = Math.min(far, modeFarCap);
    cam.aspect = Math.abs(aspect);
    cam.position.set(pos[0], pos[1], pos[2]);
    cam.up.set(up[0], up[1], up[2]);
    cam.lookAt(tgt[0], tgt[1], tgt[2]);
    cam.updateProjectionMatrix();
    if (aspect < 0) {
      cam.projectionMatrix.elements[0] *= -1;
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    }
    return cam;
  }

  private updateSunAnchor(focusX: number, focusZ: number, force = false): boolean {
    const p = MOOD_PRESETS[this.mood];
    _sunDir.set(...p.sunDir);
    // Exact shadow-texel snap prevents directional shadow edges from crawling across close surfaces
    const shadowTexel = (SHADOW_EXTENT * 2) / this.currentShadowSize;
    const sx = Math.round(focusX / shadowTexel) * shadowTexel;
    const sz = Math.round(focusZ / shadowTexel) * shadowTexel;
    const thresh =
      this.graphicsMode === 'balanced'
        ? (this.mood === 'night' ? 3.2 : 1.0)
        : (this.mood === 'night' ? 2.4 : 0.36);
    const moved =
      force ||
      this.shadowDirty ||
      Math.abs(sx - this.shadowAnchorX) >= thresh ||
      Math.abs(sz - this.shadowAnchorZ) >= thresh;
    if (moved) {
      this.sunLight.target.position.set(sx, 0, sz);
      this.sunLight.position.set(sx + _sunDir.x, _sunDir.y, sz + _sunDir.z);
      this.sunLight.target.updateMatrixWorld();
    }
    return moved;
  }

  private renderWithViewport(
    vp: [number, number, number, number],
    clearBg: boolean,
    opaqueBg: boolean,
    updateShadows: boolean,
    usePost = false
  ): void {
    const [x, y, w, h] = vp;
    if (updateShadows && !this.isSoftwareGl && this.graphicsMode !== 'smooth') {
      this.shadowFrame++;
      this.renderer.shadowMap.needsUpdate = true;
      this.shadowDirty = false;
      this.shadowAnchorX = this.sunLight.target.position.x;
      this.shadowAnchorZ = this.sunLight.target.position.z;
    }

    const activePost = usePost && this.graphicsMode !== 'smooth';
    if (activePost) {
      // Ensure post-processing HDR targets match current drawing buffer dimensions
      this.post.resize(this.renderer.domElement.width, this.renderer.domElement.height);
      const dpr = this.renderer.getPixelRatio();
      const domW = this.renderer.domElement.width;
      const domH = this.renderer.domElement.height;
      const fullW = domW / dpr;
      const fullH = domH / dpr;
      const coversFull = opaqueBg && x <= 1 && y <= 1 && w >= fullW - 2 && h >= fullH - 2;

      const devX0 = Math.max(0, Math.round(x * dpr));
      const devY0 = Math.max(0, Math.round(y * dpr));
      const devX1 = Math.min(domW, devX0 + Math.round(w * dpr));
      const devY1 = Math.min(domH, devY0 + Math.round(h * dpr));
      const cropUv: [number, number, number, number] = coversFull
        ? [0, 0, 1, 1]
        : [devX0 / domW, devY0 / domH, devX1 / domW, devY1 / domH];

      this.post.sceneRT.viewport.set(0, 0, domW, domH);
      this.post.sceneRT.scissor.set(0, 0, domW, domH);
      this.post.sceneRT.scissorTest = false;
      this.renderer.setRenderTarget(this.post.sceneRT);
      if (!coversFull) {
        this.renderer.setScissorTest(false);
        this.renderer.setViewport(0, 0, fullW, fullH);
        this.renderer.setClearColor(0x000000, opaqueBg ? 1 : 0);
        this.renderer.clear(true, true, true);
      }

      if (opaqueBg) {
        this.renderer.setScissorTest(true);
        this.renderer.setViewport(x, y, w, h);
        this.renderer.setScissor(x, y, w, h);
        this.renderer.setClearColor(this.fog.color, 1);
        this.renderer.clear(true, true, true);
      } else {
        this.renderer.setViewport(x, y, w, h);
      }

      // Sync sceneRT.viewport (device pixels) before render(): Three.js shadowMap.render()
      // calls setRenderTarget(currentRenderTarget) afterward, which copies renderTarget.viewport
      // into _currentViewport and would otherwise snap sub-viewports (cockpit) back to full screen.
      // Keep scissor disabled for WebGL2 MSAA resolve (gl.blitFramebuffer is clipped by GL_SCISSOR_TEST).
      const vpDevX = Math.round(x * dpr);
      const vpDevY = Math.round(y * dpr);
      const vpDevW = Math.round(w * dpr);
      const vpDevH = Math.round(h * dpr);
      this.post.sceneRT.viewport.set(vpDevX, vpDevY, vpDevW, vpDevH);
      this.renderer.setScissorTest(false);
      try {
        this.renderer.render(this.scene, this.camera);
      } finally {
        this.post.sceneRT.viewport.set(0, 0, domW, domH);
      }

      const moodExp = MOOD_PRESETS[this.mood].exposure;
      const isNight = opaqueBg && this.mood === 'night';
      const bloomStr =
        this.mood === 'night' ? 0.36 :
        this.mood === 'sunset' ? 0.44 :
        this.mood === 'morning' ? 0.26 : 0.28;
      const vib = opaqueBg
        ? (this.mood === 'sunset' ? 0.28 : this.mood === 'morning' ? 0.16 : this.mood === 'noon' ? 0.20 : 0.20)
        : 0.12;
      const warmKeep = opaqueBg
        ? (this.mood === 'sunset' ? 0.78 : this.mood === 'morning' ? 0.0 : this.mood === 'noon' ? 0.18 : 0.0)
        : 0.25;
      this.post.compositeToScreen(this.renderer, {
        exposure: opaqueBg ? moodExp : 1.22,
        bloomStrength: opaqueBg ? bloomStr : 0.34,
        bloomThreshold: isNight ? 0.88 : 1.2,
        bloomKnee: isNight ? 0.48 : 0.55,
        bloomRadiusScale: isNight ? 1.24 : 1.0,
        vignetteStrength: isNight ? 0.30 : 0.24,
        toneMapper: isNight ? 'aces' : 'agx',
        vibrance: vib,
        warmPreserve: warmKeep,
        halationNeutral: opaqueBg && (this.mood === 'morning' || this.mood === 'noon' || this.mood === 'night'),
        sharpen: opaqueBg ? (isNight ? 0.36 : 0.34) : 0.28,
        quality: this.graphicsMode === 'ultra' ? 'ultra' : 'balanced',
        cropUv,
        opaqueOutput: opaqueBg,
        time: this.elapsed,
      });
      this.glCleared = false;
      return;
    }

    this.renderer.setRenderTarget(null);
    const dpr = this.renderer.getPixelRatio();
    const fullW = this.renderer.domElement.width / dpr;
    const fullH = this.renderer.domElement.height / dpr;
    const coversFull = x <= 1 && y <= 1 && w >= fullW - 2 && h >= fullH - 2;
    if (clearBg && !coversFull && !this.glCleared && usePost) {
      this.renderer.setScissorTest(false);
      this.renderer.setViewport(0, 0, fullW, fullH);
      this.renderer.setClearColor(0x000000, opaqueBg ? 1 : 0);
      this.renderer.clear(true, true, true);
    }
    this.renderer.setScissorTest(true);
    this.renderer.setViewport(x, y, w, h);
    this.renderer.setScissor(x, y, w, h);
    if (clearBg) {
      if (opaqueBg) {
        this.renderer.setClearColor(this.fog.color, 1);
      } else {
        this.renderer.setClearColor(0x000000, 0);
      }
      this.renderer.clear(true, true, true);
    } else {
      this.renderer.clearDepth();
    }
    this.renderer.render(this.scene, this.camera);
    this.renderer.setScissorTest(false);
    this.glCleared = false;
  }

  renderWorld(
    w: World,
    rightDriver: boolean,
    camPos: [number, number, number],
    radius: number,
    vp: [number, number, number, number],
    mirrored: boolean,
    drifts: DriftMarks,
    clearBg: boolean,
    occludeTarget?: [number, number, number] | null,
    hidePlayerCar = false,
    hoodOnly = false,
    interp?: RenderInterpState | null
  ): void {
    this.resetScene(mirrored);
    this.scene.fog = this.fog;
    this.skyDome.mesh.visible = true;
    this.skyDome.update(this.elapsed, camPos[0], camPos[2]);
    this.a.romanDistrict.setCameraOcclusion(
      !mirrored && Boolean(occludeTarget),
      camPos,
      occludeTarget ?? undefined
    );

    const p = w.player;
    const renderPlayer: PlayerPose = interp
      ? interpolatePlayerPose(interp.prev.player, p, interp.alpha, this.interpPlayer)
      : p;

    let shadowAnchorMoved = false;
    if (!mirrored) {
      this.advanceElapsed();
      shadowAnchorMoved = this.updateSunAnchor(renderPlayer.cx, renderPlayer.cy);
      if (this.mood === 'night') {
        this.a.streetLamp.updateFlicker(this.elapsed);
        this.a.nightCity.updateFlicker(this.elapsed);
        const emitter = CAR_HEADLIGHT_EMITTERS[p.kind] ?? CAR_HEADLIGHT_EMITTERS[0];
        this.nightRig.update(
          renderPlayer.cx,
          renderPlayer.cy,
          180 - renderPlayer.angle,
          w.player.cellX,
          w.player.cellY,
          p.braking,
          hoodOnly,
          this.elapsed,
          emitter[0],
          emitter[1],
          emitter[2],
          w.flashLevel
        );
        this.nightRig.setMirrorPass(false);
      } else {
        this.nightRig.setActive(false);
      }
    } else if (this.mood === 'night') {
      // Mute dynamic SpotLights inside tiny HUD mirror passes without toggling .visible (zero shader recompiles)
      this.nightRig.setMirrorPass(true);
    }

    // Update pass frustum once for zero-allocation traffic & shadow culling
    this.camera.updateMatrixWorld();
    _projScreenMatrix.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_projScreenMatrix);
    const maxCarDist = mirrored
      ? this.camera.far + 8
      : this.graphicsMode === 'smooth'
      ? (this.mood === 'night' ? 165 : 215)
      : this.graphicsMode === 'balanced'
      ? (this.mood === 'night' ? 175 : 235)
      : (this.mood === 'night' ? 195 : 265);
    const maxCarDistSq = maxCarDist * maxCarDist;
    const shX = this.sunLight.target.position.x;
    const shZ = this.sunLight.target.position.z;

    const em = mirrored ? this.envMatsMirror : this.envMats;
    const divMat = mirrored ? this.indianDividerMatMirror : this.indianDividerMat;
    const wallMat = mirrored ? this.shortWallMatMirror : this.shortWallMat;
    const geo = this.a.roadGeo;

    const cxi = w.player.cellX;
    const cyi = w.player.cellY;
    const isOpenWorld = w.mission === Mission.OpenWorld;
    let x0 = cxi - radius;
    let y0 = cyi - radius;
    let x1 = cxi + radius;
    let y1 = cyi + radius;
    if (isOpenWorld) {
      // Open World allows free 360-degree roaming down every street; render full surrounding grid
      // for the main camera, and a compact 3x3 ring in small rearview/side mirrors.
      const openR = mirrored ? 1 : Math.max(radius, 2);
      x0 = cxi - openR;
      x1 = cxi + openR;
      y0 = cyi - openR;
      y1 = cyi + openR;
    } else {
      const nearJunction = (w.gCx < 30 && w.gCy < 30) || (w.gDx < 30 && w.gDy < 30);
      if (nearJunction) {
        // Keep a steady 3x3 ring around intersections so rotating through 45/135/225/315 deg never pops blocks in/out
        const jPad = Math.max(radius, 1);
        x0 = cxi - jPad;
        x1 = cxi + jPad;
        y0 = cyi - jPad;
        y1 = cyi + jPad;
      } else {
        const heading = w.currDir.index() * 90;
        const sidePad = Math.max(radius, 1);
        const fwdPad = Math.max(radius, 1);
        if (!(heading >= 45 && heading <= 315)) {
          x0 = cxi - sidePad;
          x1 = cxi + sidePad;
          y0 = cyi - 1;
          y1 = cyi + fwdPad;
        } else if (heading < 135) {
          x0 = cxi - 1;
          x1 = cxi + fwdPad;
          y0 = cyi - sidePad;
          y1 = cyi + sidePad;
        } else if (heading < 225) {
          x0 = cxi - sidePad;
          x1 = cxi + sidePad;
          y0 = cyi - fwdPad;
          y1 = cyi + 1;
        } else {
          x0 = cxi - fwdPad;
          x1 = cxi + 1;
          y0 = cyi - sidePad;
          y1 = cyi + sidePad;
        }
      }
    }

    const isNight = this.mood === 'night';
    const lamp = this.a.streetLamp;
    const lampBodyMat = mirrored ? lamp.bodyMatMirror : lamp.bodyMat;
    const lampGlassMat = mirrored ? lamp.glassMatMirror : lamp.glassMat;
    const rd = this.a.romanDistrict;
    const fb = rd.floorBatch;
    const fbMat = mirrored ? fb.materialMirror : fb.material;
    const nc = this.a.nightCity;
    const isSmooth = this.graphicsMode === 'smooth';
    const shadowsEnabled = !isSmooth && !this.isSoftwareGl;
    const tileCullDist = mirrored
      ? (isNight ? 115 : 155)
      : isSmooth
      ? (isNight ? 135 : 195)
      : this.graphicsMode === 'balanced'
      ? (isNight ? 160 : 240)
      : (isNight ? 195 : 300);
    const farRoadCull = this.camera.far + (isSmooth ? 55 : 85);

    // Roads, Colosseum marble floors, Roman buildings, black Street_Lamp.obj poles, road pools, and road studs
    // (frustum-culled per tile and shadow-box culled so zero invisible geometry hits shadow or render passes)
    for (let cx = x0; cx <= x1; cx++) {
      const tx = cx * 140;
      const dxR = Math.abs(tx - camPos[0]);
      const inRoadX = dxR <= farRoadCull;
      const inDistX = Math.abs(tx - renderPlayer.cx) <= tileCullDist;
      const inShadowX = !mirrored && Math.abs(tx - shX) <= TILE_SHADOW_REACH;
      for (let cy = y0; cy <= y1; cy++) {
        const tz = cy * 140;
        if (!inRoadX || Math.abs(tz - camPos[2]) > farRoadCull) continue;
        _tileGroundSphere.center.set(tx, 0.5, tz);
        const roadVisible = _frustum.intersectsSphere(_tileGroundSphere);
        const inShadowBox = shadowsEnabled && inShadowX && Math.abs(tz - shZ) <= TILE_SHADOW_REACH;
        if (roadVisible || inShadowBox) {
          this.drawMesh(geo[0], em[0], tx, 0, tz, 0, 1, 1, 1, 0, false, true);
        }
        // Skip entire off-horizon tiles hidden inside distant fog
        if (!inDistX || Math.abs(tz - renderPlayer.cy) > tileCullDist) continue;
        _tileSphere.center.set(tx, 10.0, tz);
        const tileVisible = _frustum.intersectsSphere(_tileSphere);
        if (!tileVisible && !inShadowBox) continue;

        if (tileVisible) {
          this.drawMesh(fb.geometry, fbMat, tx, 0, tz, 0, 1, 1, 1, 0, fb.castShadow && inShadowBox, fb.receiveShadow);
        }
        const lampCasts = !isNight && inShadowBox;
        if (tileVisible || lampCasts) {
          this.drawMesh(lamp.tileBodyGeo, lampBodyMat, tx, 0, tz, 0, 1, 1, 1, 0, lampCasts, false);
        }
        if (tileVisible) {
          if (isNight && !mirrored) {
            this.drawMesh(nc.roadGapPoolGeo, nc.roadGapPoolMat, tx, 0, tz, 0, 1, 1, 1, 0, false, false);
            const nearForFlicker = !isSmooth && Math.abs(tx - renderPlayer.cx) <= 105 && Math.abs(tz - renderPlayer.cy) <= 105;
            if (nearForFlicker) {
              this.drawMesh(lamp.tileGlassSteadyGeo, lampGlassMat, tx, 0, tz, 0, 1, 1, 1, 0, false, false);
              this.drawMesh(nc.lampPoolGeo, nc.lampPoolMat, tx, 0, tz, 0, 1, 1, 1, 0, false, false);
              for (let si = 0; si < FLICKER_LAMP_INDICES.length; si++) {
                const li = FLICKER_LAMP_INDICES[si];
                const lp = TILE_STREET_LAMPS[li];
                const flickers = isTileLampFlickering(tx, tz, li);
                const gMat = flickers ? lamp.flickerGlassMats[si] : lampGlassMat;
                const pMat = flickers ? nc.flickerPoolMats[si] : nc.lampPoolMat;
                this.drawMesh(lamp.singleGlassGeo, gMat, tx + lp.x, 0, tz + lp.z, lp.yawDeg, 1, 1, 1, 0, false, false);
                this.drawMesh(nc.lampPoolSingleGeo, pMat, tx + lp.bulbX, 0, tz + lp.bulbZ, 0, 1, 1, 1, 0, false, false);
              }
            } else {
              this.drawMesh(lamp.tileGlassGeo, lampGlassMat, tx, 0, tz, 0, 1, 1, 1, 0, false, false);
              this.drawMesh(nc.lampPoolGeo, nc.lampPoolMat, tx, 0, tz, 0, 1, 1, 1, 0, false, false);
            }
          } else {
            this.drawMesh(lamp.tileGlassGeo, lampGlassMat, tx, 0, tz, 0, 1, 1, 1, 0, false, false);
          }
          if (!mirrored && (!isSmooth || (Math.abs(tx - renderPlayer.cx) <= 85 && Math.abs(tz - renderPlayer.cy) <= 85))) {
            this.drawMesh(nc.roadStudBodyGeo, nc.roadStudBodyMat, tx, 0, tz, 0, 1, 1, 1, 0, false, true);
            this.drawMesh(nc.roadStudLensGeo, nc.roadStudLensMat, tx, 0, tz, 0, 1, 1, 1, 0, false, false);
          }
        }
        // Deterministic spatial hash so tight corners dominate (~35% all-tight, ~50% 1-piazza, ~15% 2-piazza)
        let h = Math.imul(cx, 374761393) ^ Math.imul(cy, 668265263);
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        const r = ((h ^ (h >>> 16)) >>> 0) % 20;
        const vIdx = r < 7 ? 0 : r < 12 ? 1 : r < 17 ? 2 : 3;
        const rotDeg = (((h >>> 8) & 3) * 90);
        const batches = rd.variants[vIdx];
        for (let bi = 0; bi < batches.length; bi++) {
          const b = batches[bi];
          const bCast = b.castShadow && inShadowBox;
          if (!tileVisible && !bCast) continue;
          const bMat = mirrored ? b.materialMirror : b.material;
          this.drawMesh(b.geometry, bMat, tx, 0, tz, rotDeg, 1, 1, 1, 0, bCast, b.receiveShadow);
        }
      }
    }

    // Parking spot & checkpoint
    if (w.parking.active) {
      const r = w.parking.rect;
      const yaw = r.hy < r.hx ? 90 : 0;
      this.drawMesh(geo[w.inParkingLot ? 13 : 12], em[12], r.c.x, 0, r.c.y, yaw, 1, 1, 1, 0, false, true);
    }
    if (w.checkpoint.active) {
      const r = w.checkpoint.rect;
      const yaw = r.hy < r.hx ? 90 : 0;
      this.drawMesh(geo[2], em[2], r.c.x, 0, r.c.y, yaw, 1, 1, 1, 0, false, true);
    }

    // Barricades
    for (const b of w.barricades) {
      if (!b.active) continue;
      const horiz = b.rect.hy < b.rect.hx;
      for (const d of [-5, 5]) {
        if (horiz) this.drawMesh(geo[1], em[1], b.rect.c.x + d, 0, b.rect.c.y, 90, 1, 1, 1, 0, true, true);
        else this.drawMesh(geo[1], em[1], b.rect.c.x, 0, b.rect.c.y + d, 0, 1, 1, 1, 0, true, true);
      }
    }

    // Skid marks
    for (const d of drifts.marks) {
      this.drawMesh(geo[6], em[6], d.x, 0, d.y, d.angle, 1, 1, 1, 0, false, true);
    }

    // Traffic cars (frustum + distance + shadow-frustum culled with zero visual loss)
    for (let ci = 0; ci < w.cars.length; ci++) {
      const c = w.cars[ci];
      if (!c.visible) continue;
      let tcX = c.rec.c.x;
      let tcY = c.rec.c.y;
      let tcAngle = c.angle;
      let tcSpin = c.angDistance;
      if (interp && interp.prev.cars[ci]?.visible) {
        const pc = interp.prev.cars[ci];
        const t = interp.alpha;
        tcX = pc.x + (tcX - pc.x) * t;
        tcY = pc.y + (tcY - pc.y) * t;
        tcAngle = lerpAngleDeg(pc.angle, tcAngle, t);
        tcSpin = pc.angDistance + (tcSpin - pc.angDistance) * t;
      }
      const dx = tcX - camPos[0];
      const dz = tcY - camPos[2];
      if (dx * dx + dz * dz > maxCarDistSq) continue;
      _carSphere.center.set(tcX, 1.0, tcY);
      if (!_frustum.intersectsSphere(_carSphere)) continue;
      const casts = false;
      // Traffic rule night lighting: moving/approaching/passing vehicles shine headlights & pixelated red LED taillights to signal presence
      const pDx = tcX - renderPlayer.cx;
      const pDz = tcY - renderPlayer.cy;
      const nearPlayer = pDx * pDx + pDz * pDz < 92 * 92;
      const isMoving = c.v.x * c.v.x + c.v.y * c.v.y > 0.0625;
      const drlLevel = isNight ? 1.0 : this.mood === 'sunset' ? 0.65 : 0.25;
      const tailRunLevel = isNight ? 0.88 : this.mood === 'sunset' ? 0.42 : 0.0;
      const tBlinkPhase = ((((this.elapsed + c.id * 0.17) % 0.84) + 0.84) % 0.84) / 0.84;
      const tBlinkOn = tBlinkPhase < 0.48;
      const trafficLights: CarLightState = {
        braking: c.braking,
        turnLeft: c.emergency || c.blinker < 0,
        turnRight: c.emergency || c.blinker > 0,
        blinkOn: tBlinkOn,
        blinkPhase: tBlinkPhase,
        reverse: c.reverse,
        headlightsOn: isNight && (!c.parked || isMoving || nearPlayer),
        flashLevel: c.flashLevel,
        taillightsOn: c.braking || tailRunLevel > 0,
        drlLevel,
        tailRunLevel,
      };
      this.drawCar(
        c.kind,
        tcX,
        tcY,
        180 - tcAngle,
        c.braking,
        c.wheelHeight,
        c.wheelFront,
        c.wheelBack,
        c.wheelWidthRatio,
        tcSpin,
        mirrored,
        false,
        trafficLights,
        false,
        casts
      );
    }

    // Player car (in cockpit mode, renders ONLY the lightweight exterior hood mesh so zero glass/roof/mirror blocks the road)
    if (!hidePlayerCar) {
      const pInfo = getCar(p.kind);
      const blinkPhase = (((this.elapsed % 0.84) + 0.84) % 0.84) / 0.84;
      const blinkOn = blinkPhase < 0.48;
      const steerDelta = w.poslist.lastAngle(0.08) - renderPlayer.angle;
      const normDelta = ((steerDelta + 540) % 360) - 180;
      const turnLeft = w.emergency || w.blinker < 0 || (w.nowTurning && normDelta > 1.2);
      const turnRight = w.emergency || w.blinker > 0 || (w.nowTurning && normDelta < -1.2);
      const drlLevel = isNight ? 1.0 : this.mood === 'sunset' ? 0.65 : 0.25;
      const tailRunLevel = isNight ? 0.88 : this.mood === 'sunset' ? 0.42 : 0.0;
      const playerLights: CarLightState = {
        braking: p.braking,
        turnLeft,
        turnRight,
        blinkOn,
        blinkPhase,
        reverse: w.gear === GEAR_R,
        headlightsOn: isNight,
        flashLevel: w.flashLevel,
        taillightsOn: p.braking || tailRunLevel > 0,
        drlLevel,
        tailRunLevel,
      };
      this.drawCar(
        p.kind,
        renderPlayer.cx,
        renderPlayer.cy,
        180 - renderPlayer.angle,
        p.braking,
        p.wheelHeight,
        pInfo.wheelFront,
        pInfo.wheelBack,
        pInfo.wheelWidthRatio,
        renderPlayer.angDistance,
        mirrored,
        true,
        playerLights,
        hoodOnly,
        false,
        this.activePlayerRig
      );
    }

    // 3D Indian center road dividers & rectangular short perimeter walls in all scenes (frustum & shadow-box culled)
    for (let cx = x0; cx <= x1; cx++) {
      const tx = cx * 140;
      const inRoadX = Math.abs(tx - camPos[0]) <= farRoadCull;
      const inShadowX = !mirrored && Math.abs(tx - shX) <= TILE_SHADOW_REACH;
      for (let cy = y0; cy <= y1; cy++) {
        const tz = cy * 140;
        if (!inRoadX || Math.abs(tz - camPos[2]) > farRoadCull) continue;
        _tileGroundSphere.center.set(tx, 0.5, tz);
        const inShadowBox = shadowsEnabled && inShadowX && Math.abs(tz - shZ) <= TILE_SHADOW_REACH;
        if (!_frustum.intersectsSphere(_tileGroundSphere) && !inShadowBox) continue;
        this.drawMesh(this.a.indianDividerGeo, divMat, tx, 0, tz, 0, 1, 1, 1, 0, inShadowBox, true);
        const wallGeo = w.mission === Mission.OpenWorld ? this.a.shortWallOpenGeo : this.a.shortWallGeo;
        this.drawMesh(wallGeo, wallMat, tx, 0, tz, 0, 1, 1, 1, 0, inShadowBox, true);
      }
    }

    // Characters at end of crash / VIP drop-off
    if (radius === 1) {
      const t = w.travelTime;
      if (w.driver.active) {
        const d = w.driver.rect.c;
        const m1 = Math.trunc(1.5 * t) % 2 === 0;
        const m2 = Math.trunc(t + 0.5) % 2 === 0;
        this.drawMesh(geo[m1 ? 9 : 8], em[8], d.x, 0, d.y - 0.8, 0, 1, 1, 1, 0, true, true);
        this.drawMesh(geo[m2 ? 11 : 10], em[10], d.x, 0, d.y + 0.8, 180, 1, 1, 1, 0, true, true);
      }
      if (w.professor.active) {
        const pr = w.professor.rect;
        const alt = Math.trunc(t + 0.5) % 2 === 0;
        const m1 = alt ? 15 : 14;
        const m2 = alt ? 17 : 16;
        if (pr.hy > pr.hx) {
          this.drawMesh(geo[m1], em[8], pr.c.x + 0.8, 0, pr.c.y, 270, 1, 1, 1, 0, true, true);
          this.drawMesh(geo[m2], em[11], pr.c.x - 0.8, 0, pr.c.y, 90, 1, 1, 1, 0, true, true);
        } else {
          this.drawMesh(geo[m1], em[8], pr.c.x, 0, pr.c.y - 0.8, 0, 1, 1, 1, 0, true, true);
          this.drawMesh(geo[m2], em[11], pr.c.x, 0, pr.c.y + 0.8, 180, 1, 1, 1, 0, true, true);
        }
      }
    }

    if (!mirrored && this.playerHeroRoot && this.carEnvProbe.isEnabled()) {
      const useOcc = Boolean(occludeTarget);
      this.carEnvProbe.update(
        this.renderer,
        this.scene,
        p.cx,
        1.05,
        p.cy,
        this.mood,
        this.skyDome,
        this.elapsed,
        camPos,
        this.playerHeroRoot,
        () => this.a.romanDistrict.setCameraOcclusion(useOcc, camPos, occludeTarget ?? undefined),
        () => this.a.romanDistrict.setCameraOcclusion(false)
      );
    }

    if (!mirrored) {
      // Save main-pass car rig end indices so subsequent mirror passes use separate rig slots (no material thrashing)
      this.suvMainEnd = this.suvPoolIdx;
      this.bentleyMainEnd = this.bentleyPoolIdx;
      for (let ci = 0; ci < this.highPolyPools.length; ci++) {
        this.highPolyMainEnd[ci] = this.highPolyPoolIdx[ci];
      }
    }

    let needShadowUpdate = !mirrored && shadowsEnabled;
    if (needShadowUpdate) {
      // Static city shadow map only rebuilds when the texel-snapped anchor crosses threshold
      // or when nearby barricades / end-scene characters / mood change.
      let sig = isNight ? 0x51a7e1 : 0x1a3b7c;
      if (w.barricades.length > 0) {
        for (let bi = 0; bi < w.barricades.length; bi++) {
          const b = w.barricades[bi];
          if (!b.active) continue;
          const bdx = b.rect.c.x - shX;
          const bdz = b.rect.c.y - shZ;
          if (bdx * bdx + bdz * bdz < 64 * 64) {
            sig ^= (Math.round(b.rect.c.x * 10) * 12582917 + Math.round(b.rect.c.y * 10) * 3145739 + bi * 131);
          }
        }
      }
      if (radius === 1) {
        if (w.driver.active) sig ^= (Math.round(w.driver.rect.c.x * 10) * 83492791) ^ 0x2d4e6f;
        if (w.professor.active) sig ^= (Math.round(w.professor.rect.c.x * 10) * 297121507) ^ 0x7a1c3e;
      }
      sig |= 0;
      if (!shadowAnchorMoved && !this.shadowDirty && sig === this.lastShadowSig) {
        needShadowUpdate = false;
      } else {
        this.lastShadowSig = sig;
      }
    }

    const prevPom = rd.envGlobals.uPomActive.value;
    if (mirrored) rd.envGlobals.uPomActive.value = 0.0;
    this.renderWithViewport(vp, clearBg, true, needShadowUpdate, !mirrored);
    if (mirrored) {
      rd.envGlobals.uPomActive.value = prevPom;
      if (this.mood === 'night') {
        this.nightRig.setMirrorPass(false);
      }
    }
  }

  private vpCss(g: Gfx, vx: number, vyFromBottom: number, vw: number, vh: number): [number, number, number, number] {
    const bottom = g.screenH - (g.oy + g.sh * g.k);
    return [g.ox + vx * g.k, bottom + vyFromBottom * g.k, vw * g.k, vh * g.k];
  }

  renderCarSelect(w: World, t: number, rightDriver: boolean, g: Gfx, drifts: DriftMarks): void {
    this.smokeSystem.mesh.visible = false;
    const a = t * 0.1;
    const s = rightDriver ? 1 : -1;
    const pos: [number, number, number] = [s * (4.8 - 10 * Math.cos(a)) + 1960, 3, 1984 - 10 * Math.sin(a)];
    this.makeCam(36, 2, 340, pos, [w.player.cx, 0.5, w.player.cy], [0, 1, 0], g.vw / g.sh);
    this.renderWorld(w, rightDriver, pos, 1, this.vpCss(g, 0, 0, g.vw, g.sh), false, drifts, true, [w.player.cx, 1.0, w.player.cy]);
  }

  renderRace(
    w: World,
    rightDriver: boolean,
    mode: number,
    cameraMode: number,
    modeTime: number,
    successCam: [number, number, number],
    showBack: boolean,
    showLeft: boolean,
    showRight: boolean,
    g: Gfx,
    drifts: DriftMarks,
    interp?: RenderInterpState | null
  ): void {
    let pos: [number, number, number];
    let radius = 0;
    let vp: [number, number, number, number];

    const now = performance.now();
    const rawRigDt = this.lastRigTime > 0 ? (now - this.lastRigTime) / 1000 : 1 / 60;
    this.lastRigTime = now;
    const paused = mode === 4;

    const activeInterp = mode !== 5 && mode !== 6 ? interp ?? null : null;
    const rp: PlayerPose = activeInterp
      ? interpolatePlayerPose(activeInterp.prev.player, w.player, activeInterp.alpha, this.interpPlayer)
      : w.player;

    // The calibrated cockpit view must stay rigid; suspension/braking camera
    // motion is used only by the exterior chase cameras.
    const useRig = this.cameraRigEnabled && mode !== 5 && mode !== 6 && cameraMode !== 4;
    if (!paused) {
      this.activePlayerRig = useRig
        ? this.chassisDyn.update(w, rp, rawRigDt, true, mode)
        : RIG_NEUTRAL;
    } else if (!useRig) {
      this.activePlayerRig = RIG_NEUTRAL;
    }
    if (!useRig) {
      // Clear stored spring velocity too, so re-entering chase view cannot
      // reapply stale braking / suspension motion from the cockpit session.
      this.chassisDyn.reset(rp.angle);
    }

    if (mode === 5 && (w.mission === Mission.Vip || w.mission === Mission.Parking)) {
      const f4 = Math.min(modeTime + 15, 20);
      const p = w.player;
      pos = [p.cx - Math.cos(0.3 * modeTime) * f4, 0.2 * f4, p.cy + f4 * Math.sin(0.3 * modeTime)];
      this.makeCam(20, 5, 340, pos, [p.cx, 1, p.cy], [0, 1, 0], g.vw / g.sh);
      vp = this.vpCss(g, 0, 0, g.vw, g.sh);
      radius = 1;
    } else if (mode === 5) {
      const p = w.player;
      pos = successCam;
      this.makeCam(25, 1, 340, pos, [p.cx, 1, p.cy], [0, 1, 0], g.vw / g.sh);
      vp = this.vpCss(g, 0, 0, g.vw, g.sh);
      radius = 1;
    } else if (mode === 6) {
      const f4 = Math.min(modeTime + 15, 20);
      const p = w.player;
      pos = [p.cx - Math.cos(0.3 * modeTime) * f4, 0.2 * f4, p.cy + f4 * Math.sin(0.3 * modeTime)];
      this.makeCam(20, 5, 340, pos, [p.cx, 1, p.cy], [0, 1, 0], g.vw / g.sh);
      vp = this.vpCss(g, 0, 0, g.vw, g.sh);
      radius = 1;
    } else if (cameraMode === 4) {
      const info = getCar(w.player.kind);
      const eye = info.eye;
      const eh = info.eyeHeight + (COCKPIT_EYE_LIFT[w.player.kind] ?? 0.06);
      const camOut = paused && useRig
        ? this.cameraDyn.out
        : this.cameraDyn.solveCockpit(w, rp, rightDriver, eye, eh, this.activePlayerRig, rawRigDt, useRig, mode);
      pos = camOut.pos;
      if (g.sh >= 400) {
        this.makeCam(camOut.fov, camOut.near, 340, camOut.pos, camOut.tgt, camOut.up, 1.47);
        vp = this.vpCss(g, 0, 86, g.vw, (g.vw * 17) / 25);
      } else {
        this.makeCam(camOut.fov, camOut.near, 340, camOut.pos, camOut.tgt, camOut.up, g.vw / g.sh);
        vp = this.vpCss(g, 0, 86, g.vw, g.sh);
      }
    } else {
      const camOut = paused && useRig
        ? this.cameraDyn.out
        : this.cameraDyn.solveChase(w, rp, cameraMode, this.activePlayerRig, rawRigDt, useRig, mode);
      pos = camOut.pos;
      this.makeCam(camOut.fov, camOut.near, 340, camOut.pos, camOut.tgt, camOut.up, g.vw / g.sh);
      vp = this.vpCss(g, 0, 0, g.vw, g.sh);
    }

    const inCockpit = cameraMode === 4 && mode !== 5 && mode !== 6;
    if (!paused) {
      this.smokeSystem.update(w, rp, rawRigDt, mode, inCockpit);
    }
    this.smokeSystem.mesh.visible = this.smokeSystem.enabled && this.smokeSystem.activeCount > 0;
    const occludeTarget: [number, number, number] | null =
      inCockpit ? null : [rp.cx, 1.35, rp.cy];
    this.renderWorld(
      w,
      rightDriver,
      pos,
      radius,
      vp,
      false,
      drifts,
      true,
      occludeTarget,
      false,
      inCockpit,
      activeInterp
    );

    // Mirrors drawn directly into scissor viewports above the main scene
    if (showBack) this.renderMirror(w, rightDriver, 0, g, drifts, rp, activeInterp);
    if (showLeft) this.renderMirror(w, rightDriver, 1, g, drifts, rp, activeInterp);
    if (showRight) this.renderMirror(w, rightDriver, 2, g, drifts, rp, activeInterp);
  }

  private renderMirror(
    w: World,
    rightDriver: boolean,
    which: number,
    g: Gfx,
    drifts: DriftMarks,
    rp: PlayerPose,
    interp: RenderInterpState | null
  ): void {
    const p = w.player;
    const eh = getCar(p.kind).eyeHeight;
    let pos: [number, number, number];
    let tgt: [number, number, number];
    let fov: number;
    let near: number;
    let aspect: number;
    let left: number;
    let top: number;
    let vw: number;
    let vh: number;

    if (which === 0) {
      pos = [rp.x * -1.5 + rp.cx * 2.5, eh, rp.y * -1.5 + rp.cy * 2.5];
      tgt = [rp.cx * -1.5 + rp.x * 2.5, eh, rp.cy * -1.5 + rp.y * 2.5];
      fov = 15;
      near = 4;
      aspect = -2.5;
      left = 275;
      top = 0;
      vw = 250;
      vh = 75;
    } else {
      const sx = -(rp.cy - rp.y);
      const sy = rp.cx - rp.x;
      const k = (p.halfWidth * 1.42) / p.pitch;
      const sgn = which === 1 ? -1 : 1;
      pos = [rp.x * -0.5 + rp.cx * 1.5 + sgn * sx * k, eh - 0.2, rp.y * -0.5 + rp.cy * 1.5 + sgn * sy * k];
      tgt = [rp.cx * -0.5 + rp.x * 1.5 + sgn * sx * k, eh - 0.2, rp.cy * -0.5 + rp.y * 1.5 + sgn * sy * k];
      fov = 30;
      near = 0.1;
      aspect = -1.5;
      left = which === 1 ? 175 : 550;
      top = 25;
      vw = 75;
      vh = 50;
    }

    const vx = left + g.off(left + vw / 2, top + vh / 2);
    const vyFromBottom = g.sh - (top + vh);
    // Tighter mirror far plane matches graphics mode and atmospheric fog while cutting off-distance draws
    const backFar =
      this.graphicsMode === 'smooth' ? 95 :
      this.graphicsMode === 'balanced' ? 125 : 155;
    const sideFar =
      this.graphicsMode === 'smooth' ? 60 :
      this.graphicsMode === 'balanced' ? 80 : 100;
    const mirrorFar = which === 0
      ? (this.mood === 'night' ? Math.min(backFar, 115) : backFar)
      : (this.mood === 'night' ? Math.min(sideFar, 80) : sideFar);
    this.makeCam(fov, near, mirrorFar, pos, tgt, [0, 1, 0], aspect);
    this.renderWorld(w, rightDriver, pos, 0, this.vpCss(g, vx, vyFromBottom, vw, vh), true, drifts, true, null, true, false, interp);
  }

  renderGarageCar(g: Gfx, kind: number): void {
    this.resetScene();
    this.smokeSystem.mesh.visible = false;
    this.a.romanDistrict.setCameraOcclusion(false);
    this.scene.fog = null;
    this.skyDome.mesh.visible = false;
    this.advanceElapsed();
    this.updateSunAnchor(0, 0, true);
    this.shadowDirty = true;

    const prevEnv = this.scene.environment;
    const prevEnvInt = this.scene.environmentIntensity;
    this.nightRig.setActive(false);
    this.a.suvCar.setNightMode(false);
    this.a.bentleyCar.setNightMode(false);
    for (const hc of this.a.highPolyCars) hc?.setNightMode(false);
    this.scene.environment = this.garageEnv;
    this.scene.environmentIntensity = 1.15;
    this.carEnvProbe.setStudioMode(true);

    const camPos: [number, number, number] = [0, 4.75, 21.5];
    this.makeCam(13, 4, 36, camPos, [0, 1.15, 0], [0, 1, 0], 1.6);
    const info = getCar(kind);
    const yawDeg = 326 + Math.sin(this.elapsed * 0.42) * 14;
    const showroomLights: CarLightState = {
      braking: false,
      turnLeft: false,
      turnRight: false,
      blinkOn: false,
      blinkPhase: 0,
      reverse: false,
      headlightsOn: false,
      taillightsOn: true,
      drlLevel: 0.65,
      tailRunLevel: 0.35,
    };
    this.drawCar(kind, 0, 0, yawDeg, false, info.wheelHeight, info.wheelFront, info.wheelBack, info.wheelWidthRatio, 0, false, true, showroomLights);

    const vp = this.vpCss(g, g.shift, 0, 800, 500);
    this.renderWithViewport(vp, true, false, false, true);

    this.carEnvProbe.setStudioMode(false);
    const restoreNight = this.mood === 'night';
    this.a.suvCar.setNightMode(restoreNight);
    this.a.bentleyCar.setNightMode(restoreNight);
    for (const hc of this.a.highPolyCars) hc?.setNightMode(restoreNight);
    this.nightRig.setActive(restoreNight);
    this.scene.environment = prevEnv;
    this.scene.environmentIntensity = prevEnvInt;
  }

  dispose(): void {
    this.nightRig.dispose(this.scene);
    this.smokeSystem.dispose();
    this.post.dispose();
    this.carEnvProbe.dispose();
    this.skyDome.dispose();
    this.garageEnv.dispose();
    for (const tex of this.envCache.values()) tex.dispose();
    this.envCache.clear();
    for (const m of this.envMats) m.dispose();
    for (const m of this.envMatsMirror) m.dispose();
    this.indianDividerMat.dispose();
    this.indianDividerMatMirror.dispose();
    this.shortWallMat.dispose();
    this.shortWallMatMirror.dispose();
    this.a.dispose();
    this.renderer.dispose();
  }
}
