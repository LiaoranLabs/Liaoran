import { describe, expect, it } from "vitest";

import { shouldTriggerCaptureShortcut } from "./app-shell.shortcuts";

function keydown(init: KeyboardEventInit, target?: HTMLElement) {
  const event = new KeyboardEvent("keydown", {
    key: "g",
    ctrlKey: true,
    bubbles: true,
    ...init,
  });
  target?.dispatchEvent(event);
  return event;
}

describe("shouldTriggerCaptureShortcut", () => {
  it("accepts Ctrl+G and Cmd+G without extra modifiers", () => {
    expect(shouldTriggerCaptureShortcut(keydown({ ctrlKey: true }))).toBe(true);
    expect(shouldTriggerCaptureShortcut(keydown({ ctrlKey: false, metaKey: true }))).toBe(true);
  });

  it("ignores other keys and modified shortcuts", () => {
    expect(shouldTriggerCaptureShortcut(keydown({ key: "i" }))).toBe(false);
    expect(shouldTriggerCaptureShortcut(keydown({ altKey: true }))).toBe(false);
    expect(shouldTriggerCaptureShortcut(keydown({ shiftKey: true }))).toBe(false);
  });

  it("ignores shortcuts from text entry targets", () => {
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const editor = document.createElement("div");
    editor.setAttribute("contenteditable", "true");
    document.body.append(input, textarea, editor);

    expect(shouldTriggerCaptureShortcut(keydown({}, input))).toBe(false);
    expect(shouldTriggerCaptureShortcut(keydown({}, textarea))).toBe(false);
    expect(shouldTriggerCaptureShortcut(keydown({}, editor))).toBe(false);
  });
});
