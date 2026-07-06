/**
 * One-way workspace↔container crossings. Hydrate copies durable files
 * INTO the container at provision; export copies ONE file back out.
 * There is deliberately no sync, no mirroring, no bulk export — that
 * machinery was the old branch's data-loss failure mode.
 */
export const HYDRATE_MARKER = "/workspace/.liaoran-hydrated";
export const HYDRATE_TOTAL_CAP_BYTES = 50 * 1024 * 1024;

/** Structural subset of the SDK sandbox we stage against — mockable. */
export interface SandboxFiles {
  readFile(path: string): Promise<{ content: string }>;
  writeFile(path: string, content: string | Uint8Array): Promise<void>;
  mkdir(path: string, opts?: { recursive?: boolean }): Promise<void>;
}

export interface HydrateSource {
  readWorkspaceFile(path: string): Promise<Uint8Array | null>;
  /** Recursive FILE paths under `dir` (no directories). */
  listWorkspaceDir(dir: string): Promise<string[]>;
  /** e.g. "/projects/acme/" (trailing slash); null = no bound project. */
  projectDir: string | null;
  /** Workspace-absolute file paths pinned to the task. */
  attachmentPaths: string[];
  maxFileBytes: number;
  maxTotalBytes: number;
}

export interface HydrateReport {
  hydrated: boolean;
  files: number;
  skippedTooLarge: number;
}

/** Export/read guard: file paths must stay under /workspace. */
export function containerExportGuard(containerPath: string): void {
  if (
    !containerPath.startsWith("/workspace/") ||
    containerPath.split("/").includes("..")
  ) {
    throw new Error(
      `sandbox export refuses paths outside /workspace: ${containerPath}`,
    );
  }
}

/** Browse guard: like the export guard but accepts /workspace itself. */
export function assertContainerBrowsePath(path: string): void {
  if (path === "/workspace") return;
  containerExportGuard(path);
}

export async function ensureHydrated(
  sandbox: SandboxFiles,
  src: HydrateSource,
): Promise<HydrateReport> {
  const marked = await sandbox.readFile(HYDRATE_MARKER).then(
    () => true,
    () => false,
  );
  if (marked) return { hydrated: false, files: 0, skippedTooLarge: 0 };

  const sources: Array<{ workspacePath: string; containerPath: string }> = [];
  if (src.projectDir) {
    for (const p of await src.listWorkspaceDir(src.projectDir)) {
      sources.push({
        workspacePath: p,
        containerPath: `/workspace/project/${p.slice(src.projectDir.length)}`,
      });
    }
  }
  for (const p of src.attachmentPaths) {
    const base = p.split("/").pop() ?? p;
    sources.push({
      workspacePath: p,
      containerPath: `/workspace/attachments/${base}`,
    });
  }

  let files = 0;
  let skippedTooLarge = 0;
  let total = 0;
  await sandbox.mkdir("/workspace/project", { recursive: true });
  for (const { workspacePath, containerPath } of sources) {
    const bytes = await src.readWorkspaceFile(workspacePath);
    if (bytes == null) continue;
    if (
      bytes.byteLength > src.maxFileBytes ||
      total + bytes.byteLength > src.maxTotalBytes
    ) {
      skippedTooLarge += 1;
      continue;
    }
    const dir = containerPath.slice(0, containerPath.lastIndexOf("/"));
    await sandbox.mkdir(dir, { recursive: true });
    await sandbox.writeFile(containerPath, bytes);
    total += bytes.byteLength;
    files += 1;
  }
  await sandbox.writeFile(HYDRATE_MARKER, new Date().toISOString());
  return { hydrated: true, files, skippedTooLarge };
}
