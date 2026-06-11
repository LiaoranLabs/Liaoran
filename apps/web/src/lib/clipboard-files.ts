interface ClipboardFileItem {
  kind: string;
  getAsFile: () => File | null;
}

interface ClipboardFileSource {
  files: ArrayLike<File>;
  items: ArrayLike<ClipboardFileItem>;
}

interface PasteTargetLike {
  nodeName?: string;
  parentElement?: PasteTargetLike | null;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
}

function isTextEditingPasteTarget(target: EventTarget | null): boolean {
  let current = target as PasteTargetLike | null;

  while (current) {
    const nodeName = current.nodeName?.toLowerCase();
    if (nodeName === "input" || nodeName === "textarea") return true;
    if (current.isContentEditable) return true;

    const contentEditable = current.getAttribute?.("contenteditable");
    if (
      contentEditable === "" ||
      contentEditable?.toLowerCase() === "true"
    ) {
      return true;
    }

    current = current.parentElement ?? null;
  }

  return false;
}

export function collectClipboardFiles(
  source: ClipboardFileSource,
  target: EventTarget | null = null,
): File[] {
  if (isTextEditingPasteTarget(target)) return [];

  const directFiles = Array.from(source.files);
  if (directFiles.length > 0) return directFiles;

  return Array.from(source.items)
    .filter((item) => item.kind === "file")
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null);
}
