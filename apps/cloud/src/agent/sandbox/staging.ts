


export const PROVISION_MARKER = "/workspace/.liaoran-hydrated";


export interface SandboxFiles {
  readFile(path: string): Promise<{ content: string }>;
  writeFile(path: string, content: string): Promise<void>;
  mkdir(path: string, opts?: { recursive?: boolean }): Promise<void>;
}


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


export function assertContainerBrowsePath(path: string): void {
  if (path === "/workspace") return;
  containerExportGuard(path);
}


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
