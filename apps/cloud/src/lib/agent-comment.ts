/**
 * Shared "agent posts a task comment" path: create the comment,
 * broadcast `comment.created` so apps/web refreshes, and fan out the
 * `agent_comment` (+ `mention`) notifications. Used by the `task_comment`
 * tool (agent-initiated) and by the agent run's completion hook
 * (auto-post the closing summary).
 */
import * as commentService from "../services/comment";
import * as notificationService from "../services/notification";
import * as taskService from "../services/task";
import type { UserDb } from "./user-db";
import { deriveStableEntityId } from "./stable-entity-id";

// Match `@<token>` where token is the DB-owner's user id (UUID-ish).
// Per-user D1 has exactly one human (the owner), so a mention IS a
// reference to them. Cross-user mentions aren't a thing here.
function mentionsOwner(text: string, ownerUserId: string): boolean {
  if (!ownerUserId) return false;
  return new RegExp(`@${ownerUserId}\\b`).test(text);
}

export interface PostAgentCommentParams {
  taskId: string;
  commentId?: string;
  /** Author — the agent's (bot) user id. */
  agentId: string;
  agentTaskId?: string;
  /**
   * When false, the comment ROW is not linked to the run
   * (comments.agent_task_id stays null) while `agentTaskId` still
   * drives the review stamp + task.updated broadcast. Sub-agents use
   * this: their comments must flag the task for review, but a
   * run-linked row would trip the parent's summary-comment dedup.
   */
  linkCommentToRun?: boolean;
  /** Owner user id, for `@mention` detection. */
  ownerUserId: string;
  text: string;
}

export type PostAgentCommentResult =
  | {
      ok: true;
      id: string;
      taskTitle: string;
      authorName: string;
      createdAt: string | Date;
    }
  | { ok: false; reason: "empty" | "task-not-found" };

export async function postAgentComment(
  db: UserDb,
  params: PostAgentCommentParams,
  broadcast: (event: Record<string, unknown>) => Promise<void>,
): Promise<PostAgentCommentResult> {
  const text = params.text.trim();
  if (!text) return { ok: false, reason: "empty" };

  const task = await taskService.getTask(db, params.taskId);
  if (!task) return { ok: false, reason: "task-not-found" };

  const comment = (await commentService.createComment(db, {
    id: params.commentId,
    taskId: params.taskId,
    userId: params.agentId,
    text,
    agentTaskId:
      params.linkCommentToRun === false ? undefined : params.agentTaskId,
  })) as
    | { id: string; createdAt: string | Date; updatedAt?: string | Date }
    | undefined;
  if (!comment?.id) return { ok: false, reason: "task-not-found" };

  // Any agent write to a task flags it for review; comments were the
  // one write path that didn't route through updateTask's stamp. The
  // broadcast patches the row fetched above with the returned stamp —
  // no re-read.
  if (params.agentTaskId) {
    const stamp = await taskService.stampTaskForAgentReview(
      db,
      params.taskId,
      params.agentTaskId,
    );
    await broadcast({ type: "task.updated", task: { ...task, ...stamp } });
  }

  const author = await commentService
    .getUserNameAndBotStatus(db, params.agentId)
    .catch(() => null);

  await broadcast({
    type: "comment.created",
    comment: {
      id: comment.id,
      taskId: params.taskId,
      userId: params.agentId,
      text,
      createdAt: comment.createdAt,
      updatedAt: comment.updatedAt ?? comment.createdAt,
      author: author
        ? {
            id: params.agentId,
            name: author.name,
            avatarUrl: null,
            isBot: Boolean(author.isBot),
          }
        : null,
    },
  });

  const preview = text.slice(0, 200);
  const agentName = author?.name ?? "Agent";
  await notificationService.coalesceAgentCommentNotification(db, {
    taskId: params.taskId,
    commentId: comment.id,
    actorId: params.agentId,
    agentName,
    taskTitle: task.title,
    preview,
  });
  if (mentionsOwner(text, params.ownerUserId)) {
    await notificationService.createNotification(db, {
      id: await deriveStableEntityId("mention-notification", comment.id),
      kind: "mention",
      taskId: params.taskId,
      entityId: comment.id,
      actorId: params.agentId,
      payload: {
        agentName,
        taskTitle: task.title,
        preview,
        commentId: comment.id,
      },
    });
  }
  // Notifications are HTTP-served (not entity-synced) — one nudge
  // AFTER every notification write of this comment, so a refetch it
  // triggers can never miss the mention row.
  await broadcast({ type: "notification.changed" });

  return {
    ok: true,
    id: comment.id,
    taskTitle: task.title,
    authorName: author?.name ?? params.agentId,
    createdAt: comment.createdAt,
  };
}
