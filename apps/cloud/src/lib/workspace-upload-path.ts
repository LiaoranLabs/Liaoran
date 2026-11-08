import { WORKSPACE_ROOT } from "@liaoran/shared/files/workspace-display";

export function parentDirForUploadPath(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx <= 0 ? "/" : path.slice(0, idx);
}

export function normalizeWorkspacePath(path: string): string {
  const resolved: string[] = [];
  for (const part of path.split("/")) {
    if (part === "..") resolved.pop();
    else if (part && part !== ".") resolved.push(part);
  }
  const root = WORKSPACE_ROOT.slice(1);
  if (resolved[0] !== root) resolved.unshift(root);
  return `/${resolved.join("/")}`;
}
