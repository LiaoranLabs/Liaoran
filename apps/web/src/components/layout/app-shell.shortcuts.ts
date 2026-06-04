import type { TranslationKey } from "@/locales/schema";

export type ShortcutCombo = {
  kind: "chord";
  modifier: "mod";
  key: string;
} | {
  kind: "key";
  key: string;
};

export type ShortcutAction =
  | { type: "navigate"; to: string }
  | { type: "open-quick-add" }
  | { type: "toggle-command" }
  | { type: "open-shortcuts" };

export type AppShortcut = {
  id: string;
  category: "primary" | "navigate";
  labelKey: TranslationKey;
  combos: ShortcutCombo[];
  action: ShortcutAction;
};

export const APP_SHORTCUTS: AppShortcut[] = [
  {
    id: "command",
    category: "primary",
    labelKey: "shortcuts.command",
    combos: [
      { kind: "key", key: "/" },
      { kind: "chord", modifier: "mod", key: "k" },
      { kind: "chord", modifier: "mod", key: "s" },
    ],
    action: { type: "toggle-command" },
  },
  {
    id: "quick-add",
    category: "primary",
    labelKey: "quickAdd.button",
    combos: [{ kind: "key", key: "n" }],
    action: { type: "open-quick-add" },
  },
  {
    id: "shortcuts",
    category: "primary",
    labelKey: "shortcuts.open",
    combos: [{ kind: "key", key: "?" }],
    action: { type: "open-shortcuts" },
  },
  {
    id: "go-inbox",
    category: "navigate",
    labelKey: "sidebar.inbox",
    combos: [{ kind: "key", key: "i" }],
    action: { type: "navigate", to: "/inbox" },
  },
  {
    id: "go-today",
    category: "navigate",
    labelKey: "sidebar.today",
    combos: [{ kind: "key", key: "f" }],
    action: { type: "navigate", to: "/today" },
  },
  {
    id: "go-next",
    category: "navigate",
    labelKey: "command.goto.nextActions",
    combos: [{ kind: "key", key: "x" }],
    action: { type: "navigate", to: "/filters?status=next" },
  },
  {
    id: "go-waiting",
    category: "navigate",
    labelKey: "command.goto.waiting",
    combos: [{ kind: "key", key: "w" }],
    action: { type: "navigate", to: "/filters?status=waiting" },
  },
  {
    id: "go-calendar",
    category: "navigate",
    labelKey: "command.goto.scheduled",
    combos: [{ kind: "key", key: "d" }],
    action: { type: "navigate", to: "/calendar" },
  },
  {
    id: "go-projects",
    category: "navigate",
    labelKey: "sidebar.projects",
    combos: [{ kind: "key", key: "p" }],
    action: { type: "navigate", to: "/projects" },
  },
  {
    id: "go-someday",
    category: "navigate",
    labelKey: "command.goto.someday",
    combos: [{ kind: "key", key: "s" }],
    action: { type: "navigate", to: "/filters?status=someday" },
  },
];

function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;

  const tagName = target.tagName.toLowerCase();
  return (
    tagName === "input" ||
    tagName === "textarea" ||
    tagName === "select" ||
    target.isContentEditable ||
    target.closest('[contenteditable="true"]') !== null
  );
}

function isTextEntryBlocked(event: KeyboardEvent) {
  if (event.defaultPrevented) return false;
  return isEditableTarget(event.target);
}

function normalizedKey(event: KeyboardEvent) {
  return event.key.toLowerCase();
}

function isPlainChord(event: KeyboardEvent, combo: ShortcutCombo) {
  if (combo.kind !== "chord") return false;
  if (isTextEntryBlocked(event)) return false;
  if (event.shiftKey) return false;
  if (!(event.ctrlKey || event.metaKey)) return false;
  if (event.altKey) return false;
  if (normalizedKey(event) !== combo.key) return false;
  return true;
}

function isSingleKey(event: KeyboardEvent, combo: ShortcutCombo) {
  if (combo.kind !== "key") return false;
  if (isTextEntryBlocked(event)) return false;
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  if (event.shiftKey && combo.key !== "?") return false;
  if (normalizedKey(event) !== combo.key) return false;
  return true;
}

export function getShortcutAction(event: KeyboardEvent): ShortcutAction | null {
  if (event.defaultPrevented || isEditableTarget(event.target)) return null;

  for (const shortcut of APP_SHORTCUTS) {
    if (
      shortcut.combos.some(
        (combo) => isPlainChord(event, combo) || isSingleKey(event, combo),
      )
    ) {
      return shortcut.action;
    }
  }

  return null;
}

function shortcutHasAction(
  event: KeyboardEvent,
  predicate: (action: ShortcutAction) => boolean,
) {
  const action = getShortcutAction(event);
  return action ? predicate(action) : false;
}

export function shouldTriggerInboxShortcut(event: KeyboardEvent) {
  return shortcutHasAction(
    event,
    (action) => action.type === "navigate" && action.to === "/inbox",
  );
}

export function shouldTriggerQuickAddShortcut(event: KeyboardEvent) {
  return shortcutHasAction(event, (action) => action.type === "open-quick-add");
}
