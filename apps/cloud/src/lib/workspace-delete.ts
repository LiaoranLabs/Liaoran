type WorkspaceDeleteEntry = {
  path: string;
  type: "file" | "directory" | "symlink";
};

export interface WorkspaceDeleteTarget {
  readDir(path: string): Promise<WorkspaceDeleteEntry[]>;
  rm(
    path: string,
    opts?: { recursive?: boolean; force?: boolean },
  ): Promise<void>;
}

function isSqlitePatternComplexityError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return message.includes("LIKE or GLOB pattern too complex");
}

async function removeByWalkingDirectory(
  workspace: WorkspaceDeleteTarget,
  path: string,
): Promise<void> {
  const entries = await workspace.readDir(path);
  for (const entry of entries) {
    if (entry.type === "directory") {
      await removeByWalkingDirectory(workspace, entry.path);
    } else {
      await workspace.rm(entry.path, { force: true });
    }
  }
  await workspace.rm(path, { force: true });
}

export async function removeWorkspacePath(
  workspace: WorkspaceDeleteTarget,
  path: string,
  opts?: { recursive?: boolean; force?: boolean },
): Promise<void> {
  try {
    await workspace.rm(path, opts);
  } catch (err) {
    if (!opts?.recursive || !isSqlitePatternComplexityError(err)) {
      throw err;
    }
    await removeByWalkingDirectory(workspace, path);
  }
}
