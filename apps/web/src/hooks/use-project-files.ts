export interface ProjectFileEntry {
  path: string;
  name: string;
  type: "file" | "directory" | "symlink";
  mimeType: string;
  size: number;
  createdAt: number;
  updatedAt: number;
  target?: string;
}
