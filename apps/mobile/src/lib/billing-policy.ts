export function supportsStripeBilling(
  platform: string,
  organization: boolean,
): boolean {
  return platform === "web" || (platform === "android" && organization);
}
