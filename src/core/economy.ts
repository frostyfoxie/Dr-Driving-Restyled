import { ABILITY_DURABILITY, getCar, PLAYER_CARS, PURCHASABLE_CARS } from './cars';
import { clamp } from './math';
import { Mission } from './mission';
import { SaveGame } from './save';

export const RENT_DISTANCE = 30000;
export const MAX_DAMAGE = 9000;
export const MAX_UPGRADE = 10;

export const EXCHANGE_RATES: [number, number][] = [
  [200, 2],
  [600, 5],
  [1500, 10],
];

export enum Outcome {
  Success = 0,
  Accident = 1,
  NoFuel = 2,
  OppWin = 3,
  OppLose = 4,
}

export interface Achievement {
  id: number;
  kind: number;
  required: number;
  coinReward: number;
  description: string;
}

export const ACHIEVEMENTS: Achievement[] = [
  { id: 0, kind: 0, required: 10000, coinReward: 200, description: 'Travel Distance 10+ km' },
  { id: 1, kind: 0, required: 100000, coinReward: 500, description: 'Travel Distance 100+ km' },
  { id: 2, kind: 1, required: 1000, coinReward: 200, description: 'Drift Length 1+ km' },
  { id: 3, kind: 1, required: 10000, coinReward: 1000, description: 'Drift Length 10+ km' },
  { id: 4, kind: 2, required: 10, coinReward: 200, description: 'Mission Clear 10+' },
  { id: 5, kind: 2, required: 100, coinReward: 500, description: 'Mission Clear 100+' },
  { id: 6, kind: 3, required: 10, coinReward: 200, description: 'Speed Mission Clear 10+' },
  { id: 7, kind: 4, required: 10, coinReward: 200, description: 'Highway Mission Clear 10+' },
  { id: 8, kind: 5, required: 10, coinReward: 200, description: 'Drift Mission Clear 10+' },
  { id: 9, kind: 6, required: 10, coinReward: 200, description: 'Fuel Efficiency Mission Clear 10+' },
  { id: 10, kind: 7, required: 10, coinReward: 200, description: 'VIP Escort Mission Clear 10+' },
  { id: 11, kind: 8, required: 10, coinReward: 200, description: 'Speed Parking Mission Clear 10+' },
  { id: 12, kind: 9, required: 10, coinReward: 200, description: 'Lane Submission Clear 10+' },
  { id: 13, kind: 9, required: 100, coinReward: 500, description: 'Lane Submission Clear 100+' },
  { id: 14, kind: 10, required: 10, coinReward: 200, description: 'Perfect Turn 10+' },
  { id: 15, kind: 10, required: 100, coinReward: 500, description: 'Perfect Turn 100+' },
  { id: 16, kind: 11, required: 100, coinReward: 200, description: 'Maximum Speed 100+ km/h' },
  { id: 17, kind: 12, required: 10, coinReward: 1000, description: 'Driver Level 10' },
  { id: 18, kind: 13, required: 1, coinReward: 200, description: 'Multiplayer First Win' },
  { id: 19, kind: 13, required: 10, coinReward: 500, description: 'Multiplayer Win 10+' },
  { id: 20, kind: 13, required: 100, coinReward: 1000, description: 'Multiplayer Win 100+' },
  { id: 21, kind: 14, required: 10, coinReward: 200, description: 'Broken Brake Mission Clear 10+' },
  { id: 22, kind: 15, required: 10, coinReward: 200, description: 'Truck Mission Clear 10+' },
  { id: 23, kind: 16, required: 10, coinReward: 200, description: 'Lane Mission Clear 10+' },
];

export function baseExpForLevel(level: number): number {
  let total = 0;
  let step = 4096;
  for (let i = 0; i < level; i++) {
    total += step;
    step = Math.trunc((step * 5) / 4);
  }
  return total;
}

export function levelForExp(exp: number): number {
  let threshold = 4096;
  let step = 4096;
  for (let level = 0; level < 10; level++) {
    if (exp < threshold) return level;
    step = Math.trunc((step * 5) / 4);
    threshold += step;
  }
  return 9;
}

export function classForRating(rating: number): number {
  if (rating < 0) return 0;
  if (rating < 1000) return 1;
  if (rating < 2000) return 2;
  if (rating < 3000) return 3;
  if (rating < 4000) return 4;
  if (rating < 6000) return 5;
  return 6;
}

export function ownsOrRents(s: SaveGame, c: number): boolean {
  return c < PURCHASABLE_CARS ? s.hasCar[c] : s.carRent[c] > 0;
}

export function bestCarId(s: SaveGame): number {
  for (let i = PLAYER_CARS - 1; i >= 1; i--) {
    if (ownsOrRents(s, i)) return i;
  }
  return 0;
}

export function upgradeCost(s: SaveGame, c: number, ability: number): number | null {
  if (c >= PLAYER_CARS || ability > 5 || !ownsOrRents(s, c)) return null;
  const cost = getCar(c).ability[ability] * 10 + s.upgrade[c][ability] * 50 - 50;
  return Math.max(cost, 50);
}

export function repairCost(c: number, damage: number): number {
  if (damage === 0) return 0;
  const d = clamp(damage, 1000, 9000);
  return Math.trunc((getCar(c).repairCost * d) / 40000);
}

export function buyCar(s: SaveGame, c: number): boolean {
  if (c < 1 || c >= PURCHASABLE_CARS || s.hasCar[c]) return false;
  const price = getCar(c).price;
  if (price < 0) {
    if (-price > s.coin) return false;
    s.coin += price;
  } else {
    if (price <= 0 || price > s.gold) return false;
    s.gold -= price;
  }
  s.hasCar[c] = true;
  return true;
}

