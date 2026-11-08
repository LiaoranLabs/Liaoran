import { ContainerBackend } from "@cloudflare/computer/backends/container";
import type { BackendHandle } from "@cloudflare/computer";

export class ProjectContainerBackend extends ContainerBackend {
  private connection: BackendHandle | undefined;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;

  hold() {
    clearTimeout(this.idleTimer);
  }

  release() {
    this.hold();
    this.idleTimer = setTimeout(() => {
      void this.close().catch((error) =>
        console.error("Workspace connection cleanup failed", error),
      );
    }, 30_000);
  }

  override async connect() {
    this.connection = await super.connect();
    return this.connection;
  }

  async close() {
    this.hold();
    await this.connection?.close();
    this.connection = undefined;
  }
}
