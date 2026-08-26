import type { KeyboardEvent as ReactKeyboardEvent } from "react";


export function isImeComposing(
  e: ReactKeyboardEvent | KeyboardEvent,
): boolean {
  const native = "nativeEvent" in e ? e.nativeEvent : e;
  return native.isComposing || native.keyCode === 229;
}