export function rentCar(s: SaveGame, c: number): boolean {
  if (c < PURCHASABLE_CARS || c >= PLAYER_CARS) return false;
  if (s.hasCar[c] || s.carRent[c] > 0) return false;
  const price = getCar(c).price;
  if (price < 0) {
    if (-price > s.coin) return false;
    s.coin += price;
  } else {
    if (price <= 0 || price > s.gold) return false;
    s.gold -= price;
  }
  s.carRent[c] = RENT_DISTANCE;
  s.carDamage[c] = 0;
  return true;
}

export function buyCoin(s: SaveGame, coins: number, goldCost: number): boolean {
  if (coins >= 1 && goldCost >= 1 && s.gold >= goldCost) {
    s.gold -= goldCost;
    s.coin += coins;
    return true;
  }
  return false;
}

export function upgradeCar(s: SaveGame, c: number, ability: number): boolean {
  const cost = upgradeCost(s, c, ability);
  if (cost === null) return false;
  if (s.upgrade[c][ability] >= MAX_UPGRADE) return false;
  if (s.upgrade[c][ability] > s.driverLevel) return false;
  if (cost > s.coin) return false;
  s.coin -= cost;
  s.upgrade[c][ability] += 1;
  s.carDamage[c] = 0;
  return true;
}

export function repairCar(s: SaveGame, c: number): number | null {
  if (s.carDamage[c] <= 0) return null;
  const cost = repairCost(c, s.carDamage[c]);
  if (s.coin < cost) return null;
  s.coin -= cost;
  s.carDamage[c] = 0;
  return cost;
}

export function achievementStat(s: SaveGame, kind: number): number {
  switch (kind) {
    case 0: return s.travelDistance;
    case 1: return s.driftDistance;
    case 2: return s.missionsClearCount;
    case 3: return s.missionClear[0];
    case 4: return s.missionClear[1];
    case 5: return s.missionClear[2];
    case 6: return s.missionClear[3];
    case 7: return s.missionClear[4];
    case 8: return s.missionClear[5];
    case 9: return s.subMission;
    case 10: return s.perfectTurn;
    case 11: return Math.trunc(s.maxSpeed * 0.0036);
    case 12: return s.driverLevel + 1;
    case 13: return s.win;
    case 14: return s.missionClear[6];
    case 15: return s.missionClear[7];
    case 16: return s.missionClear[8];
    default: return 0;
  }
}

export interface RunStats {
  mission: Mission | null;
  car: number;
  travelDistance: number;
  driftDistance: number;
  travelTime: number;
  coinsAcquired: number;
  subMissions: number;
  perfectTurns: number;
  speedMax: number;
  speed: number;
  score: number;
}

export interface SuccessResult {
  rewardCoins: number;
  record: number;
  newRecord: boolean;
  previousRecord: number;
  unlocked: number[];
}

export function finishMission(s: SaveGame, run: RunStats, outcome: Outcome): number[] {
  s.travelDistance = Math.trunc(s.travelDistance + run.travelDistance);
  s.driftDistance = Math.trunc(s.driftDistance + run.driftDistance);
  s.travelSecond = Math.trunc(s.travelSecond + run.travelTime);
  s.coin += run.coinsAcquired;
  s.subMission += run.subMissions;
  s.perfectTurn += run.perfectTurns;
  if (run.speedMax * 1000.0 > s.maxSpeed) {
    s.maxSpeed = Math.trunc(run.speedMax * 1000.0);
  }
  if (run.mission !== Mission.Truck) {
    const c = run.car;
    s.carDamage[c] += Math.trunc(0.05 * run.travelDistance + run.driftDistance);
    if (outcome === Outcome.Accident) {
      const durability = getCar(c).ability[ABILITY_DURABILITY] + 10 + s.upgrade[c][ABILITY_DURABILITY];
      let d = Math.trunc((run.speed * 3000.0) / durability + 300.0);
      if (d < 321) d = 321;
      s.carDamage[c] += d;
    }
    if (s.carDamage[c] > MAX_DAMAGE) s.carDamage[c] = MAX_DAMAGE;
    if (c >= PURCHASABLE_CARS) {
      const left = Math.trunc(s.carRent[c] - run.travelDistance);
      if (left < 0) {
        s.carRent[c] = 0;
        s.carDamage[c] = 0;
      } else {
        s.carRent[c] = left;
      }
    }
  }
  const unlocked: number[] = [];
  for (const a of ACHIEVEMENTS) {
    if (s.achievement[a.id]) continue;
    if (achievementStat(s, a.kind) >= a.required) {
      s.coin += a.coinReward;
      s.achievement[a.id] = true;
      unlocked.push(a.id);
    }
  }
  return unlocked;
}

export function completeMissionSuccess(s: SaveGame, run: RunStats): SuccessResult {
  const mission = run.mission!;
  let record = Math.trunc(100.0 * run.score);
  if (record < 1) record = 1;
  let reward = Math.trunc(run.score * 0.3 + run.travelDistance * 0.01 + 7.0);
  if (reward < 25) reward = 25;
  s.coin += reward;
  s.driverExp += reward * 15;
  s.driverLevel = levelForExp(s.driverExp);
  s.missionsClearCount += 1;
  s.missionClear[mission] += 1;
  const prev = s.record[mission];
  const newRecord = prev > 0 ? record > prev : true;
  if (newRecord) s.record[mission] = record;
  const unlocked = finishMission(s, run, Outcome.Success);
  return { rewardCoins: reward, record, newRecord, previousRecord: prev, unlocked };
}
