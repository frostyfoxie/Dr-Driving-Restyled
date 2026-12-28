import { clamp } from './math';
import { normalizeHexColor } from './paint';

export type LightingMood = 'sunset' | 'morning' | 'noon' | 'night';
export type ScenePreference = 'random' | LightingMood;
export const VALID_MOODS: readonly LightingMood[] = ['sunset', 'morning', 'noon', 'night'];
const VALID_SCENE_PREFS: readonly ScenePreference[] = ['random', ...VALID_MOODS];

export type GraphicsMode = 'smooth' | 'balanced' | 'ultra';
export const VALID_GRAPHICS_MODES: readonly GraphicsMode[] = ['smooth', 'balanced', 'ultra'];
export const GRAPHICS_MODE_LABELS: Record<GraphicsMode, string> = {
  smooth: 'Smooth',
  balanced: 'Balanced',
  ultra: 'Ultra',
};

export const SERIAL_VERSION = '1.0';
export const MAX_SAVE_CAR = 32;
export const MAX_ACHIEVEMENT = 32;
export const MISSION_TYPES = 9;
export const MAX_ABILITY = 6;
const SAVE_KEY = 'drdriving.save';

export interface SaveGame {
  notFirst: boolean;
  musicDisabled: boolean;
  soundDisabled: boolean;
  leftWheel: boolean;
  rightDriver: boolean;
  accelDisabled: boolean;
  showYard: boolean;
  guiSize: number;
  liveReflections: boolean;
  cameraRig: boolean;
  smoke: boolean;
  sceneMood: ScenePreference;
  graphicsMode: GraphicsMode;
  rateRewarded: boolean;
  testGrant100k: boolean;

  driverLevel: number;
  driverExp: number;
  wheelSensitivity: number;
  coin: number;
  gold: number;
  boughtGold: number;

  hasCar: boolean[];
  carDamage: number[];
  carRent: number[];
  upgrade: number[][];
  carColors: string[];

  record: number[];
  missionClear: number[];
  achievement: boolean[];

  travelDistance: number;
  driftDistance: number;
  accidentNo: number;
  missionsClearCount: number;
  travelSecond: number;
  maxSpeed: number;
  perfectTurn: number;
  subMission: number;
  cs: number;

  win: number;
  lose: number;
  rating: number;
  mb: number;
}

export function defaultSave(): SaveGame {
  const hasCar = new Array(MAX_SAVE_CAR).fill(false);
  hasCar[0] = true;
  return {
    notFirst: false,
    musicDisabled: false,
    soundDisabled: false,
    leftWheel: false,
    rightDriver: false,
    accelDisabled: true,
    showYard: false,
    guiSize: 2,
    liveReflections: false,
    cameraRig: false,
    smoke: false,
    sceneMood: 'morning',
    graphicsMode: 'balanced',
    rateRewarded: false,
    testGrant100k: true,
    driverLevel: 0,
    driverExp: 0,
    wheelSensitivity: 0,
    coin: 100000,
    gold: 100000,
    boughtGold: 0,
    hasCar,
    carDamage: new Array(MAX_SAVE_CAR).fill(0),
    carRent: new Array(MAX_SAVE_CAR).fill(0),
    upgrade: Array.from({ length: MAX_SAVE_CAR }, () => new Array(MAX_ABILITY).fill(0)),
    carColors: new Array(MAX_SAVE_CAR).fill(''),
    record: new Array(MISSION_TYPES).fill(0),
    missionClear: new Array(MISSION_TYPES).fill(0),
    achievement: new Array(MAX_ACHIEVEMENT).fill(false),
    travelDistance: 0,
    driftDistance: 0,
    accidentNo: 0,
    missionsClearCount: 0,
    travelSecond: 0,
    maxSpeed: 0,
    perfectTurn: 0,
    subMission: 0,
    cs: 0,
    win: 0,
    lose: 0,
    rating: 0,
    mb: 0,
  };
}

export function saveToJson(s: SaveGame): string {
  const m: Record<string, unknown> = {
    version: SERIAL_VERSION,
    bNotFirst: s.notFirst,
    musicDisabled: s.musicDisabled,
    soundDisabled: s.soundDisabled,
    bLeftWheel: s.leftWheel,
    bAccelDisabled: s.accelDisabled,
    bRightDriver: s.rightDriver,
    bShowYard: s.showYard,
    iGuiSize: clamp(s.guiSize, 0, 2),
    bLiveReflections: s.liveReflections,
    bCameraRig: s.cameraRig,
    bSmoke: s.smoke,
    sSceneMood: s.sceneMood,
    sGraphicsMode: s.graphicsMode,
    bRateRewarded: s.rateRewarded,
    bTestGrant100k: s.testGrant100k,
    iDriverLevel: s.driverLevel,
    iDriverExp: s.driverExp,
    iWheelSensitivity: clamp(s.wheelSensitivity, -4, 4),
    iCoin: s.coin,
    iGold: s.gold,
    iBoughtGold: s.boughtGold,
    iTravelDistance: s.travelDistance,
    iDriftDistance: s.driftDistance,
    iAccidentNo: s.accidentNo,
    iMissionsClearCount: s.missionsClearCount,
    iTravelSecond: s.travelSecond,
    iMaxSpeed: s.maxSpeed,
    iPerfectTurn: s.perfectTurn,
    iSubMission: s.subMission,
    iCS: s.cs,
    iWin: s.win,
    iLose: s.lose,
    iRating: s.rating,
    iMB: s.mb,
  };
  for (let i = 0; i < MAX_SAVE_CAR; i++) {
    m[`bHasCar${i}`] = i === 0 ? true : s.hasCar[i];
    m[`iCarDamage${i}`] = s.carDamage[i];
    let packed = 0;
    for (let a = 0; a < MAX_ABILITY; a++) {
      packed += (s.upgrade[i][a] & 15) << (a * 4);
    }
    m[`iUpgrade${i}`] = packed;
    m[`iCarRent${i}`] = s.carRent[i];
    const col = normalizeHexColor(s.carColors[i]);
    if (col) m[`sCarColor${i}`] = col;
  }
  for (let i = 0; i < MISSION_TYPES; i++) {
    m[`iRecord${i}`] = s.record[i];
    m[`iMissionClear${i}`] = s.missionClear[i];
  }
  for (let i = 0; i < MAX_ACHIEVEMENT; i++) {
    m[`bAchievement${i}`] = s.achievement[i];
  }
  return JSON.stringify(m);
}

