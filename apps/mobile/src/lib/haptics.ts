import * as Haptics from "expo-haptics";

export const ImpactFeedbackStyle = Haptics.ImpactFeedbackStyle;
export const NotificationFeedbackType = Haptics.NotificationFeedbackType;

export function playImpact(
  style: Haptics.ImpactFeedbackStyle = Haptics.ImpactFeedbackStyle.Medium,
): void {
  void Haptics.impactAsync(style).catch(() => {});
}

export function playNotification(type: Haptics.NotificationFeedbackType): void {
  void Haptics.notificationAsync(type).catch(() => {});
}
