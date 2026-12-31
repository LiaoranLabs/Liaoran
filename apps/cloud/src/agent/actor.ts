import type { PostgresBinding } from "../db/postgres";
import {
  assertAccountAvailable,
  assertTenantAvailable,
} from "../lib/account-state";
import {
  assertTenantWritable,
  getTenantContextById,
} from "../lib/tenant-context";

export type AgentActor =
  | { kind: "member"; userId: string }
  | { kind: "automation" };

interface RunIdentity {
  initiatedByUserId?: string;
  scheduledAutomation?: boolean;
  delegatedAutomation?: boolean;
  quietScheduledAutomation?: boolean;
}

export function needsDispatchMarker(meta: RunIdentity): boolean {
  return (
    meta.scheduledAutomation === true ||
    meta.delegatedAutomation === true ||
    meta.quietScheduledAutomation === true
  );
}

export function agentActorForTurn(
  meta: RunIdentity,
  metadata: unknown,
  dispatchTurn: boolean,
): AgentActor | undefined {
  const author = (metadata as { actorUserId?: unknown } | null)?.actorUserId;
  if (typeof author === "string" && author)
    return { kind: "member", userId: author };
  if (meta.initiatedByUserId)
    return { kind: "member", userId: meta.initiatedByUserId };
  if (dispatchTurn && (meta.scheduledAutomation || meta.delegatedAutomation))
    return { kind: "automation" };
}

export async function assertAppToolAccess(
  postgres: PostgresBinding,
  tenantId: string,
  actor?: AgentActor,
): Promise<void> {
  if (!actor) return assertAccountAvailable(postgres, tenantId);
  if (actor.kind === "automation")
    return assertTenantAvailable(postgres, tenantId);
  assertTenantWritable(
    await getTenantContextById(postgres, actor.userId, tenantId),
  );
}
