import type { KeyboardEvent as ReactKeyboardEvent } from "react";

/**
 * True when a keyboard event was synthesised by an active IME
 * composition (Chinese / Japanese / Korean input). Use it to skip
 * Enter / Tab / Esc handlers so the candidate-commit keystroke
 * doesn't double as a form submit, autocomplete-accept, etc.
 *
 * Two signals because a single one isn't reliable across the
 * browser / IME matrix:
 *   - `isComposing` is the spec-blessed flag, true on the keydown
 *     that ends a composition (e.g. Enter that commits a candidate).
 *   - `keyCode === 229` is the legacy "Process" key fallback some
 *     older Chromium / Safari / IME combos still surface during
 *     composition.
 */
export function isImeComposing(
  e: ReactKeyboardEvent | KeyboardEvent,
): boolean {
  const native = "nativeEvent" in e ? e.nativeEvent : e;
  return native.isComposing || native.keyCode === 229;
}
