export interface PaintPreset {
  id: string;
  label: string;
  hex: string;
}

export const PAINT_PRESETS: readonly PaintPreset[] = [
  { id: 'red', label: 'Red', hex: '#c8121b' },
  { id: 'green', label: 'Green', hex: '#166438' },
  { id: 'royal-blue', label: 'Royal Blue', hex: '#1250cc' },
  { id: 'gold', label: 'Gold', hex: '#d4a23e' },
  { id: 'black', label: 'Black', hex: '#14161a' },
  { id: 'white', label: 'White', hex: '#eceff4' },
];

/** Default factory paint hex for each player car (indices 0..8). */
export const DEFAULT_CAR_COLORS: readonly string[] = [
  '#1b2028', // 0: SUV 4X4 (Obsidian Metallic)
  '#d4a23e', // 1: Bentley Mulsanne (Imperial Gold lower body + fixed Chrome Silver upper)
  '#9aa6b0', // 2: Mercedes-Benz 300 SEL (Astral Silver)
  '#164234', // 3: Mercedes-Benz 560 SEL (Malachite Emerald)
  '#c8121b', // 4: Shelby Mustang GT (Candy Race Red)
  '#166438', // 5: Jeep Compass 2021 (Emerald Green)
  '#1250cc', // 6: Shelby Cobra 427 (Royal Blue + fixed twin White racing stripes)
  '#c8ced8', // 7: Audi R8 V10 (Suzuka Metallic Silver + carbon blades)
  '#14161a', // 8: Brabus G63 6x6 (Obsidian Metallic + carbon flares/scoop)
];

/** Optional subtle badge note shown in the garage explaining locked two-tone parts. */
export const CAR_PAINT_LOCK_NOTE: Readonly<Record<number, string>> = {
  1: 'Chrome top locked',
  6: 'White stripes locked',
  7: 'Carbon blades locked',
  8: 'Carbon flares locked',
};

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function normalizeHexColor(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!HEX_COLOR_RE.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

export function resolveCarPaintHex(carIndex: number, savedColors: readonly string[]): string {
  const saved = normalizeHexColor(savedColors[carIndex]);
  if (saved) return saved;
  return DEFAULT_CAR_COLORS[carIndex] ?? '#c8121b';
}
