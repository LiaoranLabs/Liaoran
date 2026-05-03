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

export function shouldTriggerCaptureShortcut(event: KeyboardEvent) {
  if (event.defaultPrevented) return false;
  if (!(event.ctrlKey || event.metaKey)) return false;
  if (event.altKey || event.shiftKey) return false;
  if (event.key.toLowerCase() !== "g") return false;
  if (isEditableTarget(event.target)) return false;

  return true;
}
