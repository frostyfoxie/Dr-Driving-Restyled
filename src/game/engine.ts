import { getCar, PLAYER_CARS, PURCHASABLE_CARS } from '../core/cars';
import {
  ACHIEVEMENTS,
  baseExpForLevel,
  bestCarId,
  buyCar,
  buyCoin,
  classForRating,
  EXCHANGE_RATES,
  levelForExp,
  Outcome,
  rentCar,
  repairCar,
  repairCost,
  upgradeCar,
  upgradeCost,
} from '../core/economy';
import { clamp, javaRound } from '../core/math';
import { Mission, MISSION_NAMES } from '../core/mission';
import { CAR_PAINT_LOCK_NOTE, normalizeHexColor, resolveCarPaintHex } from '../core/paint';
import { captureWorldPose, copyWorldPoseInto, WorldPoseSnapshot } from '../core/renderPose';
import {
  GRAPHICS_MODE_LABELS,
  loadSave,
  SaveGame,
  ScenePreference,
  storeSave,
  VALID_GRAPHICS_MODES,
} from '../core/save';
import { Phase, Session, SessionInput, WHEEL_KEY_RATE } from '../core/session';
import { World } from '../core/world';
import { Assets, loadAssets } from './assets';
import { AudioPlayer, Snd } from './audio';
import { BFont, Gfx } from './gfx';
import { PAD_ANALOG, PAD_BUTTON, PAD_CLICK, PAD_GEAR, Pads } from './pad';
import { DriftMarks, SceneRenderer } from './scene';
import { MOOD_ORDER, MOOD_PRESETS } from './sky';
import * as S from './sprites';

const SP = {
  WHEEL: 0,
  ACCEL: 1,
  BRAKE: 2,
  GEAR: 3,
  CAMERA: 4,
  BLINKER_L: 5,
  BLINKER_R: 6,
  EMERGENCY: 7,
  MENU: 8,
  MIRROR_BACK: 9,
  MIRROR_LEFT: 10,
  MIRROR_RIGHT: 11,
  RACE: 12,
  REPAIR: 13,
  BACK_TO_MENU: 14,
  MISSION_L: 15,
  MISSION_R: 16,
  CAR_L: 17,
  CAR_R: 18,
  LEADERBOARDS: 19,
  ACHIEVEMENTS: 20,
  CANCEL_SEARCH: 21,
  MENU_MAIN: 22,
  CARGO: 23,
  STORE: 24,
  OPTIONS: 25,
  STAGE_START: 26,
  PROFILE_L: 27,
  PROFILE_R: 28,
  SCROLL: 29,
  ONLINE: 30,
  ONLINE_FRIEND: 31,
  ONLINE_CHANNEL: 32,
  BUY_CAR: 33,
  RENT_CAR: 34,
  DIALOG_OK: 35,
  DIALOG_CANCEL: 36,
  DIALOG_CONFIRM: 37,
  FPS: 38,
  PAUSE_RESUME: 39,
  PAUSE_SETTINGS: 40,
  PAUSE_BACK: 41,
  CREDIT_PORTED: 42,
  CREDIT_REDESIGNED: 43,
  HIGH_BEAM: 44,
};

const CLASS_NAMES = ['A CLASS', 'B CLASS', 'C CLASS', 'S CLASS'];
const ABILITY_NAMES = ['Engine', 'Brake', 'Tire', 'Fuel', 'Comfort', 'Durability'];
const COLOR_GREEN = '#91d019';
const COLOR_RED = '#e9510e';
const DARK = '#0d0d0d';

function tabY(): number {
  return 112;
}
function tabDy(sh: number): number {
  return tabY() - sh * 0.35;
}

function carStatus(save: SaveGame, c: number): string {
  const info = getCar(c);
  if (save.hasCar[c] && c < PURCHASABLE_CARS) return 'Owned';
  if (c < PURCHASABLE_CARS || save.carRent[c] <= 0) {
    return info.price < 0 ? `${-info.price} Coin` : `${info.price} Gold`;
  }
  return save.carRent[c] < 1000 ? `${save.carRent[c]}m left` : `${Math.trunc(save.carRent[c] / 1000)}km left`;
}

export interface GaragePaintState {
  visible: boolean;
  carIndex: number;
  carName: string;
  color: string;
  isCustom: boolean;
  lockNote: string;
}

export class GameEngine {
  private bgCanvas: HTMLCanvasElement;
  private glCanvas: HTMLCanvasElement;
  private hudCanvas: HTMLCanvasElement;
  private bgCtx: CanvasRenderingContext2D;
  private hudCtx: CanvasRenderingContext2D;

  private gfx: Gfx;
  private bgGfx: Gfx;
  private bf = BFont.ui();
  private bfb = BFont.menu();
  private assets: Assets | null = null;
  private scene: SceneRenderer | null = null;
  private audio = new AudioPlayer();

  private save: SaveGame;
  private world: World;
  private session: Session | null = null;
  private pads = new Pads();
  private drifts = new DriftMarks();

  private mode = 0; // 0 loading
  private lastMode = 8;
  private settingsFromPause = false;
  private modeTime = 0;
  private appTime = 0;
  private loadFrac = 0;
  private loadLogo: HTMLImageElement | null = null;
  private loadBg: HTMLImageElement | null = null;

  private cargoCar = 0;
  private cargoAbility = [10, 10, 10, 10, 10, 10];
  private cargoUpgrade = [0, 0, 0, 0, 0, 0];
  private tabCargo = { scroll: -340, drag: 0 };
  private tabOption = { scroll: -130, drag: 0 };
  private tabStore = { scroll: -130, drag: 0 };
  private profileView = 0;
  private fling = 0;
  private wheelNotches = 0;
  private wheelZoom = 1;
  private lastSh = 0;

  private dialog = { question: false, action: 0, info1: 0, info2: 0, str1: '', str2: '' };
  private result = { lastCoin: 0, lastExp: 0, lastGold: 0, reward: 0, newRecord: false, lastRecord: 0, record: 0 };
  private renderCoin = 0;
  private renderGold = 0;
  private movingCoin = { visible: false, alive: 0, x: 0, y: 0 };
  private effectTurn = { visible: false, alive: 0, x: 400, y: 0, rate: 0 };
  private cameraMode = 4;
  private snapCoin = 0;
  private snapExp = 0;
  private snapGold = 0;
  private successCam: [number, number, number] = [0, 4, 0];
  private help = false;
  private paceTimer = 0;

  // Input
  private keysDown = new Set<string>();
  private keysPressed = new Set<string>();
  private activePointers = new Map<number, [number, number][]>();
  private clock = 0;
  private lastTime = 0;
  private acc = 0;
  private prevWorldPose: WorldPoseSnapshot | null = null;
  private rafId = 0;
  private disposed = false;
  private bgDrawn = true;

  private onKeyDownBound: (e: KeyboardEvent) => void;
  private onKeyUpBound: (e: KeyboardEvent) => void;
  private onPointerDownBound: (e: PointerEvent) => void;
  private onPointerMoveBound: (e: PointerEvent) => void;
  private onPointerUpBound: (e: PointerEvent) => void;
  private onWheelBound: (e: WheelEvent) => void;
  private onResizeBound: () => void;
  private onContextBound: (e: Event) => void;
  private loopBound: (now: number) => void;
  private onGarageChange?: (state: GaragePaintState) => void;

  constructor(
    bgCanvas: HTMLCanvasElement,
    glCanvas: HTMLCanvasElement,
    hudCanvas: HTMLCanvasElement,
    onGarageChange?: (state: GaragePaintState) => void
  ) {
    this.bgCanvas = bgCanvas;
    this.glCanvas = glCanvas;
    this.hudCanvas = hudCanvas;
    this.onGarageChange = onGarageChange;
    this.bgCtx = bgCanvas.getContext('2d')!;
    this.hudCtx = hudCanvas.getContext('2d')!;
    this.gfx = new Gfx(this.hudCtx);
    this.bgGfx = new Gfx(this.bgCtx);

    this.loadBg = new Image();
    this.loadBg.src = '/assets/aistudio/intro_a06abd57.png';

    this.save = loadSave();
    this.renderCoin = this.save.coin;
    this.renderGold = this.save.gold;
    this.cargoCar = bestCarId(this.save);
    this.world = new World(this.cargoCar);
    this.world.initMap(this.save);
    this.gfx.scale = Gfx.scaleFor(this.save.guiSize);
    this.bgGfx.scale = this.gfx.scale;

    this.onKeyDownBound = this.onKeyDown.bind(this);
    this.onKeyUpBound = this.onKeyUp.bind(this);
    this.onPointerDownBound = this.onPointerDown.bind(this);
    this.onPointerMoveBound = this.onPointerMove.bind(this);
    this.onPointerUpBound = this.onPointerUp.bind(this);
    this.onWheelBound = this.onWheel.bind(this);
    this.onResizeBound = this.handleResize.bind(this);
    this.onContextBound = (e: Event) => e.preventDefault();
    this.loopBound = this.loop.bind(this);

    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('resize', this.onResizeBound);
    hudCanvas.addEventListener('pointerdown', this.onPointerDownBound);
    window.addEventListener('pointermove', this.onPointerMoveBound);
    window.addEventListener('pointerup', this.onPointerUpBound);
    window.addEventListener('pointercancel', this.onPointerUpBound);
    hudCanvas.addEventListener('wheel', this.onWheelBound, { passive: false });
    hudCanvas.addEventListener('contextmenu', this.onContextBound);

    this.handleResize();
    this.layoutPads();
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.loopBound);

