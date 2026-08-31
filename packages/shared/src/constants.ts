export const POSITION_GAP = 65536;

export const POSITION_TOP_STEP = 100;

export function getPositionBetween(
  before: number | null,
  after: number | null,
): number {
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
