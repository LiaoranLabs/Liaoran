import {
  type SyncProgress,
  type Workspace,
  type DurableObjectStorageLike,
} from "@cloudflare/computer";
import type { BillingPlanQuota } from "@liaoran/shared";
import { BillingLimitError } from "../../lib/billing/errors";
import {
  evaluateWorkspaceWriteQuota,
  quotaFailureMessage,
} from "../../lib/billing/workspace-quota";

export class WorkspaceStorage implements DurableObjectStorageLike {
  readonly sql: DurableObjectStorage["sql"];
  quota: BillingPlanQuota | null = null;
  private readonly storage: DurableObjectStorage;

  constructor(storage: DurableObjectStorage) {
    this.storage = storage;
    this.sql = storage.sql;
  }

  transactionSync<T>(run: () => T): T {
    return this.storage.transactionSync(() => {
      const result = run();
      if (this.quota) {
        const [usage] = this.sql
          .exec<{
            totalBytes: number;
            maxBytes: number;
          }>(
            "SELECT coalesce(sum(size),0) AS totalBytes, coalesce(max(size),0) AS maxBytes FROM vfs_nodes WHERE type='file'",
          )
          .toArray();
        const checked = evaluateWorkspaceWriteQuota({
          incomingBytes: usage.totalBytes,
          oldBytes: 0,
          totalBytes: 0,
          workspaceBytesLimit: this.quota.workspaceBytes,
          maxFileBytes: this.quota.maxFileBytes,
          maxIncomingFileBytes: usage.maxBytes,
        });
        if (!checked.ok)
          throw new BillingLimitError(
            checked.code,
            quotaFailureMessage(checked.code),
          );
      }
      return result;
    });
  }
}

export async function pullWorkspace(
  computer: Workspace,
  storage: WorkspaceStorage,
  backend: string,
  quota: BillingPlanQuota,
  onBlock?: (block: SyncProgress) => void,
) {
  let changed = 0;
  storage.quota = quota;
  try {
    for await (const block of computer.pull(backend)) {
      changed += block.entries;
      onBlock?.(block);
    }
  } finally {
    storage.quota = null;
  }
  return changed;
}