    this.boot();
  }

  private async boot(): Promise<void> {
    try {
      const [assets] = await Promise.all([
        loadAssets((frac, logo) => {
          this.loadFrac = frac;
          if (logo) this.loadLogo = logo;
        }),
        this.audio.loadAll(),
      ]);
      if (this.disposed) return;
      this.loadFrac = 0.97;
      this.assets = assets;
      this.scene = new SceneRenderer(this.glCanvas, assets);
      this.scene.setGraphicsMode(this.save.graphicsMode);
      this.world.setGraphicsTrafficTarget(this.save.graphicsMode);
      const initialMood = this.resolveSceneMood(this.save.sceneMood);
      this.scene.setMood(initialMood);
      this.world.isNightContext = initialMood === 'night';
      this.scene.setLiveReflections(this.save.liveReflections);
      this.scene.setCameraRigEnabled(this.save.cameraRig);
      this.scene.setSmokeEnabled(this.save.smoke);
      this.scene.applyCarColors(this.save.carColors);
      this.handleResize();
      this.loadFrac = 1.0;
      this.enterMode(8);
    } catch (e) {
      console.error('Failed to load Dr. Driving assets:', e);
    }
  }

  private resolveSceneMood(pref: ScenePreference) {
    if (pref === 'random') {
      return MOOD_ORDER[Math.floor(Math.random() * MOOD_ORDER.length)];
    }
    return pref;
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.clearTimeout(this.paceTimer);
    this.audio.stopAllLoops();
    this.audio.setLoop(Snd.Music, false, 0);
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('resize', this.onResizeBound);
    this.hudCanvas.removeEventListener('pointerdown', this.onPointerDownBound);
    window.removeEventListener('pointermove', this.onPointerMoveBound);
    window.removeEventListener('pointerup', this.onPointerUpBound);
    window.removeEventListener('pointercancel', this.onPointerUpBound);
    this.hudCanvas.removeEventListener('wheel', this.onWheelBound);
    this.hudCanvas.removeEventListener('contextmenu', this.onContextBound);
    if (this.scene) this.scene.dispose();
    else this.assets?.dispose();
  }

  private handleResize(): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (const c of [this.bgCanvas, this.hudCanvas]) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
      c.style.width = `${w}px`;
      c.style.height = `${h}px`;
    }
    this.bgCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.hudCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.glCanvas.style.width = `${w}px`;
    this.glCanvas.style.height = `${h}px`;
    this.gfx.layout(w, h);
    this.bgGfx.layout(w, h);
    this.scene?.resize(w, h, dpr);
  }

  private layoutPads(): void {
    this.gfx.layout(window.innerWidth, window.innerHeight);
    this.bgGfx.scale = this.gfx.scale;
    this.bgGfx.layout(window.innerWidth, window.innerHeight);
    const sh = this.gfx.sh;
    this.lastSh = sh;
    const sw = 800;
    const cw = 400;
    const ch = sh / 2;
    let z = 1.0;
    this.wheelZoom = Math.sqrt(z);
    if (ch < 180) this.wheelZoom *= 0.9;
    z = this.wheelZoom;

    const p = this.pads;
    p.setPad(SP.WHEEL, PAD_ANALOG, -1, 800 - 16 - 104 * z, sh - z * 101, 150, 150);
    p.setPad(SP.ACCEL, PAD_BUTTON, -1, 152, sh - 64, 56, 115);
    p.setPad(SP.BRAKE, PAD_BUTTON, -1, 48, sh - 42, 58, 80);
    p.setPad(SP.GEAR, PAD_GEAR, -1, sw - 64, ch - 108, 88, 112);
    p.setPad(SP.CAMERA, PAD_CLICK, -1, 31, 24, 64, 52);
    p.setPad(SP.BLINKER_L, PAD_CLICK, -1, 326, sh - 74, 38, 40);
    p.setPad(SP.BLINKER_R, PAD_CLICK, -1, 470, sh - 74, 38, 40);
    p.setPad(SP.EMERGENCY, PAD_CLICK, -1, 398, sh - 74, 38, 40);
    p.setPad(SP.HIGH_BEAM, PAD_CLICK, -1, 398, sh - 34, 20, 20);
    p.setPad(SP.MENU, PAD_CLICK, -1, cw, (4 * sh) / 8, 90, sh / 8);
    p.setPad(SP.MIRROR_BACK, PAD_CLICK, -1, cw, 60, 120, 60);
    p.setPad(SP.MIRROR_LEFT, PAD_CLICK, -1, cw - 200, 60, 45, 60);
    p.setPad(SP.MIRROR_RIGHT, PAD_CLICK, -1, cw + 200, 60, 45, 60);
    p.setPad(SP.RACE, PAD_CLICK, 29, 768, sh - 35, 60, 48);
    p.setPad(SP.REPAIR, PAD_CLICK, -1, cw, Math.floor(sh * 0.7), 140, 35);
    p.setPad(SP.BACK_TO_MENU, PAD_CLICK, 12, 32, sh - 35, 40, 48);
    p.setPad(SP.MISSION_L, PAD_CLICK, 23, 250, sh - 35, 80, 40);
    p.setPad(SP.MISSION_R, PAD_CLICK, 24, 550, sh - 35, 80, 40);
    p.setPad(SP.CAR_L, PAD_CLICK, 18, 180, sh * 0.5, 60, 45);
    p.setPad(SP.CAR_R, PAD_CLICK, 19, 620, sh * 0.5, 60, 45);
    p.setPad(SP.LEADERBOARDS, PAD_CLICK, 15, 40, tabY() + 50, 32, 35);
    p.setPad(SP.ACHIEVEMENTS, PAD_CLICK, 14, 112, tabY() + 50, 32, 35);
    p.setPad(SP.CANCEL_SEARCH, PAD_CLICK, -1, 520, sh - 23, 23, 23);
    p.setPad(SP.MENU_MAIN, PAD_CLICK, 4, 50, sh - 24, 48, 48);
    p.setPad(SP.CARGO, PAD_CLICK, 5, 150, sh - 24, 48, 48);
    p.setPad(SP.STORE, PAD_CLICK, 6, 250, sh - 24, 48, 48);
    p.setPad(SP.OPTIONS, PAD_CLICK, 7, 350, sh - 24, 48, 48);
    p.setPad(SP.STAGE_START, PAD_CLICK, 8, 720, sh - 35, 80, 40);
    p.setPad(SP.PROFILE_L, PAD_CLICK, 18, 120, sh * 0.7 + 2 + tabDy(sh), 60, 50);
    p.setPad(SP.PROFILE_R, PAD_CLICK, 19, 680, sh * 0.7 + 2 + tabDy(sh), 60, 50);
    p.setPad(SP.SCROLL, PAD_CLICK, -1, 400, tabY(), 400, 100);
    p.setPad(SP.ONLINE, PAD_CLICK, -1, 270, tabY(), 100, 85);
    p.setPad(SP.ONLINE_FRIEND, PAD_CLICK, -1, 480, tabY(), 100, 85);
    p.setPad(SP.ONLINE_CHANNEL, PAD_CLICK, -1, 690, tabY(), 100, 85);
    p.setPad(SP.BUY_CAR, PAD_CLICK, 45, cw, sh * 0.7 + 2 + tabDy(sh), 100, 35);
    p.setPad(SP.RENT_CAR, PAD_CLICK, 46, cw, sh * 0.7 + 2 + tabDy(sh), 100, 35);
    p.setPad(SP.DIALOG_OK, PAD_CLICK, 28, cw + 150, ch + 40, 100, 35);
    p.setPad(SP.DIALOG_CANCEL, PAD_CLICK, 27, cw - 150, ch + 40, 100, 35);
    p.setPad(SP.DIALOG_CONFIRM, PAD_CLICK, 28, cw, ch + 40, 100, 35);
    p.setPad(SP.FPS, PAD_CLICK, -1, sw - 24, 24, 24, 24);
    p.setPad(SP.PAUSE_RESUME, PAD_CLICK, -1, cw, ch - 26, 150, 22);
    p.setPad(SP.PAUSE_SETTINGS, PAD_CLICK, -1, cw, ch + 28, 150, 22);
    p.setPad(SP.PAUSE_BACK, PAD_CLICK, 12, 32, sh - 35, 40, 48);
    const creditBaseY = sh * 0.68 + tabDy(sh) - 34;
    const creditStep = 28;
    p.setPad(SP.CREDIT_PORTED, PAD_CLICK, -1, 540, creditBaseY + creditStep * 2, 110, 14);
    p.setPad(SP.CREDIT_REDESIGNED, PAD_CLICK, -1, 540, creditBaseY + creditStep * 3, 110, 14);
    this.adjustWheelPosition();
  }

  private adjustWheelPosition(): void {
    const z = this.wheelZoom;
    const s = this.save;
    const p = this.pads.p;
    if (!s.accelDisabled) {
      p[SP.ACCEL].x = 800 - 80;
      p[SP.BRAKE].x = 80;
      p[SP.GEAR].x = 800 - 64;
      p[SP.CAMERA].x = 40;
      p[SP.CAMERA].rx = 40;
    } else if (!s.leftWheel) {
      p[SP.WHEEL].x = 800 - 16 - z * 104;
      p[SP.ACCEL].x = 152;
      p[SP.BRAKE].x = 48;
      p[SP.GEAR].x = 800 - 64;
      p[SP.CAMERA].x = 40;
      p[SP.CAMERA].rx = 40;
    } else {
      p[SP.WHEEL].x = z * 104 + 16;
      p[SP.ACCEL].x = 800 - 48;
      p[SP.BRAKE].x = 800 - 152;
      p[SP.GEAR].x = 64;
      p[SP.CAMERA].x = 800 - 40;
      p[SP.CAMERA].rx = 800 - 40;
    }
    for (const i of [SP.WHEEL, SP.ACCEL, SP.BRAKE, SP.GEAR]) p[i].rx = p[i].x;
  }

  private sfx(s: Snd, vol: number): void {
    this.audio.enabled = !this.save.soundDisabled;
    this.audio.play(s, vol);
  }

  private updateMusic(): void {
    this.audio.enabled = true;
    this.audio.setLoop(Snd.Music, !this.save.musicDisabled, 0.2);
  }

  private stopRaceSounds(): void {
    this.audio.stopAllLoops();
  }

  private onKeyDown(e: KeyboardEvent): void {
    this.audio.unlock();
    const code = e.code;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab'].includes(code)) {
      e.preventDefault();
    }
    if (!this.keysDown.has(code)) {
      this.keysPressed.add(code);
    }
    this.keysDown.add(code);
  }

  private onKeyUp(e: KeyboardEvent): void {
    this.keysDown.delete(e.code);
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    this.wheelNotches -= Math.sign(e.deltaY);
  }

  private onPointerDown(e: PointerEvent): void {
    this.audio.unlock();
    if (this.mode === 0) return;
    this.setAnchor();
    try {
      this.hudCanvas.setPointerCapture(e.pointerId);
    } catch {
      // ignore if synthetic/unsupported
    }
    const [x, y] = this.gfx.toVirtual(e.clientX, e.clientY);
    this.activePointers.set(e.pointerId, [[this.clock, x]]);
    this.pads.onBegan(x, y, e.pointerId);
  }

  private onPointerMove(e: PointerEvent): void {
    const [x, y] = this.gfx.toVirtual(e.clientX, e.clientY);
    if (this.mode === 11) {
      const p1 = this.pads.p[SP.CREDIT_PORTED];
      const p2 = this.pads.p[SP.CREDIT_REDESIGNED];
      const over =
        (p1.active && Math.abs(x - p1.x) <= p1.szx && Math.abs(y - p1.y) <= p1.szy) ||
        (p2.active && Math.abs(x - p2.x) <= p2.szx && Math.abs(y - p2.y) <= p2.szy);
      this.hudCanvas.style.cursor = over ? 'pointer' : '';
    } else if (this.hudCanvas.style.cursor) {
      this.hudCanvas.style.cursor = '';
    }
    const samples = this.activePointers.get(e.pointerId);
    if (!samples || this.mode === 0) return;
    this.setAnchor();
    samples.push([this.clock, x]);
    if (samples.length > 12) samples.shift();
    this.pads.onMoved(x, y, e.pointerId);
  }

  private onPointerUp(e: PointerEvent): void {
    const samples = this.activePointers.get(e.pointerId);
    if (!samples) return;
    this.activePointers.delete(e.pointerId);
    this.setAnchor();
    const [x, y] = this.gfx.toVirtual(e.clientX, e.clientY);
    if (this.mode === 9 || this.mode === 10 || this.mode === 11) {
      const first = samples.find((s) => this.clock - s[0] < 0.12);
      const last = samples[samples.length - 1];
      if (first && last) {
        const dt = Math.max(last[0] - first[0], 1 / 60);
        const vPhys = ((last[1] - first[1]) / dt) * 2.4;
        if (Math.abs(vPhys) > 130) this.fling = vPhys;
      }
    }
    this.pads.onEnded(x, y, e.pointerId);
  }

  private pressed(code: string): boolean {
    return this.keysPressed.has(code);
  }
  private down(code: string): boolean {
    return this.keysDown.has(code);
  }
  private pressPad(i: number): void {
    if (this.pads.p[i].active) this.pads.p[i].clicked = true;
  }

  private enterMode(m: number): void {
    this.fling = 0;
    this.modeTime = 0;
    this.lastMode = this.mode;
    this.mode = m;
    const p = this.pads;
    switch (m) {
      case 1:
        p.clear();
        for (const i of [SP.REPAIR, SP.MISSION_L, SP.MISSION_R, SP.CAR_L, SP.CAR_R, SP.RACE, SP.BACK_TO_MENU]) {
          p.activate(i);
        }
        if (this.world.carMode >= PURCHASABLE_CARS && this.save.carRent[Math.min(this.world.carMode, 31)] < 1) {
          this.world.carMode = bestCarId(this.save);
        }
        if (this.save.sceneMood === 'random' && this.scene) {
          this.scene.setMood(this.resolveSceneMood('random'));
        }
        this.world.initMap(this.save);
        break;
      case 2:
        p.clear();
        this.adjustWheelPosition();
        if (this.save.accelDisabled) p.activate(SP.WHEEL);
        for (const i of [SP.ACCEL, SP.BRAKE, SP.GEAR, SP.CAMERA, SP.MIRROR_BACK, SP.MIRROR_LEFT, SP.MIRROR_RIGHT, SP.BLINKER_L, SP.BLINKER_R, SP.EMERGENCY, SP.HIGH_BEAM, SP.MENU]) {
          p.activate(i);
        }
        this.sfx(Snd.Start, 0.3);
        break;
      case 3:
        if (this.save.accelDisabled) p.activate(SP.WHEEL);
        for (const i of [SP.ACCEL, SP.BRAKE, SP.GEAR, SP.CAMERA, SP.MENU, SP.BLINKER_L, SP.BLINKER_R, SP.EMERGENCY, SP.HIGH_BEAM]) {
          p.activate(i);
        }
        p.deactivate(SP.RACE);
        p.deactivate(SP.BACK_TO_MENU);
        break;
      case 4:
        for (const i of [SP.WHEEL, SP.ACCEL, SP.BRAKE, SP.GEAR, SP.MENU, SP.BLINKER_L, SP.BLINKER_R, SP.EMERGENCY, SP.HIGH_BEAM]) {
          p.deactivate(i);
        }
        p.hide(SP.CAMERA);
        p.hide(SP.SCROLL);
        p.hide(SP.FPS);
        p.hide(SP.PAUSE_BACK);
        p.hide(SP.CREDIT_PORTED);
        p.hide(SP.CREDIT_REDESIGNED);
        p.activate(SP.PAUSE_RESUME);
        p.activate(SP.PAUSE_SETTINGS);
        p.activate(SP.RACE);
        p.activate(SP.BACK_TO_MENU);
        this.stopRaceSounds();
        break;
      case 5:
      case 6:
        this.stopRaceSounds();
        p.clear();
        break;
      case 8:
        p.clear();
        for (const i of [SP.PROFILE_L, SP.PROFILE_R, SP.ONLINE, SP.ONLINE_FRIEND, SP.ONLINE_CHANNEL, SP.LEADERBOARDS, SP.ACHIEVEMENTS, SP.CARGO, SP.STORE, SP.OPTIONS, SP.STAGE_START]) {
          p.activate(i);
        }
        break;
      case 9:
        p.clear();
        for (const i of [SP.SCROLL, SP.PROFILE_L, SP.PROFILE_R]) p.activate(i);
        {
          const c = this.cargoCar;
          if (c < PURCHASABLE_CARS) {
            p.hide(SP.RENT_CAR);
            if (this.save.hasCar[c]) p.hide(SP.BUY_CAR);
            else p.show(SP.BUY_CAR);
          } else if (this.save.carRent[c] > 0) {
            p.hide(SP.BUY_CAR);
            p.hide(SP.RENT_CAR);
          } else {
            p.show(SP.RENT_CAR);
          }
        }
        for (const i of [SP.MENU_MAIN, SP.STORE, SP.OPTIONS, SP.STAGE_START]) p.activate(i);
        break;
      case 10:
        p.clear();
        for (const i of [SP.SCROLL, SP.MENU_MAIN, SP.CARGO, SP.OPTIONS, SP.STAGE_START]) p.activate(i);
        break;
      case 11:
        p.clear();
        if (this.settingsFromPause) {
          for (const i of [SP.SCROLL, SP.FPS, SP.PAUSE_BACK, SP.CREDIT_PORTED, SP.CREDIT_REDESIGNED]) p.activate(i);
        } else {
          for (const i of [SP.SCROLL, SP.FPS, SP.MENU_MAIN, SP.CARGO, SP.STORE, SP.STAGE_START, SP.CREDIT_PORTED, SP.CREDIT_REDESIGNED]) p.activate(i);
        }
        break;
      case 12:
        p.deactivateAll();
        break;
    }
    this.emitGarageState();
  }

  private emitGarageState(): void {
    if (!this.onGarageChange) return;
    const c = this.cargoCar;
    const saved = normalizeHexColor(this.save.carColors[c]);
    this.onGarageChange({
      visible: this.mode === 9,
      carIndex: c,
      carName: getCar(c).name,
      color: resolveCarPaintHex(c, this.save.carColors),
      isCustom: saved !== null,
      lockNote: CAR_PAINT_LOCK_NOTE[c] ?? '',
    });
  }

  setCarColor(hex: string): void {
    const clean = normalizeHexColor(hex);
    if (!clean) return;
    const c = this.cargoCar;
    this.save.carColors[c] = clean;
    storeSave(this.save);
    this.scene?.setCarColor(c, clean);
    this.sfx(Snd.Click, 0.35);
    this.emitGarageState();
  }

  resetCarColor(): void {
    const c = this.cargoCar;
    if (!this.save.carColors[c]) return;
    this.save.carColors[c] = '';
    storeSave(this.save);
    this.scene?.setCarColor(c, null);
    this.sfx(Snd.Click, 0.35);
    this.emitGarageState();
  }

  private setDialog(question: boolean, action: number, info1: number, info2: number): void {
    const d = { question, action, info1, info2, str1: '', str2: '' };
    if (question) {
      if (action === 0) d.str1 = 'Would you like to buy car?';
      else if (action === 1) d.str1 = 'Would you like to upgrade?';
      else if (action === 2) {
        d.str1 = 'Would you like to buy Coin?';
        d.str2 = `Price : ${info2} Gold`;
      } else if (action === 3) d.str1 = 'Would you like to purchase Gold?';
      else if (action === 4) {
        d.str1 = 'Not enough Coin.';
        d.str2 = 'Would you like to buy Coin?';
      } else if (action === 5) {
        d.str1 = 'Not enough Gold.';
        d.str2 = 'Would you like to purchase Gold?';
      } else if (action === 6) d.str1 = 'Would you like to rent car?';
    } else {
      if (action === 0) d.str1 = 'Not enough Gold.';
      else if (action === 1) d.str1 = 'You can not upgrade anymore.';
      else if (action === 2) {
        d.str1 = 'Not enough driver level';
        d.str2 = 'to upgrade.';
      } else if (action === 11) d.str1 = 'Purchases are not available in this version.';
      else if (action === 12) {
        const n = this.save.achievement.filter(Boolean).length;
        d.str1 = 'Achievements';
        d.str2 = `${n} / ${ACHIEVEMENTS.length} unlocked`;
      } else if (action === 13) {
        d.str1 = 'Online features are not available';
        d.str2 = 'in this offline web build.';
      }
    }
    this.dialog = d;
    this.enterMode(12);
  }

  private setAnchor(): void {
    const menu = this.mode >= 8 && this.mode <= 12;
    this.gfx.anchor = menu || (this.mode >= 1 && this.mode <= 6);
    const y = tabY();
    this.gfx.lthr = this.mode >= 8 && this.mode <= 11 ? 360 : 250;
    this.gfx.band = menu ? [y - 88, y + 88] : [0, 0];
    this.bgGfx.anchor = this.gfx.anchor;
    this.bgGfx.lthr = this.gfx.lthr;
    this.bgGfx.band = this.gfx.band;
  }

  private scheduleNextFrame(): void {
    if (this.disposed) return;
    if (this.scene?.isSoftwareGl) {
      const gl = this.scene.renderer.getContext() as WebGL2RenderingContext;
      const sync = typeof gl.fenceSync === 'function'
        ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
        : null;
      if (sync) gl.flush();
      const poll = () => {
        if (this.disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.ALREADY_SIGNALED;
        if (state === gl.UNSIGNALED) {
          this.paceTimer = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          this.paceTimer = window.setTimeout(() => this.loop(performance.now()), 80);
        }
      };
      this.paceTimer = window.setTimeout(poll, 5);
    } else {
      this.rafId = requestAnimationFrame(this.loopBound);
    }
  }

  private loop(now: number): void {
    if (this.disposed) return;
    const rawDt = Math.min(0.1, Math.max(0, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.acc += rawDt;
    const step = 1 / 60;
    let steps = 0;
    while (this.acc >= step && steps < 4) {
      if ((this.mode === 2 || this.mode === 3) && this.session) {
        if (!this.prevWorldPose) {
          this.prevWorldPose = captureWorldPose(this.session.world);
        } else {
          copyWorldPoseInto(this.session.world, this.prevWorldPose);
        }
      }
      this.update(step);
      this.keysPressed.clear();
      this.wheelNotches = 0;
      this.acc -= step;
      steps++;
    }
    if (steps >= 4 && this.acc >= step) this.acc = 0;
    this.draw(clamp(this.acc / step, 0, 1));
    this.scheduleNextFrame();
  }

  private update(dt: number): void {
    if (!this.assets || this.mode === 0) return;
    this.setAnchor();
    this.clock += dt;
    this.modeTime += dt;
    this.appTime += dt;
    if (Math.abs(this.gfx.sh - this.lastSh) > 0.01) this.layoutPads();
    this.keyboardToPads();
    this.updateMusic();

    switch (this.mode) {
      case 1: this.processCarSelect(dt); break;
      case 2:
      case 3: this.raceFrame(dt); break;
      case 4: this.processPause(); break;
      case 5:
        this.raceFrame(dt);
        this.processSuccess();
        break;
      case 6: this.processEnding(); break;
      case 8: this.processTabProfile(); break;
      case 9: this.processTabCargo(); break;
      case 10: this.processTabStore(); break;
      case 11: this.processTabOption(); break;
      case 12: this.processDialog(); break;
    }

    if (this.pads.getClicked(SP.STAGE_START)) {
      this.settingsFromPause = false;
      this.world.changeMissionRandom();
      if (this.mode === 9 && this.cargoCar < PLAYER_CARS) {
        const c = this.cargoCar;
        const owned = c < PURCHASABLE_CARS ? this.save.hasCar[c] : this.save.carRent[c] > 0;
        if (owned) this.world.carMode = c;
      }
      this.enterMode(1);
    } else if (this.pads.getClicked(SP.MENU_MAIN)) {
      this.settingsFromPause = false;
      this.enterMode(8);
    } else if (this.pads.getClicked(SP.CARGO)) {
      this.settingsFromPause = false;
      this.enterMode(9);
    } else if (this.pads.getClicked(SP.STORE)) {
      this.settingsFromPause = false;
      this.enterMode(10);
    } else if (this.pads.getClicked(SP.OPTIONS)) {
      this.settingsFromPause = false;
      this.enterMode(11);
    }

    if (this.pads.clickPending) {
      this.pads.clickPending = false;
      this.sfx(Snd.Click, 0.4);
    }

    if (this.movingCoin.visible) {
      this.movingCoin.alive += dt;
      if (this.movingCoin.alive > 0.5) this.movingCoin.visible = false;
      else {
        const t = this.movingCoin.alive;
        this.movingCoin.x = 200 * t - 100;
        this.movingCoin.y = (t - 0.3) * (t - 0.3) * 3000 - 120;
      }
    }
    if (this.effectTurn.visible) {
      this.effectTurn.alive += dt;
      const t = this.effectTurn.alive;
      if (t > 2.0) this.effectTurn.visible = false;
      else if (t > 0.5) this.effectTurn.y = 0;
      else this.effectTurn.y = (t - 0.4) * (t - 0.4) * 2000 - 20;
    }
  }

  private keyboardToPads(): void {
    if (this.pressed('KeyL') && this.scene) {
      const next = this.scene.cycleMood();
      this.save.sceneMood = next;
      storeSave(this.save);
    }
    if (this.pressed('KeyH') && this.mode !== 2 && this.mode !== 3) {
      this.help = !this.help;
    }
    if (this.mode >= 8 && this.mode <= 11) {
      if (this.mode === 11 && this.settingsFromPause) {
        if (this.pressed('Escape')) {
          this.pressPad(SP.PAUSE_BACK);
          return;
        }
        const sc = this.tabOption;
        if (this.pressed('ArrowLeft')) sc.scroll = clamp(sc.scroll - 210, -130, 1990);
        if (this.pressed('ArrowRight')) sc.scroll = clamp(sc.scroll + 210, -130, 1990);
        return;
      }
      if (this.pressed('Tab')) {
        const tabs = [8, 9, 10, 11];
        const idx = tabs.indexOf(this.mode);
        const next = this.down('ShiftLeft') || this.down('ShiftRight') ? (idx + 3) % 4 : (idx + 1) % 4;
        this.enterMode(tabs[next]);
        return;
      }
      if (this.pressed('Space')) this.pressPad(SP.STAGE_START);
      if (this.mode === 8) {
        if (this.pressed('Enter')) this.pressPad(SP.STAGE_START);
        if (this.pressed('ArrowLeft')) this.pressPad(SP.PROFILE_L);
        if (this.pressed('ArrowRight')) this.pressPad(SP.PROFILE_R);
      } else if (this.mode === 9) {
        if (this.pressed('ArrowLeft')) this.pressPad(SP.PROFILE_L);
        if (this.pressed('ArrowRight')) this.pressPad(SP.PROFILE_R);
        if (this.pressed('Enter')) {
          this.pressPad(SP.BUY_CAR);
          this.pressPad(SP.RENT_CAR);
        }
      } else {
        const sc = this.mode === 10 ? this.tabStore : this.tabOption;
        const hi = this.mode === 10 ? 360 : 1990;
        if (this.pressed('ArrowLeft')) sc.scroll = clamp(sc.scroll - 210, -130, hi);
        if (this.pressed('ArrowRight')) sc.scroll = clamp(sc.scroll + 210, -130, hi);
      }
    } else if (this.mode === 12) {
      if (this.pressed('Enter') || this.pressed('KeyY') || this.pressed('Space')) {
        this.pressPad(SP.DIALOG_OK);
        this.pressPad(SP.DIALOG_CONFIRM);
      }
      if (this.pressed('Escape') || this.pressed('KeyN')) {
        this.pressPad(SP.DIALOG_CANCEL);
        this.pressPad(SP.DIALOG_CONFIRM);
      }
    } else if (this.mode === 1) {
      if (this.pressed('ArrowLeft') || this.pressed('KeyA')) this.pressPad(SP.CAR_L);
      if (this.pressed('ArrowRight') || this.pressed('KeyD')) this.pressPad(SP.CAR_R);
      if (this.pressed('ArrowUp') || this.pressed('KeyW')) this.pressPad(SP.MISSION_L);
      if (this.pressed('ArrowDown') || this.pressed('KeyS')) this.pressPad(SP.MISSION_R);
      if (this.pressed('KeyR')) this.pressPad(SP.REPAIR);
      if (this.pressed('Enter') || this.pressed('Space')) this.pressPad(SP.RACE);
      if (this.pressed('Escape')) this.pressPad(SP.BACK_TO_MENU);
    } else if (this.mode === 4) {
      if (this.pressed('Escape') || this.pressed('KeyP') || this.pressed('Enter')) this.pressPad(SP.PAUSE_RESUME);
      if (this.pressed('KeyQ')) this.pressPad(SP.BACK_TO_MENU);
    } else if (this.mode === 5 || this.mode === 6) {
      if (this.pressed('Enter') || this.pressed('Space')) this.pressPad(SP.RACE);
      if (this.pressed('Escape')) this.pressPad(SP.BACK_TO_MENU);
    }
  }

  private cardKey(): number | null {
    const keys = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6'];
    for (let i = 0; i < keys.length; i++) if (this.pressed(keys[i])) return i;
    return null;
  }

  private processCarSelect(dt: number): void {
    const p = this.world.player;
    if (p.cy < 1984) {
      const step = (1984 - p.cy) * dt;
      p.cy += step;
      p.angDistance += step * p.angVelocity;
      p.cellX = javaRound(p.cx / 140);
      p.cellY = javaRound(p.cy / 140);
    }
    if (this.pads.getClicked(SP.BACK_TO_MENU)) {
      this.enterMode(8);
    } else if (this.pads.getClicked(SP.CAR_L)) {
      this.world.changeCar(-1, this.save);
    } else if (this.pads.getClicked(SP.CAR_R)) {
      this.world.changeCar(1, this.save);
    } else if (this.pads.getClicked(SP.REPAIR)) {
      if (repairCar(this.save, this.world.carMode) !== null) storeSave(this.save);
    } else if (this.pads.getClicked(SP.MISSION_L)) {
      this.world.changeMission(-1);
    } else if (this.pads.getClicked(SP.MISSION_R)) {
      this.world.changeMission(1);
    } else if (this.pads.getClicked(SP.RACE)) {
      this.startRace();
    }
  }

  private startRace(): void {
    this.cargoCar = this.world.carMode;
    this.world.prepareRace(this.save);
    this.drifts.clear();
    this.result = { lastCoin: 0, lastExp: 0, lastGold: 0, reward: 0, newRecord: false, lastRecord: 0, record: 0 };
    this.session = new Session(this.world);
    this.prevWorldPose = captureWorldPose(this.world);
    this.scene?.resetCameraRig(this.world);
    this.cameraMode = 4;
    this.enterMode(2);
  }

  private raceFrame(dt: number): void {
    const s = this.session;
    if (!s) {
      this.enterMode(8);
      return;
    }
    const gp = this.pads.p[SP.GEAR];
    let gear: number | null = null;
    if (gp.on && gp.active && s.world.speed < 12) {
      gear = gp.cy < -40 ? 0 : gp.cy < 0 ? 1 : gp.cy < 40 ? 2 : 3;
    }
    if (this.pressed('Digit1')) gear = 0;
    if (this.pressed('Digit2')) gear = 1;
    if (this.pressed('Digit3')) gear = 2;
    if (this.pressed('Digit4')) gear = 3;

    const steerDir = (this.down('ArrowRight') || this.down('KeyD') ? 1 : 0) - (this.down('ArrowLeft') || this.down('KeyA') ? 1 : 0);
    const wp = this.pads.p[SP.WHEEL];
    let wheel = wp.angle;
    if (steerDir !== 0 && s.phase === Phase.Playing) {
      wheel = clamp(wheel + steerDir * WHEEL_KEY_RATE * dt, -540, 540);
    }
    s.wheelAngle = wheel;
    const wheelHeld = (wp.on && wp.active) || steerDir !== 0;
    const wheelClick = wp.clicked && wp.active;
    wp.clicked = false;

    const input: SessionInput = {
      accel: (this.pads.p[SP.ACCEL].on && this.pads.p[SP.ACCEL].active) || this.down('ArrowUp') || this.down('KeyW'),
      brake: (this.pads.p[SP.BRAKE].on && this.pads.p[SP.BRAKE].active) || this.down('ArrowDown') || this.down('KeyS'),
      steer: 0,
      wheelHeld,
      horn: wheelClick || this.pressed('Space'),
      flash: this.pads.getClicked(SP.HIGH_BEAM) || this.pressed('KeyF'),
      flashHeld: this.down('KeyF') || (this.pads.p[SP.HIGH_BEAM].on && this.pads.p[SP.HIGH_BEAM].active),
      blinkerLeft: this.pads.getClicked(SP.BLINKER_L) || this.pressed('KeyQ'),
      blinkerRight: this.pads.getClicked(SP.BLINKER_R) || this.pressed('KeyE'),
      hazard: this.pads.getClicked(SP.EMERGENCY) || this.pressed('KeyH'),
      camera: this.pads.getClicked(SP.CAMERA) || this.pressed('KeyC'),
      gear,
      mirrorBack: this.pads.getClicked(SP.MIRROR_BACK) || this.pressed('KeyB'),
      mirrorLeft: this.pads.getClicked(SP.MIRROR_LEFT) || this.pressed('KeyZ'),
      mirrorRight: this.pads.getClicked(SP.MIRROR_RIGHT) || this.pressed('KeyX'),
      pause:
        (s.phase === Phase.Starting || s.phase === Phase.Playing) &&
        (this.pads.getClicked(SP.MENU) || this.pressed('Escape') || this.pressed('KeyP')),
    };

    const wasOver = s.isOver();
    if (s.phase === Phase.Starting || s.phase === Phase.Playing) {
      this.snapCoin = this.save.coin;
      this.snapExp = this.save.driverExp;
      this.snapGold = this.save.gold;
    }

    const events = s.frame(dt, input, this.save);
    wp.angle = s.wheelAngle;
    this.cameraMode = s.cameraMode;
    if (s.world.drifting) {
      const p = s.world.player;
      this.drifts.push({ x: p.x, y: p.y, angle: 180 - p.angle });
    }

    for (const ev of events) {
      if (ev.type === 'horn') this.sfx(Snd.Horn, 1);
      else if (ev.type === 'brakeSound') this.sfx(Snd.Brake, 0.2);
      else if (ev.type === 'crash') this.sfx(Snd.Crash, 0.25);
      else if (ev.type === 'coin') {
        this.sfx(Snd.Submission, 1);
        this.movingCoin.visible = true;
        this.movingCoin.alive = 0;
      } else if (ev.type === 'turnRating') {
        this.effectTurn.visible = true;
        this.effectTurn.alive = 0;
        this.effectTurn.x = 400;
        this.effectTurn.y = this.gfx.sh - 120;
        this.effectTurn.rate = ev.rate;
      } else if (ev.type === 'won') {
        this.sfx(Snd.Clap, 1);
        const p = s.world.player;
        this.successCam = [
          p.cx + p.v.x * 0.9 + s.world.currDir.y * 16,
          4,
          p.cy + p.v.y * 0.9 + s.world.currDir.x * 16,
        ];
      }
    }

    const w = s.world;
    w.isNightContext = this.scene?.getMood() === 'night';
    this.audio.enabled = !this.save.soundDisabled;
    const live = s.phase === Phase.Starting || s.phase === Phase.Playing;
    this.audio.setLoop(Snd.Engine, live, 0.6);
    this.audio.loopVolume(Snd.Engine, 0.25 + 0.45 * Math.min(1, w.speed / 25));
    this.audio.setLoop(Snd.Blinker, live && (w.blinker !== 0 || w.emergency), 0.4);
    this.audio.setLoop(Snd.Drift, live && w.drifting, 0.4);

    const overNow = !wasOver && s.isOver();
    const wantMode =
      s.phase === Phase.Starting ? 2 :
      s.phase === Phase.Playing ? 3 :
      s.phase === Phase.Paused ? 4 :
      s.phase === Phase.Success ? 5 : 6;
    if (wantMode !== this.mode && (this.mode !== 5 || wantMode === 5)) {
      this.enterMode(wantMode);
    }
    if (overNow && s.result) {
      this.result.lastCoin = this.snapCoin;
      this.result.lastExp = this.snapExp;
      this.result.lastGold = this.snapGold;
      if (s.result.success) {
        this.result.reward = s.result.success.rewardCoins;
        this.result.newRecord = s.result.success.newRecord;
        this.result.lastRecord = s.result.success.previousRecord;
        this.result.record = s.result.success.record;
      }
      storeSave(this.save);
    }
  }

  private processPause(): void {
    if (this.pads.getClicked(SP.RACE) || this.pads.getClicked(SP.PAUSE_RESUME)) {
      this.settingsFromPause = false;
      if (this.session) {
        this.session.frame(0, {
          accel: false, brake: false, steer: 0, wheelHeld: true,
          horn: false, blinkerLeft: false, blinkerRight: false, hazard: false,
          camera: false, gear: null, mirrorBack: false, mirrorLeft: false, mirrorRight: false,
          pause: true,
        }, this.save);
      }
      this.enterMode(3);
    } else if (this.pads.getClicked(SP.PAUSE_SETTINGS)) {
      this.settingsFromPause = true;
      this.enterMode(11);
    } else if (this.pads.getClicked(SP.BACK_TO_MENU)) {
      this.settingsFromPause = false;
      this.leaveRace();
      this.world.changeMissionRandom();
      this.enterMode(1);
    }
  }

  private leaveRace(): void {
    this.stopRaceSounds();
    this.prevWorldPose = null;
    if (this.session) {
      this.world = this.session.world;
      this.session = null;
    }
    storeSave(this.save);
  }

  private processSuccess(): void {
    if (this.modeTime > 2.5) {
      this.pads.activate(SP.RACE);
      this.pads.activate(SP.BACK_TO_MENU);
    }
    if (this.pads.getClicked(SP.RACE)) {
      this.leaveRace();
      this.world.changeMissionRandom();
      this.enterMode(1);
    } else if (this.pads.getClicked(SP.BACK_TO_MENU)) {
      this.leaveRace();
      this.enterMode(8);
    }
  }

  private processEnding(): void {
    if (this.modeTime > 1.5) {
      this.pads.activate(SP.RACE);
      this.pads.activate(SP.BACK_TO_MENU);
    }
    if (this.pads.getClicked(SP.RACE)) {
      this.leaveRace();
      this.enterMode(1);
    } else if (this.pads.getClicked(SP.BACK_TO_MENU)) {
      this.leaveRace();
      this.enterMode(8);
    }
  }

  private scrollDrag(sc: { scroll: number; drag: number }, lo: number, hi: number): void {
    const pad = this.pads.p[SP.SCROLL];
    if (pad.on) {
      this.fling = this.fling * 0.5 + (sc.drag - pad.cpx + pad.cx) * 80;
      sc.drag = pad.cpx - pad.cx;
    } else {
      sc.scroll -= this.fling * 0.01;
      sc.scroll = clamp(sc.scroll - this.wheelNotches * 105, lo, hi);
      sc.drag = 0;
    }
    this.fling = Math.abs(this.fling) > 100 ? this.fling * 0.95 : 0;
  }

  private scrollTap(sc: { scroll: number; drag: number }, lo: number, hi: number): number | null {
    const key = this.cardKey();
    const pad = this.pads.p[SP.SCROLL];
    if (pad.clicked) {
      pad.clicked = false;
      const d = pad.cpx - pad.cx;
      sc.scroll = clamp(sc.scroll + d, lo, hi);
      if (d > -10 && d < 10) {
        return Math.trunc((sc.scroll + pad.cpx + 1555) / 210) - 5;
      }
    }
    return key;
  }

  private processTabProfile(): void {
    if (this.pads.getClicked(SP.ONLINE) || this.pads.getClicked(SP.ONLINE_FRIEND) || this.pads.getClicked(SP.ONLINE_CHANNEL)) {
      this.setDialog(false, 13, 0, 0);
      return;
    }
    if (this.pads.getClicked(SP.PROFILE_L)) this.profileView = (this.profileView + 2) % 3;
    if (this.pads.getClicked(SP.PROFILE_R)) this.profileView = (this.profileView + 1) % 3;
    if (this.pads.getClicked(SP.ACHIEVEMENTS)) this.setDialog(false, 12, 0, 0);
    if (this.pads.getClicked(SP.LEADERBOARDS)) this.setDialog(false, 13, 0, 0);
  }

  private processTabCargo(): void {
    const c = this.cargoCar;
    const info = getCar(c);
    for (let i = 0; i < 6; i++) {
      this.cargoAbility[i] += (info.ability[i] - this.cargoAbility[i]) * 0.1;
      this.cargoUpgrade[i] += (this.save.upgrade[c][i] - this.cargoUpgrade[i]) * 0.1;
    }
    this.scrollDrag(this.tabCargo, -340, 360);
    const tap = this.scrollTap(this.tabCargo, -340, 360);
    if (tap !== null && tap >= 0 && tap < 6) {
      const lvl = this.save.upgrade[c][tap];
      if (lvl > 9) { this.setDialog(false, 1, 0, 0); return; }
      if (lvl > this.save.driverLevel) { this.setDialog(false, 2, 0, 0); return; }
      const cost = upgradeCost(this.save, c, tap);
      if (cost !== null) {
        if (cost > this.save.coin) this.setDialog(true, 4, 0, 0);
        else this.setDialog(true, 1, c, tap);
        return;
      }
    }
    if (this.pads.getClicked(SP.BUY_CAR) && !this.save.hasCar[c]) {
      const price = info.price;
      const have = price < 0 ? this.save.coin : this.save.gold;
      const need = price < 0 ? -price : price;
      if (need <= have) this.setDialog(true, 0, c, 0);
      else this.setDialog(true, price < 0 ? 4 : 5, 0, 0);
      return;
    }
    if (this.pads.getClicked(SP.RENT_CAR) && this.save.carRent[c] < 1 && c >= PURCHASABLE_CARS) {
      const price = info.price;
      const have = price < 0 ? this.save.coin : this.save.gold;
      const need = price < 0 ? -price : price;
      if (need <= have) this.setDialog(true, 6, c, 0);
      else this.setDialog(true, price < 0 ? 4 : 5, 0, 0);
      return;
    }
    let delta = 0;
    if (this.pads.getClicked(SP.PROFILE_L)) delta = -1;
    if (this.pads.getClicked(SP.PROFILE_R)) delta = 1;
    if (delta !== 0) {
      this.cargoCar = (this.cargoCar + delta + PLAYER_CARS) % PLAYER_CARS;
      const nc = this.cargoCar;
      if (this.save.hasCar[nc] || this.save.carRent[nc] > 0) {
        this.pads.hide(SP.BUY_CAR);
        this.pads.hide(SP.RENT_CAR);
      } else if (nc < PURCHASABLE_CARS) {
        this.pads.show(SP.BUY_CAR);
        this.pads.hide(SP.RENT_CAR);
      } else {
        this.pads.show(SP.RENT_CAR);
        this.pads.hide(SP.BUY_CAR);
      }
      this.emitGarageState();
    }
  }

  private processTabStore(): void {
    this.scrollDrag(this.tabStore, -130, 360);
    const tap = this.scrollTap(this.tabStore, -130, 360);
    if (tap !== null) {
      if (tap >= 0 && tap <= 2) {
        const [coins, g] = EXCHANGE_RATES[tap];
        if (this.save.gold < g) this.setDialog(false, 0, 0, 0);
        else this.setDialog(true, 2, coins, g);
      } else if (tap >= 3 && tap <= 5) {
        this.setDialog(false, 11, 0, 0);
      }
    }
  }

  private openExternalLink(url: string): void {
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  private processTabOption(): void {
    if (this.settingsFromPause && this.pads.getClicked(SP.PAUSE_BACK)) {
      this.settingsFromPause = false;
      this.hudCanvas.style.cursor = '';
      this.enterMode(4);
      return;
    }
    if (this.pads.getClicked(SP.CREDIT_PORTED)) {
      this.openExternalLink('https://github.com/krishnassh');
      return;
    }
    if (this.pads.getClicked(SP.CREDIT_REDESIGNED)) {
      this.openExternalLink('https://github.com/frostyfoxie');
      return;
    }
    const tap = this.scrollTap(this.tabOption, -130, 1990);
    if (tap !== null) {
      const s = this.save;
      if (tap === 0) {
        const nextIdx = (VALID_GRAPHICS_MODES.indexOf(s.graphicsMode) + 1) % VALID_GRAPHICS_MODES.length;
        s.graphicsMode = VALID_GRAPHICS_MODES[nextIdx];
        this.scene?.setGraphicsMode(s.graphicsMode);
        this.world.setGraphicsTrafficTarget(s.graphicsMode);
        this.handleResize();
      } else if (tap === 1) {
        s.liveReflections = !s.liveReflections;
        this.scene?.setLiveReflections(s.liveReflections);
      } else if (tap === 2) {
        const scenePrefs: ScenePreference[] = ['random', ...MOOD_ORDER];
        const nextIdx = (scenePrefs.indexOf(s.sceneMood) + 1) % scenePrefs.length;
        const next = scenePrefs[nextIdx];
        s.sceneMood = next;
        const resolved = this.resolveSceneMood(next);
        this.scene?.setMood(resolved);
        this.world.isNightContext = resolved === 'night';
      } else if (tap === 3) {
        s.cameraRig = !s.cameraRig;
        this.scene?.setCameraRigEnabled(s.cameraRig);
      } else if (tap === 4) {
        s.smoke = !s.smoke;
        this.scene?.setSmokeEnabled(s.smoke);
      } else if (tap === 5) s.musicDisabled = !s.musicDisabled;
      else if (tap === 6) s.soundDisabled = !s.soundDisabled;
      else if (tap === 7) {
        if (!s.accelDisabled) { s.accelDisabled = true; s.leftWheel = false; }
        else if (s.leftWheel) { s.accelDisabled = false; s.leftWheel = false; }
        else s.leftWheel = true;
        this.adjustWheelPosition();
      } else if (tap === 8) {
        s.wheelSensitivity = s.wheelSensitivity >= 4 ? -4 : s.wheelSensitivity + 1;
      } else if (tap === 9) s.rightDriver = !s.rightDriver;
      else if (tap === 10) s.showYard = !s.showYard;
      else if (tap === 11) {
        s.guiSize = (s.guiSize + 1) % 3;
        this.gfx.scale = Gfx.scaleFor(s.guiSize);
        this.lastSh = 0;
      }
      storeSave(this.save);
    }
    this.scrollDrag(this.tabOption, -130, 1990);
  }

  private processDialog(): void {
    if (!this.pads.getClicked(SP.DIALOG_OK)) {
      if (this.pads.getClicked(SP.DIALOG_CANCEL) || this.pads.getClicked(SP.DIALOG_CONFIRM)) {
        this.enterMode(this.lastMode);
        return;
      }
      if (this.modeTime > 0.2) {
        if (this.dialog.question) {
          this.pads.activate(SP.DIALOG_OK);
          this.pads.activate(SP.DIALOG_CANCEL);
        } else if (this.modeTime > 3.0) {
          this.enterMode(this.lastMode);
        } else {
          this.pads.activate(SP.DIALOG_CONFIRM);
        }
      }
      return;
    }
    const d = this.dialog;
    const back = this.lastMode;
    if (d.action === 0) {
      if (buyCar(this.save, d.info1)) this.world.carMode = d.info1;
      storeSave(this.save);
      this.enterMode(back);
    } else if (d.action === 1) {
      upgradeCar(this.save, d.info1, d.info2);
      storeSave(this.save);
      this.enterMode(back);
    } else if (d.action === 2) {
      buyCoin(this.save, d.info1, d.info2);
      storeSave(this.save);
      this.enterMode(back);
    } else if (d.action === 3) {
      this.enterMode(back);
      this.setDialog(false, 11, 0, 0);
    } else if (d.action === 4) {
      this.tabStore.scroll = -130;
      this.enterMode(10);
    } else if (d.action === 5) {
      this.tabStore.scroll = 520;
      this.enterMode(10);
    } else if (d.action === 6) {
      if (rentCar(this.save, d.info1)) this.world.carMode = d.info1;
      storeSave(this.save);
      this.enterMode(back);
    } else {
      this.enterMode(back);
    }
  }

  // ------------------------------------------------------------------ rendering

  private draw(interpAlpha = 1): void {
    const sw = window.innerWidth;
    const sh = window.innerHeight;
    this.hudCtx.clearRect(0, 0, sw, sh);
    if (this.bgDrawn) {
      this.bgCtx.clearRect(0, 0, sw, sh);
      this.bgDrawn = false;
    }
    this.setAnchor();
    this.gfx.layout(sw, sh);
    this.bgGfx.layout(sw, sh);

    if (this.mode === 0 || !this.assets) {
      this.renderLoading(Math.round(this.loadFrac * 100));
      return;
    }

    const a = this.assets;
    const sr = this.scene!;

    if (this.mode === 1) {
      sr.renderCarSelect(this.world, this.modeTime * 0.1, this.save.rightDriver, this.gfx, this.drifts);
      this.renderCarSelectHud(a);
    } else if (this.mode >= 2 && this.mode <= 6) {
      const s = this.session;
      if (s) {
        const cam4 = this.cameraMode === 4;
        const gearActive = this.pads.p[SP.GEAR].active;
        const rev = s.world.gear === 1;
        const showBack = cam4 && gearActive && (rev || s.mirrorBack);
        const showLeft = cam4 && gearActive && (rev || s.mirrorLeft);
        const showRight = cam4 && gearActive && (rev || s.mirrorRight);
        const interp =
          (this.mode === 2 || this.mode === 3) && this.prevWorldPose
            ? { prev: this.prevWorldPose, alpha: interpAlpha }
            : null;
        sr.renderRace(
          s.world, this.save.rightDriver, this.mode, this.cameraMode, this.modeTime,
          this.successCam, showBack, showLeft, showRight, this.gfx, this.drifts, interp
        );
        this.renderRaceHud(a, showBack, showLeft, showRight);
        if (this.mode === 4) this.renderPause(a);
        else if (this.mode === 5) this.renderSuccess(a);
        else if (this.mode === 6) this.renderEnding(a);
      }
    } else if (this.mode === 8) {
      sr.clear();
      this.renderTabProfile(a, this.gfx);
      this.renderScreenPad(a, false);
    } else if (this.mode === 9) {
      this.bgDrawn = true;
      this.renderBackground(a, this.bgGfx, 9);
      sr.renderGarageCar(this.gfx, this.cargoCar);
      this.renderTabCargoOverlay(a);
      this.renderScreenPad(a, false);
    } else if (this.mode === 10) {
      sr.clear();
      this.renderTabStore(a);
      this.renderScreenPad(a, false);
    } else if (this.mode === 11) {
      sr.clear();
      this.renderTabOption(a);
      this.renderScreenPad(a, false);
    } else if (this.mode === 12) {
      sr.clear();
      this.renderDialog(a);
    }

    if (this.help) this.renderHelp();
    this.gfx.drawLetterbox();
  }

  private renderLoading(progress: number): void {
    const g = this.gfx;
    const pct = clamp(Math.round(progress), 0, 100);
    const hasBg = this.loadBg ? g.drawCoverImage(this.loadBg) : false;
    if (!hasBg) {
      g.fillScreen('#14171c', 1);
    }
    if (this.loadLogo) {
      g.fillRoundRectVirtual(400, g.sh * 0.44, 156, 96, 16, 'rgba(255, 255, 255, 0.94)', 1, 'rgba(255, 255, 255, 0.65)', 1.5);
      g.h(this.loadLogo, S.SUD, 400, g.sh * 0.44);
    }
    const barW = 256;
    const bx = 400 - barW / 2;
    const by = g.sh * 0.78;
    g.fillRoundRectVirtual(400, by + 14, 156, 56, 14, 'rgba(255, 255, 255, 0.94)', 1, 'rgba(255, 255, 255, 0.65)', 1.5);
    g.setTint('#000000', 1);
    g.drawText(`${pct}%`, 400, by - 20, 0, 17);
    g.fillRectVirtual(400, by, barW / 2, 3.5, '#38a3e3', 1);
    g.fillRectVirtual(bx + pct * 1.28, by, pct * 1.28, 3.5, '#f2ab00', 1);
    g.drawText('Dr. Driving Restyled', 400, by + 24, 0, 19);
    g.setTint('#555555', 1);
    g.drawText('good things take time.', 400, by + 48, 0, 14);
    g.clearTint();
  }

  private easeCounters(): void {
    const dt = 1 / 60;
    this.renderCoin += (this.save.coin - this.renderCoin) * 2 * dt;
    this.renderGold += (this.save.gold - this.renderGold) * 2 * dt;
  }

  private renderBackground(a: Assets, g: Gfx, mode: number): void {
    const sh = g.sh;
    const c = Math.max(g.vw / 800, sh / 640, 1);
    g.e(a.background, S.BACKGROUND, g.cw(), sh - 320 * c, c, c);
    g.pin = 0;
    g.d(a.menu, S.MENU[3], 0, sh - 12, g.vw / 524, 1, 1);
    g.pin = null;
    const map: Record<number, [number, number]> = { 8: [4, 50], 9: [5, 150], 10: [6, 250], 11: [7, 350] };
    const sel = this.settingsFromPause ? undefined : map[mode];
    if (sel) g.e(a.menu, S.MENU[sel[0]], sel[1], sh - 29, 1.25, 1.25);
    if (!this.settingsFromPause) this.renderGoldForMenu(a, g);
  }

  private renderGoldForMenu(a: Assets, g: Gfx): void {
    this.easeCounters();
    const f5 = Math.max(tabY() - 96, 16);
    g.h(a.menu, S.MENU[25], 726, f5);
    g.h(a.menu, S.MENU[26], 74, f5);
    g.setTint(COLOR_GREEN);
    this.bfb.f(g, a.menu, `${Math.round(this.renderCoin)}`, 790, f5, 0.75);
    g.setTint(COLOR_RED);
    this.bfb.f(g, a.menu, `${Math.round(this.renderGold)}`, 138, f5, 0.75);
    g.clearTint();
  }

  private drawGoldHud(a: Assets): void {
    this.easeCounters();
    const g = this.gfx;
    g.h(a.ui, S.UI[3], 726, 16);
    g.h(a.ui, S.UI[4], 74, 16);
    g.setTint(COLOR_GREEN);
    this.bf.f(g, a.ui, `${Math.round(this.renderCoin)}`, 790, 16, 0.75);
    g.setTint(COLOR_RED);
    this.bf.f(g, a.ui, `${Math.round(this.renderGold)}`, 138, 16, 0.75);
    g.clearTint();
  }

  private profileStrings(): [string[], string[]] {
    const s = this.save;
    const dist = (m: number, lim: number) => {
      if (s.showYard) {
        const y = Math.trunc(m * 1.093613);
        return y < lim ? `${y}Yard` : `${Math.trunc(y * 5.68e-4)}Mile`;
      }
      return m < 10000 ? `${m}m` : `${Math.trunc(m * 0.001)}km`;
    };
    if (this.profileView === 1) {
      return [
        ['Accidents', 'Travel Distance', 'Drift Length'],
        [`${s.accidentNo}`, dist(s.travelDistance, 10000), dist(s.driftDistance, 1000)],
      ];
    }
    if (this.profileView === 2) {
      const max = s.showYard
        ? `${Math.trunc(s.maxSpeed * 0.002236936)}mph`
        : `${Math.trunc(s.maxSpeed * 0.0036)}km/h`;
      const avg = s.showYard
        ? `${s.travelSecond > 0 ? Math.trunc((s.travelDistance * 2.236936) / s.travelSecond) : 0}mph`
        : `${s.travelSecond > 0 ? Math.trunc((s.travelDistance * 3.6) / s.travelSecond) : 0}km/h`;
      return [
        ['Perfect Turn', 'Max Speed', 'Avg Speed'],
        [`${s.perfectTurn}`, max, avg],
      ];
    }
    return [
      ['Driver Level', 'Mission Clear', 'Win/Lose'],
      [`${s.driverLevel + 1}`, `${s.missionsClearCount}`, `${s.win} / ${s.lose}`],
    ];
  }

  private renderTabProfile(a: Assets, g: Gfx): void {
    this.renderBackground(a, g, 8);
    const sh = g.sh;
    const f3 = tabY();
    const f4 = this.pads.p[SP.PROFILE_L].y;
    const cw = 400;
    const m = a.menu;
    g.e(m, S.MENU[11], cw, f3 - 86 + 14, g.vw / 100, 0.5);
    g.e(m, S.MENU[11], cw, 86 + f3 - 14, g.vw / 100, 0.5);
    const f6 = clamp((sh / 2) * 0.1 + 15, 25, 50);
    const ys = [f4 - f6, f4, f4 + f6];
    for (const y of ys) g.h(m, S.MENU[39], cw, y);

    const on = this.pads.p[SP.ONLINE];
    g.h(m, S.MENU[2], on.x - 210 - 10, on.y);
    g.h(m, S.MENU[42], on.rx - 10, on.ry);
    g.h(m, S.MENU[41], on.rx - 22 + 6, on.y + 72 - 14);
    const fr = this.pads.p[SP.ONLINE_FRIEND];
    g.h(m, S.MENU[43], fr.rx - 10, fr.ry);
    g.h(m, S.MENU[41], fr.rx - 22 + 6, fr.y + 72 - 14);
    const ch = this.pads.p[SP.ONLINE_CHANNEL];
    g.h(m, S.MENU[44], ch.rx - 10, ch.ry);
    g.h(m, S.MENU[41], ch.rx - 22 + 6, ch.y + 72 - 14);
    g.h(m, S.MENU[2], ch.x + 210 - 10, ch.y);

    g.e(m, S.CLASS[classForRating(this.save.rating)], 76, f3 - 44, 0.5, 0.5);
    const [names, vals] = this.profileStrings();
    for (let i = 0; i < 3; i++) this.bfb.d(g, m, vals[i], cw + 82, ys[i], 0.8);
    g.setTint(COLOR_RED);
    this.bfb.d(g, m, `${this.save.rating + 10000}`, 76, f3 + 2, 1.25);
    g.setTint(COLOR_GREEN);
    for (let i = 0; i < 3; i++) g.drawText(names[i], cw - 82, ys[i], 0, 21, 100);
    g.clearTint();
    g.drawText('Online Match', on.rx - 15, on.ry + 72 - 14, 0, 21, 100);
    g.drawText('vs Friend', fr.rx - 15, fr.ry + 72 - 14, 0, 21, 100);
    g.drawText('Channel', ch.rx - 15, ch.ry + 72 - 14, 0, 21, 100);
  }

  private renderTabCargoOverlay(a: Assets): void {
    const g = this.gfx;
    const m = a.menu;
    const y = this.pads.p[SP.SCROLL].y;
    const f9 = this.tabCargo.scroll + this.tabCargo.drag;
    const c = this.cargoCar;
    const info = getCar(c);
    for (let i = -4; i < 10; i++) {
      const f10 = -f9 + i * 210;
      if (f10 < -100 - g.shift) continue;
      if (f10 > 1010 + g.shift) break;
      g.h(m, S.MENU[2], f10 - 8, y);
      if (i > -2 && i < 6) g.h(m, S.MENU[41], f10 - 20.5 + 5, y + 72 - 14);
      if (i === -1) {
        this.bfb.d(g, m, CLASS_NAMES[c % 4], f10, y - 26, 0.5);
        g.h(m, S.MENU[40], f10, y);
        this.bfb.d(g, m, carStatus(this.save, c), f10 - 18, y + 72 - 14, 0.75);
        g.setTint(COLOR_RED);
        this.bfb.d(g, m, info.name, f10, y, 1.0);
        g.clearTint();
      }
      if (i > -1 && i < 6) {
        const cost = upgradeCost(this.save, c, i);
        if (cost !== null) {
          this.bfb.d(g, m, this.save.upgrade[c][i] < 10 ? `${cost} Coin` : 'MAX', f10 - 18, y + 72 - 14, 0.75);
        }
        this.bfb.f(g, m, `${info.ability[i]}`, f10 + 69, y - 62, 0.625);
        g.h(m, S.MENU[i + 47], f10, y);
        const f12 = f10 - 92;
        g.d(m, S.MENU[9], f12, y - 50, 80.5, 2, 1);
        g.d(m, S.MENU[60], f12, y - 50, this.cargoAbility[i], 2, 1);
        g.d(m, S.MENU[10], f12 + this.cargoAbility[i] * 2 + 1, y - 50, this.cargoUpgrade[i], 2, 1);
        g.setTint(COLOR_RED);
        this.bfb.f(g, m, `+${this.save.upgrade[c][i]}`, f10 + 80, y + 30, 1.1);
        g.clearTint();
      }
    }
    g.e(m, S.MENU[11], 400, y - 86 + 14, g.vw / 100, 0.5);
    g.e(m, S.MENU[11], 400, y + 86 - 14, g.vw / 100, 0.5);
    for (let i = 0; i < 6; i++) {
      const f15 = -f9 + i * 210;
      if (f15 < -100 - g.shift) continue;
      if (f15 > 1010 + g.shift) break;
      g.drawText(ABILITY_NAMES[i], f15 - 92, y - 62, 1, 18, 64);
    }
  }

  private renderTabStore(a: Assets): void {
    const g = this.gfx;
    this.renderBackground(a, g, 10);
    const m = a.menu;
    const y = this.pads.p[SP.SCROLL].y;
    const f4 = this.tabStore.scroll + this.tabStore.drag;
    const items: [number, string][] = [
      [54, '200 Coin'], [56, '600 Coin'], [58, '1500 Coin'],
      [55, '200 Gold'], [57, '600 Gold'], [59, '1500 Gold'],
    ];
    const labels = ['2 Gold', '5 Gold', '10 Gold', '', '', ''];
    for (let i = -4; i < 6; i++) {
      const f5 = -f4 + i * 210;
      if (f5 < -100 - g.shift) continue;
      if (f5 > 1010 + g.shift) break;
      g.h(m, S.MENU[2], f5 - 8, y);
      if (i > -1) {
        g.h(m, S.MENU[41], f5 - 20.5 + 5, y + 72 - 14);
        g.h(m, S.MENU[11], f5 - 6, y - 57 + 10);
        g.h(m, S.MENU[items[i][0]], f5, y);
        this.bfb.d(g, m, items[i][1], f5 - 6, y - 59, 0.7);
      }
    }
    g.e(m, S.MENU[11], 400, y - 86 + 14, g.vw / 100, 0.5);
    g.e(m, S.MENU[11], 400, y + 86 - 14, g.vw / 100, 0.5);
    for (let i = 0; i < 6; i++) {
      const f9 = -f4 + i * 210;
      if (f9 < -100 - g.shift) continue;
      if (f9 > 1010 + g.shift) break;
      g.drawText(labels[i], f9 - 14, y + 72 - 14, 0, 21, 100);
    }
  }

  private renderTabOption(a: Assets): void {
    const g = this.gfx;
    this.renderBackground(a, g, 11);
    const m = a.menu;
    const s = this.save;
    const sh = g.sh;
    const y = this.pads.p[SP.SCROLL].y;
    const f3 = this.tabOption.scroll + this.tabOption.drag;
    for (let i = -4; i < 14; i++) {
      const f4 = -f3 + i * 210;
      if (f4 < -100 - g.shift) continue;
      if (f4 > 1010 + g.shift) break;
      g.h(m, S.MENU[2], f4 - 8, y);
      if (i > -1 && i < 12) g.h(m, S.MENU[41], f4 - 20.5 + 5, y + 72 - 14);
      const labY = y + 72 - 14;
      const labX = f4 - 18;
      if (i === 0) {
        this.bfb.c(g, m, 'Graphics', f4, y - 12);
        this.bfb.d(g, m, GRAPHICS_MODE_LABELS[s.graphicsMode] ?? 'Balanced', labX, labY, 0.75);
      } else if (i === 1) {
        this.bfb.c(g, m, 'Reflections', f4, y - 12);
        this.bfb.d(g, m, s.liveReflections ? 'On' : 'Off', labX, labY, 0.75);
      } else if (i === 2) {
        const sceneName = s.sceneMood === 'random' ? 'Random' : (MOOD_PRESETS[s.sceneMood]?.shortLabel ?? 'Random');
        this.bfb.c(g, m, 'Scene', f4, y - 12);
        this.bfb.d(g, m, sceneName, labX, labY, 0.75);
      } else if (i === 3) {
        this.bfb.c(g, m, 'Camera Rig', f4, y - 12);
        this.bfb.d(g, m, s.cameraRig ? 'On' : 'Off', labX, labY, 0.75);
      } else if (i === 4) {
        this.bfb.c(g, m, 'Smoke', f4, y - 12);
        this.bfb.d(g, m, s.smoke ? 'On' : 'Off', labX, labY, 0.75);
      } else if (i === 5) {
        g.h(m, S.MENU[35], f4 - 10, y - 12);
        g.h(m, S.MENU[s.musicDisabled ? 16 : 20], f4 + 22, y - 12);
        this.bfb.d(g, m, s.musicDisabled ? 'Off' : 'On', labX, labY, 0.75);
      } else if (i === 6) {
        g.h(m, S.MENU[34], f4 - 10, y - 12);
        g.h(m, S.MENU[s.soundDisabled ? 16 : 20], f4 + 22, y - 12);
        this.bfb.d(g, m, s.soundDisabled ? 'Off' : 'On', labX, labY, 0.75);
      } else if (i === 7) {
        let mode = 0;
        if (!s.accelDisabled) { g.h(m, S.MENU[31], f4, y - 12); mode = 2; }
        else if (s.leftWheel) { g.e(m, S.MENU[32], f4, y - 12, -1, 1); mode = 1; }
        else { g.h(m, S.MENU[32], f4, y - 12); mode = 0; }
        g.h(m, S.MENU[mode === 0 ? 21 : 22], labX - 16, labY);
        g.h(m, S.MENU[mode === 1 ? 21 : 22], labX, labY);
        g.h(m, S.MENU[mode === 2 ? 21 : 22], labX + 16, labY);
      } else if (i === 8) {
        g.h(m, S.MENU[33], f4, y - 12);
        this.bfb.d(g, m, `${s.wheelSensitivity + 5}`, labX, labY, 0.75);
      } else if (i === 9) {
        if (s.rightDriver) g.e(m, S.MENU[30], f4, y - 12, -1, 1);
        else g.h(m, S.MENU[30], f4, y - 12);
        g.h(m, S.MENU[s.rightDriver ? 22 : 21], labX - 8, labY);
        g.h(m, S.MENU[s.rightDriver ? 21 : 22], labX + 8, labY);
      } else if (i === 10) {
        this.bfb.c(g, m, s.showYard ? 'Mile/Yard' : 'KM/Meter', f4, y - 12);
        g.h(m, S.MENU[s.showYard ? 22 : 21], labX - 8, labY);
        g.h(m, S.MENU[s.showYard ? 21 : 22], labX + 8, labY);
      } else if (i === 11) {
        const name = ['Large', 'Medium', 'Small'][clamp(s.guiSize, 0, 2)];
        this.bfb.c(g, m, 'GUI Size', f4, y - 12);
        this.bfb.d(g, m, name, labX, labY, 0.75);
      }
    }
    g.e(m, S.MENU[11], 400, y - 86 + 14, g.vw / 100, 0.5);
    g.e(m, S.MENU[11], 400, y + 86 - 14, g.vw / 100, 0.5);
    const creditBaseY = sh * 0.68 + tabDy(sh) - 34;
    const creditStep = 28;
    const pPorted = this.pads.p[SP.CREDIT_PORTED];
    const pRedesign = this.pads.p[SP.CREDIT_REDESIGNED];
    pPorted.y = creditBaseY + creditStep * 2;
    pPorted.ry = pPorted.y;
    pRedesign.y = creditBaseY + creditStep * 3;
    pRedesign.ry = pRedesign.y;

    g.setTint(COLOR_GREEN);
    this.bfb.d(g, m, 'Designer / Programmer', 260, creditBaseY, 0.72);
    this.bfb.d(g, m, 'Graphic Artists', 260, creditBaseY + creditStep, 0.72);
    this.bfb.d(g, m, 'Ported By', 260, creditBaseY + creditStep * 2, 0.72);
    this.bfb.d(g, m, 'Redesigned By', 260, creditBaseY + creditStep * 3, 0.72);
    g.setTint(DARK);
    this.bfb.d(g, m, 'Sangha An', 540, creditBaseY, 0.72);
    this.bfb.d(g, m, 'Hyunchan Ko', 540, creditBaseY + creditStep, 0.72);
    this.bfb.d(g, m, 'krishnassh', 540, creditBaseY + creditStep * 2, 0.72);
    this.bfb.d(g, m, 'frostyfoxie', 540, creditBaseY + creditStep * 3, 0.72);
    g.clearTint();
    g.fillRectVirtual(540, creditBaseY + creditStep * 2 + 10, 56, 0.7, DARK, 0.6);
    g.fillRectVirtual(540, creditBaseY + creditStep * 3 + 10, 56, 0.7, DARK, 0.6);
  }

  private renderScreenPad(a: Assets, inactiveOnly: boolean): void {
    const g = this.gfx;
    const t = this.appTime;
    for (const n of this.pads.p) {
      if (!n.visible || n.texture < 0) continue;
      if (inactiveOnly === n.active) continue;
      if (n.texture === 8) {
        const i4 = Math.trunc((t * 0.4 - Math.trunc(t * 0.4)) * 35);
        const [c3, c4, c5] =
          i4 === 0 ? [66, 67, 67] :
          i4 === 1 ? [65, 66, 67] :
          i4 === 2 ? [67, 65, 66] :
          i4 === 3 ? [67, 67, 65] : [67, 67, 67];
        g.h(a.menu, S.MENU[c3], n.rx - 48, n.ry);
        g.h(a.menu, S.MENU[c4], n.rx, n.ry);
        g.h(a.menu, S.MENU[c5], n.rx + 48, n.ry);
      } else {
        g.h(a.menu, S.MENU[n.texture], n.rx, n.ry);
      }
    }
  }

  private renderDialog(a: Assets): void {
    this.gfx.lthr = 360;
    if (this.lastMode === 9) {
      this.bgDrawn = true;
      this.renderBackground(a, this.bgGfx, 9);
      this.scene?.renderGarageCar(this.gfx, this.cargoCar);
      this.renderTabCargoOverlay(a);
    } else if (this.lastMode === 10) this.renderTabStore(a);
    else if (this.lastMode === 11) this.renderTabOption(a);
    else this.renderTabProfile(a, this.gfx);
    this.renderScreenPad(a, true);
    this.gfx.lthr = 250;
    const g = this.gfx;
    const ch = g.sh / 2;
    g.fillScreen('#000000', 0.4);
    const f7 = clamp(this.modeTime * 2 + 0.6, 0.6, 1.0);
    g.fillRectVirtual(400, ch, f7 * 400, f7 * 80, '#000000', 0.92);
    if (this.modeTime > 0.2) {
      g.setTint('#ffffff', 1);
      g.drawText(this.dialog.str1, 400, ch - 50, 0, 27);
      g.drawText(this.dialog.str2, 400, ch - 10, 0, 27);
      g.clearTint();
    }
    this.renderScreenPad(a, false);
  }

  private renderCarSelectHud(a: Assets): void {
    this.drawGoldHud(a);
    const g = this.gfx;
    const sh = g.sh;
    const cw = 400;
    const ui = a.ui;
    g.e(ui, S.UI[19], cw, sh - 35, g.vw / 2, 35);
    const m = this.world.mission;
    const isOpen = m === Mission.OpenWorld;
    g.h(ui, S.missionIcon(isOpen ? 1 : m), 306, sh - 35);
    if (isOpen) {
      this.bf.b(g, ui, MISSION_NAMES[m], 348, sh - 35 + 2, 0.875);
    } else {
      const rec = this.save.record[m];
      this.bf.b(g, ui, MISSION_NAMES[m], 348, sh - 35 - 12 + 2, 0.875);
      this.bf.b(g, ui, `RECORD ${rec > 0 ? rec : 'N/A'}`, 348, sh - 35 + 12 + 2, 0.6);
    }
    const c = this.world.carMode;
    const i6 = 10000 - this.save.carDamage[c];
    const i7 = Math.trunc(sh * 0.7);
    this.bf.b(g, ui, 'Condition', 301, i7 - 9, 0.5);
    this.bf.f(g, ui, `${Math.trunc(i6 / 100)}%`, 480, i7 - 9, 0.5);
    if (i6 < 9000) {
      this.bf.b(g, ui, 'Repair Cost', 301, i7 + 9, 0.5);
      this.bf.f(g, ui, `${repairCost(c, this.save.carDamage[c])}Coin`, 480, i7 + 9, 0.5);
    } else {
      this.bf.b(g, ui, 'No need to repair', 301, i7 + 9, 0.5);
    }
    g.d(ui, S.UI[9], 299, i7, 91, 3, 1);
    g.d(ui, S.UI[i6 < 9000 ? 11 : 10], 300, i7, i6 * 0.009, 2, 1);
    const rp = this.pads.p[SP.REPAIR];
    g.h(ui, S.UI[7], rp.rx + 96, rp.ry);
    g.h(ui, S.UI[6], cw, sh * 0.25);
    this.bf.d(g, ui, CLASS_NAMES[c % 4], cw, sh * 0.25 - 24, 0.5);
    g.setTint(COLOR_RED);
    this.bf.c(g, ui, getCar(c).name, cw, sh * 0.25);
    g.clearTint();
    this.renderScreenPad(a, false);
  }

  private renderRaceHud(a: Assets, showBack: boolean, showLeft: boolean, showRight: boolean): void {
    const s = this.session!;
    const w = s.world;
    const g = this.gfx;
    const ui = a.ui;
    const sh = g.sh;
    const cw = 400;
    const ch = sh / 2;
    const mode = this.mode;
    const cam4 = this.cameraMode === 4;
    const rd = this.save.rightDriver;
    const yard = this.save.showYard;

    // Mirror border frames (open center so WebGL scissor viewport shines through)
    if (showBack) g.fillRectVirtual(400, 0, 128, 2, '#000', 0.9);
    if (showLeft) g.fillRectVirtual(212.5, 25, 38, 1.5, '#000', 0.9);
    if (showRight) g.fillRectVirtual(587.5, 25, 38, 1.5, '#000', 0.9);

    // Gear selector
    const gp = this.pads.p[SP.GEAR];
    if (gp.active && w.speed < 12) {
      const f7 = gp.x;
      const f8 = gp.y;
      const f9 = clamp(gp.on ? gp.cy : w.gear * 40 - 60, -60, 60);
      g.h(ui, S.GEAR[0], f7 - 2, f8 - 10);
      g.h(ui, S.GEAR[1], f7 + 1, f9 + f8 - 8);
      const f10 = f7 - 26;
      g.h(ui, S.GEAR[w.gear === 0 ? 2 : 3], f10, f8 - 65);
      g.h(ui, S.GEAR[w.gear === 1 ? 4 : 5], f10, f8 - 25);
      g.h(ui, S.GEAR[w.gear === 2 ? 6 : 7], f10, f8 + 15);
      g.h(ui, S.GEAR[w.gear === 3 ? 8 : 9], f10, f8 + 55);
    }

    // Dashboard & needles
    const tex = a.interior[w.player.kind];
    if (cam4 && (mode === 2 || mode === 3 || mode === 4)) {
      g.h(tex, S.INTERIOR[0], cw, sh - 56);
      if (g.shift > 0.5) {
        const d = S.INTERIOR[0];
        const top = sh - 56 - d.h / 2;
        g.pin = 0;
        g.blit(tex, { x: d.x, y: d.y, w: 6, h: d.h }, 0, top, g.shift + 1, d.h);
        g.blit(tex, { x: d.x + d.w - 6, y: d.y, w: 6, h: d.h }, 800 + g.shift - 1, top, g.shift + 1, d.h);
        g.pin = null;
      }
      const spRot = w.speed * (yard ? 0.6213 : 1) * 4.86 + 45;
      g.f(ui, S.INTERIOR[1], cw - 139, sh - 52, spRot);
      g.f(ui, S.INTERIOR[1], cw + 134, sh - 52, 315 - (w.gasLeft / w.gasInitial) * 88);
    }

    const isOpen = w.mission === Mission.OpenWorld;
    if (mode === 3) {
      if (!isOpen) {
        const ahead = w.relDirNext;
        const dist = w.dst[0] === w.cur[0] ? Math.trunc(w.gDy) : Math.trunc(w.gDx);
        if (!w.parking.active && w.gCx + w.gCy > 20 && w.gDx < 90 && w.gDy < 90 && ahead > 0 && dist > 12) {
          const nav = S.NAVI[ahead - 1];
          if (ahead === 2 && rd) g.e(ui, nav, cw, 48, -1, 1);
          else g.h(ui, nav, cw, 48);
          if (yard) {
            this.bf.e(g, ui, `${Math.trunc(((dist - 9) * 1.093613) / 10) * 10}yard`, cw + 45, 106);
          } else {
            this.bf.e(g, ui, `${Math.trunc((dist - 9) / 10) * 10}m`, cw + 32, 106);
          }
        }
        let n = w.coinsAcquired;
        if (n > 0) {
          if (this.movingCoin.visible) {
            n -= 1;
            g.h(ui, S.COIN, this.movingCoin.x + 780, ch - 10 - n * 5 + this.movingCoin.y);
          }
          for (let i = 0; i < n; i++) g.h(ui, S.COIN, 780, ch - 10 - i * 5);
        }
      }
      if (cam4) {
        const on = w.travelTime - Math.trunc(w.travelTime / 0.84) * 0.84 < 0.42;
        if (w.emergency) g.h(ui, S.EMERGENCY, 398, sh - 74);
        if ((w.blinker !== 0 || w.emergency) && on) {
          if (w.emergency || w.blinker < 0) g.h(ui, S.BLINKER_L, 334, sh - 74);
          if (w.emergency || w.blinker > 0) g.h(ui, S.BLINKER_R, 462, sh - 74);
        }
      }
      if (!isOpen) {
        if (this.effectTurn.visible) {
          const f5 = cam4 ? sh - 140 : sh - 80;
          g.h(ui, S.TURN[this.effectTurn.rate], this.effectTurn.x, f5 + this.effectTurn.y);
        }
        if (w.subMissionLane >= 0 && !w.parking.active) {
          g.pin = g.off(600, 40);
          g.h(ui, S.NAVI[3], 600, 40);
          const off = (rd ? -1 : 1) * 60 * (w.subMissionLane - 1) + 600;
          g.h(ui, S.NAVI[4], off, 40);
          g.pin = null;
        }
        const t = Math.max(0, Math.trunc(18000 - w.travelTime * 100));
        const min = Math.trunc(t / 6000);
        const rest = t % 6000;
        const sec = Math.trunc(rest / 100);
        const hun = rest % 100;
        this.bf.a(g, ui, `${min}:${String(sec).padStart(2, '0')}.${String(hun).padStart(2, '0')}`, 120, 12);
      }
    }

    if (!isOpen && (mode === 3 || mode === 2)) {
      const fx = this.save.leftWheel ? 760 : 40;
      g.e(ui, S.GAUGE[0], fx, ch - 16, 1, 0.6);
      const m = w.mission;
      const hidden = (m === Mission.Drift && w.driftDistance < 40) || (m === Mission.Lane && w.subMissionCount < 12);
      if (!hidden) {
        const full = m === 0 || m === 1 || m === 2 || m === 5 || m === 8 ? 135 : 150;
        if (w.score > 0) {
          g.e(ui, S.GAUGE[1], fx, ch - 16 + 72 - (w.score * 120 * 0.6) / full, 1, (w.score * 1.2 * 0.6) / full);
        }
        if (this.save.record[m] > 0) {
          g.h(ui, S.GAUGE[2], fx, ch - 16 + 72 - (w.scoreLast * 2 * 120 * 0.6) / full);
        }
        this.bf.d(g, ui, m === Mission.Fuel ? 'Fuel' : m === Mission.Vip ? 'Comfort' : 'Time', fx, ch - 100, 0.625);
      }
      if (m === Mission.Drift || m === Mission.Lane) {
        const f26 = m === Mission.Drift ? w.driftDistance * 3 : w.subMissionCount * 10;
        g.e(ui, S.GAUGE[0], fx, ch - 16, 1, 0.6);
        g.e(ui, S.GAUGE[3], fx, ch - 16 + 72 - f26 * 0.6, 1, f26 * 0.01 * 0.6);
        this.bf.d(g, ui, m === Mission.Drift ? 'Drift' : 'Lane', fx, ch - 112, 0.625);
      }
    }

    if (cam4 && (mode === 2 || mode === 3 || mode === 4)) {
      g.e(ui, yard ? S.MPH : S.KMPH, 261, sh - 19, 0.8, 0.8);
    }

    const wp = this.pads.p[SP.WHEEL];
    if (wp.visible) g.b(tex, S.WHEEL, wp.x, wp.y, this.wheelZoom, this.wheelZoom, wp.angle);
    const ap = this.pads.p[SP.ACCEL];
    if (ap.visible) {
      if (ap.on || this.down('ArrowUp') || this.down('KeyW')) g.e(tex, S.ACCEL, ap.x, ap.y + 11, 1, 0.8);
      else g.h(tex, S.ACCEL, ap.x, ap.y);
    }
    const bp = this.pads.p[SP.BRAKE];
    if (bp.visible) {
      if (bp.on || this.down('ArrowDown') || this.down('KeyS')) g.e(tex, S.BRAKE, bp.x, bp.y + 7, 1, 0.8);
      else g.h(tex, S.BRAKE, bp.x, bp.y);
    }
    const cp = this.pads.p[SP.CAMERA];
    if (cp.visible) g.h(ui, S.CAMERA, cp.rx, cp.ry);

    const fp = this.pads.p[SP.HIGH_BEAM];
    if (mode === 2 || mode === 3 || mode === 4) {
      if (cam4) {
        fp.x = 398;
        fp.y = sh - 34;
        fp.szx = 20;
        fp.szy = 20;
        g.drawHighBeamButton(fp.x, fp.y, 14, w.flashLevel > 0.1, fp.on);
      } else if (cp.visible) {
        const sideOffset = this.save.leftWheel || !this.save.accelDisabled ? 48 : -48;
        fp.x = cp.x + sideOffset;
        fp.y = cp.y;
        fp.szx = 20;
        fp.szy = 20;
        g.drawHighBeamButton(fp.x, fp.y, 15, w.flashLevel > 0.1, fp.on);
      }
      fp.rx = fp.x;
      fp.ry = fp.y;
    }

    if (mode === 2 && this.modeTime > 0.6) {
      const i = clamp(Math.trunc(4 - (this.modeTime * 5) / 3), 0, 2);
      g.h(ui, S.COUNT[i], cw, ch - 78);
      g.h(ui, S.UI[5], cw, ch + 10);
      this.bf.c(g, ui, MISSION_NAMES[w.mission], cw, ch + 10);
    }
    if (mode === 3 && w.parking.active) {
      g.setTint('#ffffff', 1);
      g.drawText(w.inParkingLot ? 'Change gear to P' : 'Park at the yellow zone', cw, sh - 92, 0, 27);
      g.clearTint();
    }
  }

  private renderPause(a: Assets): void {
    const g = this.gfx;
    const sh = g.sh;
    const cw = 400;
    const ch = sh / 2;
    g.fillScreen('#000000', Math.min(this.modeTime, 0.35));
    g.e(a.ui, S.UI[19], cw, sh - 35, g.vw / 2, 35);
    const pr = this.pads.p[SP.PAUSE_RESUME];
    const ps = this.pads.p[SP.PAUSE_SETTINGS];
    const rOff = pr.on ? 2 : 0;
    const sOff = ps.on ? 2 : 0;
    g.e(a.ui, S.UI[5], cw + rOff, ch - 26 + rOff, 0.68, 1.15);
    this.bf.c(g, a.ui, 'RESUME', cw + rOff, ch - 26 + rOff);
    g.e(a.ui, S.UI[5], cw + sOff, ch + 28 + sOff, 0.68, 1.15);
    this.bf.c(g, a.ui, 'SETTINGS', cw + sOff, ch + 28 + sOff);
    if (Math.trunc(this.modeTime * 2) % 3 !== 0) {
      this.bf.c(g, a.ui, 'Game Paused', cw, sh - 35);
    }
    this.renderScreenPad(a, false);
  }

  private renderSuccess(a: Assets): void {
    this.drawGoldHud(a);
    if (this.modeTime <= 2.5) return;
    const g = this.gfx;
    const sh = g.sh;
    const f7 = Math.max(sh - 340, 15);
    const ui = a.ui;
    g.h(ui, S.UI[20], 600, sh - 150);
    for (let i = 0; i < 4; i++) g.e(ui, S.UI[5], 400, f7 + 30 * i, 1, 0.84);
    g.e(ui, S.UI[19], 400, sh - 35, g.vw / 2, 35);
    const r = this.result;
    this.bf.d(g, ui, r.newRecord ? 'New Record!' : 'Mission Success', 400, sh - 35, 1.2);
    this.bf.b(g, ui, 'Last Record', 280, f7, 0.75);
    this.bf.f(g, ui, `${r.lastRecord}`, 520, f7, 0.75);
    this.bf.b(g, ui, 'Mission Score', 280, f7 + 30, 0.75);
    this.bf.f(g, ui, `${r.record}`, 520, f7 + 30, 0.75);
    this.bf.b(g, ui, 'Mission Reward', 280, f7 + 60, 0.75);
    this.bf.f(g, ui, `${r.reward}Coin`, 520, f7 + 60, 0.75);
    const last = r.lastExp;
    const exp = this.save.driverExp;
    const f13 = clamp(last + (this.modeTime - 3) * 0.5 * (exp - last), last, Math.max(exp, last));
    const lvl = levelForExp(f13);
    const base = baseExpForLevel(lvl);
    const next = baseExpForLevel(lvl + 1);
    const pct = lvl > 8 ? 0 : Math.trunc(((f13 - base) * 10000) / (next - base));
    this.bf.b(g, ui, `Driver Level ${lvl + 1}`, 280, f7 + 90, 0.75);
    this.bf.f(g, ui, `${Math.trunc(pct / 100)}.${String(pct % 100).padStart(2, '0')}%`, 520, f7 + 90, 0.75);
    this.renderScreenPad(a, false);
  }

  private renderEnding(a: Assets): void {
    const g = this.gfx;
    const sh = g.sh;
    const t = this.modeTime;
    const driver = this.session ? this.session.world.driver.active : this.world.driver.active;
    let f3 = driver
      ? t < 0.2 ? 1 : t < 2.2 ? 1.1 - t * 0.5 : t < 3 ? 0 : Math.min(t * 0.05 - 0.15, 0.6)
      : Math.min(0.1 * t, 0.6);
    if (f3 > 0.99) f3 = 1;
    g.fillScreen('#000000', f3 * 0.65);
    g.e(a.ui, S.UI[19], 400, sh - 35, g.vw / 2, 35);
    this.drawGoldHud(a);
    if (t > 1.2) this.bf.d(g, a.ui, 'Mission Failed', 400, sh - 35, 1.2);
    this.renderScreenPad(a, false);
  }

  private renderHelp(): void {
    const g = this.gfx;
    g.fillScreen('#000000', 0.8);
    const lines = [
      'KEYBOARD',
      'W / Up: accelerate     S / Down: brake',
      'A D / Left Right: steer     1 2 3 4: gear P R N D',
      'Q / E: indicators     H: hazard     Space: horn     F: flash beams',
      'C: camera     L: lighting (Evening / Morning / Noon / Night)',
      'B / Z / X: mirrors     Esc / P: pause',
      'Menus: Tab pages, Space: start, Enter: OK, Esc: back',
      'Garage / Store / Options: 1-6 tap cards, Left/Right scroll',
      '(Mouse and touch work too!)   H: close',
    ];
    g.setTint('#ffffff', 1);
    lines.forEach((l, i) => g.drawText(l, 400, 56 + i * 32, 0, i === 0 ? 30 : 20));
    g.clearTint();
  }
}
