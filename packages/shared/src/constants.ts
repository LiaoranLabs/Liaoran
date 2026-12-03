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

export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;

export const STORE_SUBSCRIPTION_URLS = {
  apple: "https://apps.apple.com/account/subscriptions",
  googlePlay: "https://play.google.com/store/account/subscriptions",
} as const;

export const LIAORAN_APP_LINKS = {
  appStore: "https://apps.apple.com/app/liaoran-get-things-done/id6772566021",
  googlePlay: "https://play.google.com/store/apps/details?id=com.liaoran.app",
} as const;

export const LIAORAN_COMMUNITY_LINKS = {
  x: "https://x.com/LiaoranLabs",
  discord: "https://discord.gg/3FKswCTzFp",
  github: "https://github.com/LiaoranLabs/Liaoran",
} as const;