export function loadSaveFromJson(raw: string): SaveGame {
  const s = defaultSave();
  if (!raw || !raw.trim()) return s;
  try {
    const o = JSON.parse(raw);
    if (!o || typeof o !== 'object' || o.version !== SERIAL_VERSION) return s;
    const gi = (k: string, def = 0) => (typeof o[k] === 'number' ? Math.trunc(o[k]) : def);
    const gb = (k: string, def = false) => (typeof o[k] === 'boolean' ? o[k] : def);
    s.notFirst = gb('bNotFirst');
    s.musicDisabled = gb('musicDisabled');
    s.soundDisabled = gb('soundDisabled');
    s.leftWheel = gb('bLeftWheel');
    s.rightDriver = gb('bRightDriver');
    s.showYard = gb('bShowYard');
    s.rateRewarded = gb('bRateRewarded');
    s.testGrant100k = gb('bTestGrant100k', false);
    s.liveReflections = gb('bLiveReflections', false);
    s.cameraRig = gb('bCameraRig', false);
    s.smoke = gb('bSmoke', false);
    const rawMood = typeof o.sSceneMood === 'string' ? (o.sSceneMood as ScenePreference) : 'morning';
    s.sceneMood = VALID_SCENE_PREFS.includes(rawMood) ? rawMood : 'morning';
    const rawGraphics = typeof o.sGraphicsMode === 'string' ? (o.sGraphicsMode as GraphicsMode) : 'balanced';
    s.graphicsMode = VALID_GRAPHICS_MODES.includes(rawGraphics) ? rawGraphics : 'balanced';
    s.guiSize = clamp(gi('iGuiSize', 2), 0, 2);
    s.driverLevel = gi('iDriverLevel');
    s.driverExp = gi('iDriverExp');
    s.wheelSensitivity = clamp(gi('iWheelSensitivity'), -4, 4);
    s.coin = gi('iCoin');
    s.gold = gi('iGold');
    if (!s.testGrant100k) {
      s.coin += 100000;
      s.gold += 100000;
      s.testGrant100k = true;
    }
    s.boughtGold = gi('iBoughtGold');
    s.travelDistance = gi('iTravelDistance');
    s.driftDistance = gi('iDriftDistance');
    s.accidentNo = gi('iAccidentNo');
    s.missionsClearCount = gi('iMissionsClearCount');
    s.travelSecond = gi('iTravelSecond');
    s.maxSpeed = gi('iMaxSpeed');
    s.perfectTurn = gi('iPerfectTurn');
    s.subMission = gi('iSubMission');
    s.cs = gi('iCS');
    s.accelDisabled = gb('bAccelDisabled', true);
    s.win = gi('iWin');
    s.lose = gi('iLose');
    s.rating = gi('iRating');
    s.mb = gi('iMB');
    for (let i = 0; i < MISSION_TYPES; i++) {
      s.record[i] = gi(`iRecord${i}`);
      s.missionClear[i] = gi(`iMissionClear${i}`);
    }
    const caps = [10000, 10000, 10000, 12000, 12000, 10000, 12000];
    for (let i = 0; i < caps.length; i++) s.record[i] = Math.min(s.record[i], caps[i]);
    for (let i = 0; i < MAX_ACHIEVEMENT; i++) s.achievement[i] = gb(`bAchievement${i}`);
    for (let i = 0; i < MAX_SAVE_CAR; i++) {
      s.hasCar[i] = i === 0 ? true : gb(`bHasCar${i}`);
      s.carDamage[i] = gi(`iCarDamage${i}`);
      const packed = gi(`iUpgrade${i}`);
      for (let a = 0; a < MAX_ABILITY; a++) {
        const sh = a * 4;
        s.upgrade[i][a] = ((15 << sh) & packed) >> sh;
      }
      let r = gi(`iCarRent${i}`);
      if (r < 0 || r > 30000) r = 0;
      s.carRent[i] = r;
      const rawCol = typeof o[`sCarColor${i}`] === 'string' ? o[`sCarColor${i}`] : '';
      s.carColors[i] = normalizeHexColor(rawCol) ?? '';
    }
  } catch {
    // ignore corrupt save
  }
  return s;
}

export function loadSave(): SaveGame {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) {
      const s = loadSaveFromJson(raw);
      if (!raw.includes('"bTestGrant100k":true')) {
        storeSave(s);
      }
      return s;
    }
  } catch {
    // ignore
  }
  const s = defaultSave();
  storeSave(s);
  return s;
}

export function storeSave(s: SaveGame): void {
  try {
    localStorage.setItem(SAVE_KEY, saveToJson(s));
  } catch {
    // ignore
  }
}

export function loadPref(key: string): string {
  try {
    return localStorage.getItem(`drdriving.pref.${key}`) || '';
  } catch {
    return '';
  }
}

export function storePref(key: string, val: string): void {
  try {
    localStorage.setItem(`drdriving.pref.${key}`, val);
  } catch {
    // ignore
  }
}
