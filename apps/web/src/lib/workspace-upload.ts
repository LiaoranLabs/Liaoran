import {
  getWorkspaceUploadLimitViolation,
  type WorkspaceUploadConflict,
  type WorkspaceUploadLimitOptions,
  type WorkspaceUploadLimitViolation,
} from "@liaoran/shared/files/workspace-upload";

export type { WorkspaceUploadConflict };

export type WorkspaceUploadFile = File & {
  webkitRelativePath?: string;
  relativePath?: string;
};

type FileSystemEntryLike = {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
};

type FileSystemFileEntryLike = FileSystemEntryLike & {
  file: (
    successCallback: (file: File) => void,
    errorCallback?: (error: unknown) => void,
  ) => void;
};

type FileSystemDirectoryEntryLike = FileSystemEntryLike & {
  createReader: () => {
    readEntries: (
      successCallback: (entries: FileSystemEntryLike[]) => void,
      errorCallback?: (error: unknown) => void,
    ) => void;
  };
};

type DataTransferItemWithEntry = DataTransferItem & {
  webkitGetAsEntry?: () => FileSystemEntryLike | null;
};

type DropLike = {
  items?:
    | Iterable<DataTransferItemWithEntry>
    | ArrayLike<DataTransferItemWithEntry>;
  files?: Iterable<File> | ArrayLike<File>;
};

/** The streaming-upload wire format lives in packages/shared (mobile
 *  builds the same URL) — re-exported so hook and manager callers keep
 *  one import site. */
export { workspaceUploadWirePath as workspaceUploadUrl } from "@liaoran/shared/files/workspace-upload";

export function getUploadRelativePath(file: File): string {
  const uploadFile = file as WorkspaceUploadFile;
  return uploadFile.relativePath || uploadFile.webkitRelativePath || file.name;
}

export function withUploadRelativePath(
  file: File,
  relativePath: string,
): WorkspaceUploadFile {
  Object.defineProperty(file, "relativePath", {
    configurable: true,
    enumerable: false,
    value: relativePath,
  });
  return file as WorkspaceUploadFile;
}

export function getWorkspaceUploadLimitViolationForFiles(
  files: File[],
  options?: WorkspaceUploadLimitOptions,
): WorkspaceUploadLimitViolation | null {
  return getWorkspaceUploadLimitViolation(
    files.map((file) => ({
      name: file.name,
      size: file.size,
      relativePath: getUploadRelativePath(file),
    })),
    options,
  );
}

export async function collectDroppedUploadFiles(
  dataTransfer: DropLike,
): Promise<WorkspaceUploadFile[]> {
  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  const entries = items
    .filter((item) => item.kind === "file")
    .map((item) => item.webkitGetAsEntry?.())
    .filter((entry): entry is FileSystemEntryLike => !!entry);

  if (entries.length === 0) {
    return (dataTransfer.files ? Array.from(dataTransfer.files) : []).map(
      (file) => withUploadRelativePath(file, getUploadRelativePath(file)),
    );
  }

  const nested = await Promise.all(
    entries.map((entry) => collectEntryFiles(entry, "")),
  );
  return nested.flat();
}

async function collectEntryFiles(
  entry: FileSystemEntryLike,
  parentPath: string,
): Promise<WorkspaceUploadFile[]> {
  const relativePath = parentPath ? `${parentPath}/${entry.name}` : entry.name;
  if (entry.isFile) {
    const file = await readFileEntry(entry as FileSystemFileEntryLike);
    return [withUploadRelativePath(file, relativePath)];
  }
  if (!entry.isDirectory) return [];

  const children = await readDirectoryEntries(
    entry as FileSystemDirectoryEntryLike,
  );
  const nested = await Promise.all(
    children.map((child) => collectEntryFiles(child, relativePath)),
  );
  return nested.flat();
}

function readFileEntry(entry: FileSystemFileEntryLike): Promise<File> {
  return new Promise((resolve, reject) => {
    entry.file(resolve, reject);
  });
}

async function readDirectoryEntries(
  entry: FileSystemDirectoryEntryLike,
): Promise<FileSystemEntryLike[]> {
  const reader = entry.createReader();
  const batches: FileSystemEntryLike[] = [];

  while (true) {
    const batch = await new Promise<FileSystemEntryLike[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) break;
    batches.push(...batch);
  }

  return batches;
}
