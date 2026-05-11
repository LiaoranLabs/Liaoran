import { describe, expect, it } from "vitest";

import {
  shouldTriggerInboxShortcut,
  shouldTriggerQuickAddShortcut,
} from "./app-shell.shortcuts";

function keydown(init: KeyboardEventInit, target?: HTMLElement) {
  const event = new KeyboardEvent("keydown", {
    key: "i",
    ctrlKey: true,
    bubbles: true,
    ...init,
  });
  target?.dispatchEvent(event);
  return event;
}

describe("shouldTriggerInboxShortcut", () => {
  it("accepts Ctrl+I and Cmd+I without extra modifiers", () => {
    expect(shouldTriggerInboxShortcut(keydown({ ctrlKey: true }))).toBe(true);
    expect(
      shouldTriggerInboxShortcut(keydown({ ctrlKey: false, metaKey: true })),
    ).toBe(true);
  });

  it("ignores other keys and modified shortcuts", () => {
    expect(shouldTriggerInboxShortcut(keydown({ key: "g" }))).toBe(false);
    expect(shouldTriggerInboxShortcut(keydown({ altKey: true }))).toBe(false);
    expect(shouldTriggerInboxShortcut(keydown({ shiftKey: true }))).toBe(false);
  });

  it("ignores shortcuts from text entry targets", () => {
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const editor = document.createElement("div");
    editor.setAttribute("contenteditable", "true");
    document.body.append(input, textarea, editor);

    expect(shouldTriggerInboxShortcut(keydown({}, input))).toBe(false);
    expect(shouldTriggerInboxShortcut(keydown({}, textarea))).toBe(false);
    expect(shouldTriggerInboxShortcut(keydown({}, editor))).toBe(false);
  });
});

describe("shouldTriggerQuickAddShortcut", () => {
  it("accepts Ctrl+G and Cmd+G without extra modifiers", () => {
    expect(
      shouldTriggerQuickAddShortcut(keydown({ key: "g", ctrlKey: true })),
    ).toBe(true);
    expect(
      shouldTriggerQuickAddShortcut(
        keydown({ key: "g", ctrlKey: false, metaKey: true }),
      ),
    ).toBe(true);
  });

  it("ignores other keys and modified shortcuts", () => {
    expect(
      shouldTriggerQuickAddShortcut(keydown({ key: "i", ctrlKey: true })),
    ).toBe(false);
    expect(
      shouldTriggerQuickAddShortcut(
        keydown({ key: "g", ctrlKey: true, altKey: true }),
      ),
    ).toBe(false);
    expect(
      shouldTriggerQuickAddShortcut(
        keydown({ key: "g", ctrlKey: true, shiftKey: true }),
      ),
    ).toBe(false);
  });

  it("ignores shortcuts from text entry targets", () => {
    const input = document.createElement("input");
    document.body.append(input);
    expect(
      shouldTriggerQuickAddShortcut(
        keydown({ key: "g", ctrlKey: true }, input),
      ),
    ).toBe(false);
  });
});
