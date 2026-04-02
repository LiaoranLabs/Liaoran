export const POSITION_GAP = 65536;
export const POSITION_MIN = 0;

export function getPositionBetween(before: number | null, after: number | null): number {
  const b = before ?? 0;
  const a = after ?? b + POSITION_GAP;
  return (b + a) / 2;
}
