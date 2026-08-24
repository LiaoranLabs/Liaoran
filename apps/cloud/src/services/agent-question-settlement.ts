import type { NormalizedAiUsage } from "../lib/billing/ai-usage";
import { postAgentComment } from "../lib/agent-comment";
import { deriveStableEntityId } from "../lib/stable-entity-id";
import type { UserDb } from "../lib/user-db";
import * as agentTaskService from "./agent-task";
import * as commentService from "./comment";

export interface PostedTaskComment {
  commentId: string;
  taskId: string;
  text: string;
}

interface TaskRunQuestion {
  text: string;
  alreadyOnSourceTask: boolean;
}

interface EnsureTaskQuestionCommentInput {
  agentTaskId: string;
  agentId: string;
  ownerUserId: string;
  taskId: string;
  text: string;
  commentId: string;
  broadcast: (event: Record<string, unknown>) => Promise<void>;
}

interface SettleTaskRunQuestionInput {
  agentTaskId: string;
  agentId: string;
  ownerUserId: string;
  sourceTaskId: string;
  summary: string;
  postedComments: readonly PostedTaskComment[];
  /** The run's persisted turnCount, from the row the caller already
   * fetched to verify the run is still running. */
  turnCount: number;
  usage?: NormalizedAiUsage;
  broadcast: (event: Record<string, unknown>) => Promise<void>;
}

export type TaskRunQuestionSettlement =
  | "none"
  | "parked"
  | "no-longer-running";

/** The durability contract: a persisted row proves a recorded intent
 * only when author, run, task, and text all match. Shared by intent
 * resolution and the question-comment recovery path. */
function matchesPostedComment(
  row: {
    taskId: string;
    userId: string;
    agentTaskId: string | null;
    text: string;
  } | null,
  intent: { taskId: string; text: string },
  run: { agentTaskId: string; agentId: string },
): boolean {
  return (
    row != null &&
    row.taskId === intent.taskId &&
    row.userId === run.agentId &&
    row.agentTaskId === run.agentTaskId &&
    row.text.trim() === intent.text.trim()
  );
}

export async function resolvePersistedTaskComments(
  db: UserDb,
  input: {
    agentTaskId: string;
    agentId: string;
    comments: readonly PostedTaskComment[];
  },
): Promise<PostedTaskComment[]> {
  const uniqueComments = [
    ...new Map(
      input.comments.map((comment) => [comment.commentId, comment]),
    ).values(),
  ];
  const rows = await commentService.getCommentsByIds(
    db,
    uniqueComments.map((comment) => comment.commentId),
  );
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  return uniqueComments.filter((comment) =>
    matchesPostedComment(rowsById.get(comment.commentId) ?? null, comment, input),
  );
}

function normalizedQuestion(text: string): string | null {
  const trimmed = text.trim();
  return trimmed.endsWith("?") || trimmed.endsWith("？") ? trimmed : null;
}

/**
 * Resolve the question that may park a task-bound run.
 *
 * A question already posted on the run's source task is canonical because it
 * is already visible where the user must reply. Otherwise a closing question
 * is copied there before the run parks. A question posted to another task must
 * not park this run: replying on that other thread cannot resume a run attached
 * to the source task.
 */
function resolveTaskRunQuestion(input: {
  sourceTaskId: string;
  summary: string;
  postedComments: readonly PostedTaskComment[];
}): TaskRunQuestion | null {
  for (let index = input.postedComments.length - 1; index >= 0; index -= 1) {
    const comment = input.postedComments[index];
    if (!comment || comment.taskId !== input.sourceTaskId) continue;
    const question = normalizedQuestion(comment.text);
    if (question) return { text: question, alreadyOnSourceTask: true };
  }

  const summaryQuestion = normalizedQuestion(input.summary);
  if (summaryQuestion) {
    return { text: summaryQuestion, alreadyOnSourceTask: false };
  }

  return null;
}

/**
 * Persist a question on the task thread. The comment row is the durable
 * prerequisite for a task run entering `discussion`; broadcasts and
 * notifications may fail after the insert, so verify the row before treating
 * a thrown side effect as a persistence failure.
 */
export async function ensureTaskQuestionComment(
  db: UserDb,
  input: EnsureTaskQuestionCommentInput,
): Promise<void> {
  try {
    const result = await postAgentComment(
      db,
      {
        taskId: input.taskId,
        commentId: input.commentId,
        agentId: input.agentId,
        agentTaskId: input.agentTaskId,
        ownerUserId: input.ownerUserId,
        text: input.text,
      },
      input.broadcast,
    );
    if (!result.ok) {
      throw new Error(`Unable to post question comment: ${result.reason}`);
    }
    return;
  } catch (error) {
    const existing = await commentService
      .getComment(db, input.commentId)
      .catch(() => null);
    if (matchesPostedComment(existing, input, input)) return;
    throw error;
  }
}

/**
 * Park a task run only after its question is visible in the source task's
 * comments. Returns `none` when this turn did not ask the source task a
 * question, and `no-longer-running` when a concurrent transition won the
 * status CAS; callers must not complete over that newer state.
 */
export async function settleTaskRunQuestion(
  db: UserDb,
  input: SettleTaskRunQuestionInput,
): Promise<TaskRunQuestionSettlement> {
  const question = resolveTaskRunQuestion({
    sourceTaskId: input.sourceTaskId,
    summary: input.summary,
    postedComments: input.postedComments,
  });
  if (!question) return "none";

  if (!question.alreadyOnSourceTask) {
    await ensureTaskQuestionComment(db, {
      agentTaskId: input.agentTaskId,
      agentId: input.agentId,
      ownerUserId: input.ownerUserId,
      taskId: input.sourceTaskId,
      text: question.text,
      commentId: await deriveStableEntityId(
        "agent-discussion-question",
        input.agentTaskId,
        String(input.turnCount + 1),
        input.sourceTaskId,
        question.text,
      ),
      broadcast: input.broadcast,
    });
  }

  const settled = await agentTaskService.settleAgentTaskTurn(
    db,
    input.agentTaskId,
    input.usage,
    input.summary.trim() ? { summary: input.summary } : {},
  );
  return settled ? "parked" : "no-longer-running";
}
