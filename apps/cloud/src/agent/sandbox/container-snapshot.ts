import {
  type ContainerLaunchSpec,
  WorkspaceContainerAPI,
} from "@cloudflare/computer/backends/container";
import type { SandboxInstanceType } from "@liaoran/shared/agent/sandbox-instances";
import { errorMessage, log } from "../../lib/log";

export const CONTAINER_SNAPSHOT_KEY = "liaoran:sandbox-container-snapshot";

export class SnapshotContainerAPI extends WorkspaceContainerAPI {
  private readonly state: DurableObjectState;
  private readonly signals?: { workspace: AbortSignal; sandbox: AbortSignal };

  constructor(
    ctx: DurableObjectState,
    private readonly instance: SandboxInstanceType,
    signals?: { workspace: AbortSignal; sandbox: AbortSignal },
    private readonly restoreSnapshots = true,
  ) {
    super(ctx);
    this.state = ctx;
    this.signals = signals;
  }

  private assertWorkspaceAccess() {
    this.signals?.workspace.throwIfAborted();
    if (!this.state.container?.running) this.signals?.sandbox.throwIfAborted();
  }

  override async start(request: ContainerLaunchSpec) {
    this.assertWorkspaceAccess();
    const spec = { ...request, instance: this.instance };
    if (!this.restoreSnapshots) return super.start(spec);
    const snapshot =
      await this.state.storage.get<ContainerSnapshot>(CONTAINER_SNAPSHOT_KEY);
    this.assertWorkspaceAccess();
    if (!snapshot) return super.start(spec);
    await this.state.storage.delete(CONTAINER_SNAPSHOT_KEY);
    this.assertWorkspaceAccess();
    if (this.state.container?.running) return super.start(spec);
    try {
      const started = await super.start({
        ...spec,
        containerSnapshot: { id: snapshot.id },
      });
      log.info("sandbox", "container started from snapshot", {
        bytes: snapshot.size,
      });
      return started;
    } catch (error) {
      this.assertWorkspaceAccess();
      log.warn("sandbox", "container snapshot could not be restored", {
        error: errorMessage(error),
      });
      return super.start(spec);
    }
  }

  override restart(spec: ContainerLaunchSpec) {
    this.signals?.workspace.throwIfAborted();
    this.signals?.sandbox.throwIfAborted();
    return super.restart({ ...spec, instance: this.instance });
  }

  override fetchPort(...args: Parameters<WorkspaceContainerAPI["fetchPort"]>) {
    this.assertWorkspaceAccess();
    return super.fetchPort(...args);
  }

  override interceptOutboundHttp(...args: Parameters<WorkspaceContainerAPI["interceptOutboundHttp"]>) {
    this.assertWorkspaceAccess();
    return super.interceptOutboundHttp(...args);
  }

  override interceptAllOutboundHttp(...args: Parameters<WorkspaceContainerAPI["interceptAllOutboundHttp"]>) {
    this.assertWorkspaceAccess();
    return super.interceptAllOutboundHttp(...args);
  }
}
