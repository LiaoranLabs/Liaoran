import * as Haptics from "expo-haptics";

export const ImpactFeedbackStyle = Haptics.ImpactFeedbackStyle;


export function playImpact(
  style: Haptics.ImpactFeedbackStyle = Haptics.ImpactFeedbackStyle.Medium,
): void {
  void Haptics.impactAsync(style).catch(() => {});
}
