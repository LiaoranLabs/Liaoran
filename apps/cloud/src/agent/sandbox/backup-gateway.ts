import { DirectoryBackupGateway } from "@cloudflare/sandbox";

const RANGE_END = /^bytes=\d+-(\d+)$/;

export class SandboxBackupGateway extends DirectoryBackupGateway {
  override fetch(request: Request) {
    const { mode, sandbox } = this.ctx.props as { mode: string; sandbox?: string };
    const end = mode === "read" && RANGE_END.exec(request.headers.get("range") ?? "")?.[1];
    if (end && sandbox) {
      const { Sandbox } = this.env as Env;
      this.ctx.waitUntil(
        Sandbox.get(Sandbox.idFromString(sandbox))
          .reportRestoreProgress(Number(end) + 1)
          .catch(() => {}),
      );
    }
    return super.fetch(request);
  }
}
