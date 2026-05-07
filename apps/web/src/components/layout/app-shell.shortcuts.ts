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

function matchesPlainCtrl(event: KeyboardEvent, key: string) {
  if (event.defaultPrevented) return false;
  if (!(event.ctrlKey || event.metaKey)) return false;
  if (event.altKey || event.shiftKey) return false;
  if (event.key.toLowerCase() !== key) return false;
  if (isEditableTarget(event.target)) return false;
  return true;
}

export function shouldTriggerCaptureShortcut(event: KeyboardEvent) {
  return matchesPlainCtrl(event, "g");
}

export function shouldTriggerInboxShortcut(event: KeyboardEvent) {
  return matchesPlainCtrl(event, "i");
}
