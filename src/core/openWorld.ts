/**
 * Open World Wall Gate Helper
 * Checks whether a local coordinate along a block arm lies inside either wide
 * carved wall gate gap ([17.0..33.0] and [45.0..60.0]) so cars can drive cleanly
 * between the road and the house promenade.
 */
export function isInOpenWallGate(absCoord: number): boolean {
  return (absCoord > 17.6 && absCoord < 32.4) || (absCoord > 45.6 && absCoord < 59.4);
}
