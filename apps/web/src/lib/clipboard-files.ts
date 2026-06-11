interface ClipboardFileItem {
  kind: string;
  getAsFile: () => File | null;
}

interface ClipboardFileSource {
  files: ArrayLike<File>;
  items: ArrayLike<ClipboardFileItem>;
}

export function collectClipboardFiles(source: ClipboardFileSource): File[] {
  const directFiles = Array.from(source.files);
  if (directFiles.length > 0) return directFiles;

  return Array.from(source.items)
    .filter((item) => item.kind === "file")
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null);
}
