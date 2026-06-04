import { describe, expect, it } from "vitest";

import {
  APP_SHORTCUTS,
  getShortcutAction,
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

describe("APP_SHORTCUTS", () => {
  it("lists primary actions and route navigation shortcuts", () => {
    expect(APP_SHORTCUTS.map((shortcut) => shortcut.id)).toEqual([
      "command",
      "quick-add",
      "shortcuts",
      "go-inbox",
      "go-today",
      "go-next",
      "go-waiting",
      "go-calendar",
      "go-projects",
      "go-someday",
    ]);

    expect(
      APP_SHORTCUTS.filter((shortcut) => shortcut.category === "navigate"),
    ).toHaveLength(7);
  });

  it("matches command, help, and single-key navigation shortcuts without browser-only keys", () => {
    expect(getShortcutAction(keydown({ key: "/", ctrlKey: false }))).toEqual({
      type: "toggle-command",
    });
    expect(getShortcutAction(keydown({ key: "k", ctrlKey: true }))).toEqual({
      type: "toggle-command",
    });
    expect(
      getShortcutAction(keydown({ key: "k", ctrlKey: false, metaKey: true })),
    ).toEqual({ type: "toggle-command" });
    expect(
      getShortcutAction(keydown({ key: "?", ctrlKey: false, shiftKey: true })),
    ).toEqual({
      type: "open-shortcuts",
    });
    expect(
      getShortcutAction(keydown({ key: "3", ctrlKey: false, altKey: true })),
    ).toBeNull();

    const navigationShortcuts = APP_SHORTCUTS.filter(
      (shortcut) => shortcut.category === "navigate",
    );
    expect(
      navigationShortcuts.flatMap((shortcut) =>
        shortcut.combos.filter((combo) => combo.kind === "chord"),
      ),
    ).not.toContainEqual(expect.objectContaining({ modifier: "alt" }));
    expect(
      getShortcutAction(keydown({ key: "x", ctrlKey: false })),
    ).toEqual({
      type: "navigate",
      to: "/filters?status=next",
    });
    expect(
      getShortcutAction(keydown({ key: "w", ctrlKey: false })),
    ).toEqual({
      type: "navigate",
      to: "/filters?status=waiting",
    });
    expect(getShortcutAction(keydown({ key: "i", ctrlKey: false }))).toEqual({
      type: "navigate",
      to: "/inbox",
    });
    expect(getShortcutAction(keydown({ key: "n", ctrlKey: false }))).toEqual({
      type: "open-quick-add",
    });
    expect(getShortcutAction(keydown({ key: "l", ctrlKey: false }))).toBeNull();
    expect(getShortcutAction(keydown({ key: "0", ctrlKey: false }))).toBeNull();
  });

  it("does not fire global shortcuts while editing text", () => {
    const input = document.createElement("input");
    document.body.append(input);

    expect(
      getShortcutAction(keydown({ key: "k", ctrlKey: true }, input)),
    ).toBeNull();
    expect(
      getShortcutAction(keydown({ key: "/", ctrlKey: false }, input)),
    ).toBeNull();
  });
});
