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

// Ctrl+<key> / Cmd+<key>, no other modifiers, and not when the user
// is typing into something — same gate every app-shell shortcut uses.
function isPlainCtrl(event: KeyboardEvent, key: string) {
  if (event.defaultPrevented) return false;
  if (!(event.ctrlKey || event.metaKey)) return false;
  if (event.altKey || event.shiftKey) return false;
  if (event.key.toLowerCase() !== key) return false;
  if (isEditableTarget(event.target)) return false;
  return true;
}

export function shouldTriggerInboxShortcut(event: KeyboardEvent) {
  return isPlainCtrl(event, "i");
}

// Ctrl+G / Cmd+G opens the quick-add task dialog from anywhere in
// the app shell. "G" was picked over "N" / "T" because the browser
// already owns Ctrl+N (new window) and Ctrl+T (new tab); Ctrl+G is
// stock "find next" in some browsers but rarely used and easy to
// preventDefault since we only fire outside text inputs.
export function shouldTriggerQuickAddShortcut(event: KeyboardEvent) {
  return isPlainCtrl(event, "g");
}
