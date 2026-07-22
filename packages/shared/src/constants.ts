export const POSITION_GAP = 65536;
export const POSITION_MIN = 0;
// Step used when placing before the first element. Linear (not halving —
// halving toward zero underflows the float to 0 after ~1100 consecutive
// top placements, collapsing the scope's order into ties) and small
// enough to keep values readable, but with room for ~100 midpoint
// insertions between consecutive top placements before fractions get long.
export const POSITION_TOP_STEP = 100;

export function getPositionBetween(before: number | null, after: number | null): number {
  // Order fields are plain numbers compared numerically, so stepping
  // below the first element may go negative — that's fine everywhere.
  if (before === null && after !== null) return after - POSITION_TOP_STEP;
  const b = before ?? 0;
  const a = after ?? b + POSITION_GAP;
  return (b + a) / 2;
}

export const DAY_MS = 86_400_000;

export const LIAORAN_COMMUNITY_LINKS = {
  x: "https://x.com/LiaoranLabs",
  discord: "https://discord.gg/3FKswCTzFp",
} as const;
