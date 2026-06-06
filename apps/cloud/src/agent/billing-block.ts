import {
  billingLimitErrorToHttpResponse,
  type BillingLimitError,
} from "../lib/billing/errors";
import type { UserDb } from "../lib/user-db";
import * as agentTaskService from "../services/agent-task";

export interface BillingBlockedTaskMeta {
  userId: string;
  agentId: string;
  agentTaskId: string;
  taskId: string | null;
  kind: string;
}

export type AgentFailedEvent = Record<string, unknown> & {
  type: "agent.failed";
  taskId: string | null;
  agentId: string;
  agentTaskId: string;
  error: string;
};

interface PersistBlockedAiTurnInput {
  db: UserDb;
  meta: BillingBlockedTaskMeta;
  error: BillingLimitError;
  broadcastFailure: (event: AgentFailedEvent) => Promise<void>;
  waitUntil?: (promise: Promise<void>) => void;
}

export function billingLimitUserMessage(error: BillingLimitError): string {
  return billingLimitErrorToHttpResponse(error).body.error;
}

export async function persistBlockedAiTurn(
  input: PersistBlockedAiTurnInput,
): Promise<void> {
  const message = billingLimitUserMessage(input.error);

  if (input.meta.kind === "agent-chat") {
    await agentTaskService.markAgentTaskDiscussing(
      input.db,
      input.meta.agentTaskId,
      undefined,
      { error: message },
    );
  } else {
    await agentTaskService.failAgentTask(
      input.db,
      input.meta.agentTaskId,
      message,
    );
  }

  const broadcast = input.broadcastFailure({
    type: "agent.failed",
    agentId: input.meta.agentId,
    agentTaskId: input.meta.agentTaskId,
    taskId: input.meta.taskId,
    error: message,
  });
  if (input.waitUntil) input.waitUntil(broadcast);
  else await broadcast;
}
