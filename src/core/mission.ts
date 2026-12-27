import { JavaRandom } from './rng';

export enum Mission {
  Speed = 0,
  Highway = 1,
  Drift = 2,
  Fuel = 3,
  Vip = 4,
  Parking = 5,
  BrokenBrake = 6,
  Truck = 7,
  Lane = 8,
  OpenWorld = 9,
}

export const ALL_MISSIONS: Mission[] = [
  Mission.Speed,
  Mission.Highway,
  Mission.Drift,
  Mission.Fuel,
  Mission.Vip,
  Mission.Parking,
  Mission.BrokenBrake,
  Mission.Truck,
  Mission.Lane,
  Mission.OpenWorld,
];

export const MISSION_NAMES: string[] = [
  'SPEED',
  'HIGHWAY',
  'DRIFT',
  'FUEL',
  'VIP ESCORT',
  'PARKING',
  'BROKEN BRAKE',
  'TRUCK',
  'LANE',
  'OPEN WORLD',
];

export function blocksForMission(m: Mission): number {
  switch (m) {
    case Mission.Truck: return 5;
    case Mission.Speed: return 6;
    case Mission.Highway: return 9;
    case Mission.Lane: return 8;
    case Mission.Parking: return 2;
    case Mission.BrokenBrake: return 6;
    case Mission.OpenWorld: return 999999;
    default: return 5;
  }
}

export function startFuel(m: Mission): number {
  return m === Mission.Fuel ? 100.0 : 500.0;
}

export const REL_STRAIGHT = 0;
export const REL_RIGHT = 1;
export const REL_UTURN = 2;
export const REL_LEFT = 3;

export class MissionInfo {
  mission: Mission;
  directions: number[] = new Array(20).fill(0);
  aicar: number[] = new Array(40).fill(0);
  private last = -1;
  private lastLast = -1;
  private lastLastLast = -1;

  constructor(mission: Mission) {
    this.mission = mission;
  }

  generate(current: Mission, rng: JavaRandom): void {
    const cur = current as number;
    let n = cur;
    while (true) {
      n = (n + 1 + rng.nextIntBound(8)) % 9;
      if (
        n !== cur &&
        n !== this.last &&
        n !== this.lastLast &&
        n !== this.lastLastLast &&
        n !== 3 &&
        n !== 4
      ) {
        this.lastLastLast = this.lastLast;
        this.lastLast = this.last;
        this.last = this.mission as number;
        this.mission = n as Mission;
        this.generateDirections(rng);
        return;
      }
    }
  }

  generateDirections(rng: JavaRandom): void {
    const m = this.mission as number;
    let i4 = m === 0 ? 6 : 5;
    if (m === 1) i4 = 9;
    if (m === 5) i4 = 2;
    const i5 = m !== 6 ? i4 : 6;

    let idx = 0;
    let z2 = false;
    let count = 0;
    let last = 0;
    let lastLast = 2;
    while (idx < 20) {
      let n = 0;
      while (true) {
        n = rng.nextIntBound(4);
        if (m === 1 || m === 8) {
          n = 0;
          break;
        }
        if (m === 5) {
          if (n !== 0 && n !== 2 && n !== last && (n !== 2 || (!z2 && lastLast !== 2 && m !== 5 && m !== 2))) {
            break;
          }
        } else if (m !== 4 || count < i5 || (n !== 0 && n !== 2)) {
          if (n !== last) {
            break;
          }
        }
      }
      this.directions[idx] = n;
      if (n === 2) z2 = true;
      count += 1;
      idx += 1;
      lastLast = last;
      last = n;
    }

    let n = rng.nextIntBound(3);
    for (let i = 0; i < 40; i++) {
      this.aicar[i] = n;
      n = (n + 1 + rng.nextIntBound(2)) % 3;
    }
  }
}
