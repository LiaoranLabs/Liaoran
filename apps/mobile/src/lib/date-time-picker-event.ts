const ANDROID_DATE_TIME_PICKER_SET = "set";

export function getAndroidDateTimePickerEventType(event: unknown): string | null {
  if (typeof event !== "object" || event == null) return null;
  const type = (event as { type?: unknown }).type;
  return typeof type === "string" ? type : null;
}

export function shouldCommitAndroidDateTimePickerEvent(event: unknown): boolean {
  const type = getAndroidDateTimePickerEventType(event);
  return type == null || type === ANDROID_DATE_TIME_PICKER_SET;
}

export function shouldCloseAndroidDateTimePickerEvent(event: unknown): boolean {
  return getAndroidDateTimePickerEventType(event) != null;
}
