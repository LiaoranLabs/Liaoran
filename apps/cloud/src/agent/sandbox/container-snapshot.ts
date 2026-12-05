import {
  type ContainerLaunchSpec,
  WorkspaceContainerAPI,
} from "@cloudflare/computer/backends/container";
import { errorMessage, log } from "../../lib/log";

export const CONTAINER_SNAPSHOT_KEY = "liaoran:sandbox-container-snapshot";

export class SnapshotContainerAPI extends WorkspaceContainerAPI {
  private readonly state: DurableObjectState;

  constructor(ctx: DurableObjectState) {
    super(ctx);
    this.state = ctx;
  }

  override async start(spec: ContainerLaunchSpec) {
    const snapshot =
      await this.state.storage.get<ContainerSnapshot>(CONTAINER_SNAPSHOT_KEY);
    if (!snapshot) return super.start(spec);
    await this.state.storage.delete(CONTAINER_SNAPSHOT_KEY);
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
      log.warn("sandbox", "container snapshot could not be restored", {
        error: errorMessage(error),
      });
      return super.start(spec);
    }
  }
}
