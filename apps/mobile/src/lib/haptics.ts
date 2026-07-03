import * as Haptics from "expo-haptics";

export const ImpactFeedbackStyle = Haptics.ImpactFeedbackStyle;

/**
 * Fire-and-forget impact haptic. `impactAsync` rejects on simulators /
 * unsupported hardware, so the rejection is swallowed — callers pair it with a
 * visible fallback (a scale pop, a jiggle) rather than relying on the buzz.
 */
export function playImpact(
  style: Haptics.ImpactFeedbackStyle = Haptics.ImpactFeedbackStyle.Medium,
): void {
  void Haptics.impactAsync(style).catch(() => {});
}
