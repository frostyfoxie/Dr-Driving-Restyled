export const ABILITY_ENGINE = 0;
export const ABILITY_BRAKE = 1;
export const ABILITY_TIRE = 2;
export const ABILITY_FUEL = 3;
export const ABILITY_COMFORT = 4;
export const ABILITY_DURABILITY = 5;

export const PURCHASABLE_CARS = 9;
export const PLAYER_CARS = 9;
export const TRUCK_CAR = 9;
export const CAR_COUNT = 10;

export interface CarInfo {
  no: number;
  name: string;
  ability: [number, number, number, number, number, number];
  halfLength: number;
  halfWidth: number;
  eye: number;
  eyeHeight: number;
  wheelFactor: number;
  pitch: number;
  repairCost: number;
  /** < 0: coins, > 0: gold, 0: free */
  price: number;
  wheelHeight: number;
  wheelFront: number;
  wheelBack: number;
  wheelWidthRatio: number;
}

export const CAR_TABLE: CarInfo[] = [
  { no: 0, name: "SUV 4X4", ability: [25, 25, 25, 35, 35, 45], halfLength: 2.18, halfWidth: 0.88, eye: 1.15, eyeHeight: 1.4, wheelFactor: 18.2, pitch: 1.05, repairCost: 100, price: 0, wheelHeight: 0.36, wheelFront: 1.37, wheelBack: 1.24, wheelWidthRatio: 1.2 },
  { no: 1, name: "MULSANNE", ability: [30, 20, 30, 20, 40, 30], halfLength: 2.38, halfWidth: 0.88, eye: 1.6, eyeHeight: 1.16, wheelFactor: 18.0, pitch: 1.0, repairCost: 200, price: -2000, wheelHeight: 0.32, wheelFront: 1.65, wheelBack: 1.32, wheelWidthRatio: 1.25 },
  { no: 2, name: "300 SEL", ability: [34, 36, 34, 30, 44, 40], halfLength: 2.47, halfWidth: 0.89, eye: 1.45, eyeHeight: 1.24, wheelFactor: 18.0, pitch: 1.0, repairCost: 220, price: -2000, wheelHeight: 0.324, wheelFront: 1.661, wheelBack: 1.167, wheelWidthRatio: 1.25 },
  { no: 3, name: "560 SEL", ability: [42, 40, 40, 34, 50, 46], halfLength: 2.48, halfWidth: 0.9, eye: 1.5, eyeHeight: 1.26, wheelFactor: 18.0, pitch: 1.0, repairCost: 260, price: -5000, wheelHeight: 0.312, wheelFront: 1.579, wheelBack: 1.305, wheelWidthRatio: 1.26 },
  { no: 4, name: "MUSTANG", ability: [58, 54, 56, 24, 36, 34], halfLength: 2.36, halfWidth: 0.91, eye: 1.4, eyeHeight: 1.14, wheelFactor: 18.6, pitch: 0.95, repairCost: 340, price: -9000, wheelHeight: 0.341, wheelFront: 1.416, wheelBack: 1.231, wheelWidthRatio: 1.28 },
  { no: 5, name: "COMPASS", ability: [48, 50, 50, 46, 55, 60], halfLength: 2.21, halfWidth: 0.96, eye: 1.25, eyeHeight: 1.48, wheelFactor: 18.2, pitch: 1.05, repairCost: 360, price: 100, wheelHeight: 0.352, wheelFront: 1.285, wheelBack: 1.362, wheelWidthRatio: 1.28 },
  { no: 6, name: "COBRA", ability: [70, 66, 68, 28, 40, 36], halfLength: 2.04, halfWidth: 0.94, eye: 1.15, eyeHeight: 1.04, wheelFactor: 18.8, pitch: 0.9, repairCost: 480, price: 250, wheelHeight: 0.315, wheelFront: 1.347, wheelBack: 1.07, wheelWidthRatio: 1.32 },
  { no: 7, name: "AUDI R8", ability: [82, 80, 78, 32, 54, 48], halfLength: 2.25, halfWidth: 0.98, eye: 1.42, eyeHeight: 0.93, wheelFactor: 18.8, pitch: 0.92, repairCost: 520, price: 350, wheelHeight: 0.320, wheelFront: 1.241, wheelBack: 1.455, wheelWidthRatio: 1.34 },
  { no: 8, name: "BRABUS 6X6", ability: [88, 76, 86, 38, 68, 95], halfLength: 2.94, halfWidth: 1.08, eye: 1.72, eyeHeight: 1.70, wheelFactor: 17.4, pitch: 1.12, repairCost: 600, price: 500, wheelHeight: 0.460, wheelFront: 2.091, wheelBack: 2.105, wheelWidthRatio: 1.36 },
  { no: 9, name: "TRUCK", ability: [10, 10, 30, 10, 10, 10], halfLength: 4.1, halfWidth: 1.1, eye: 2.0, eyeHeight: 2.0, wheelFactor: 12.0, pitch: 3.0, repairCost: 0, price: 0, wheelHeight: 0.471, wheelFront: 2.801, wheelBack: 2.954, wheelWidthRatio: 1.63 },
];

export function getCar(i: number): CarInfo {
  return CAR_TABLE[Math.max(0, Math.min(CAR_COUNT - 1, i))];
}
