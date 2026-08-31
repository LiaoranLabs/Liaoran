import type { ProjectFileEntry } from "./use-project-files";

type SortableFileEntry = Pick<ProjectFileEntry, "name" | "type">;

export function sortFileEntries<T extends SortableFileEntry>(
  entries: readonly T[],
): T[] {
  return [...entries].sort(compareFileEntries);
}

function compareFileEntries(
  a: SortableFileEntry,
  b: SortableFileEntry,
): number {
  if (a.type === "directory" && b.type !== "directory") return -1;
  if (a.type !== "directory" && b.type === "directory") return 1;
  return a.name.localeCompare(b.name);
}
