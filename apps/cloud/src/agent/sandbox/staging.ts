/**
 * Container-disk provisioning + path guards. The container filesystem is
 * its own domain: users put files in through the workbench (upload,
 * terminal) and export copies ONE file back out. There is deliberately
 * no workspace→container hydrate, no sync, no mirroring, no bulk
 * export — that machinery was the old branch's data-loss failure mode.
 */

/** Warm/cold stamp. The VALUE must never change: restore-on-touch and
 *  the clobber-protection warm check key off this exact path, and every
 *  existing container/snapshot already carries it. */
export const PROVISION_MARKER = "/workspace/.liaoran-hydrated";

/** Structural subset of the SDK sandbox we provision against — mockable. */
export interface SandboxFiles {
  readFile(path: string): Promise<{ content: string }>;
  writeFile(path: string, content: string): Promise<void>;
  mkdir(path: string, opts?: { recursive?: boolean }): Promise<void>;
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

/**
 * First touch of a fresh container disk: create the default working dir
 * (exec/start_server default cwd) and mint the marker. Re-checks the
 * marker itself so a snapshot restore — which brings the marker back —
 * makes this a no-op; without that re-check a restored disk would be
 * treated as fresh. No workspace files are copied in: the container FS
 * is populated by the user (workbench upload / terminal) and the agent.
 */
export async function ensureProvisioned(
  sandbox: SandboxFiles,
): Promise<{ provisioned: boolean }> {
  const marked = await sandbox.readFile(PROVISION_MARKER).then(
    () => true,
    () => false,
  );
  if (marked) return { provisioned: false };
  await sandbox.mkdir("/workspace/project", { recursive: true });
  await sandbox.writeFile(PROVISION_MARKER, new Date().toISOString());
  return { provisioned: true };
}
