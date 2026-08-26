
import * as commentService from "../services/comment";
import * as notificationService from "../services/notification";
import * as taskService from "../services/task";
import type { UserDb } from "./user-db";
import { deriveStableEntityId } from "./stable-entity-id";




function mentionsOwner(text: string, ownerUserId: string): boolean {
  if (!ownerUserId) return false;
  return new RegExp(`@${ownerUserId}\\b`).test(text);
}

export interface PostAgentCommentParams {
  taskId: string;
  commentId?: string;

  agentId: string;
  agentTaskId?: string;

  linkCommentToRun?: boolean;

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



  await broadcast({ type: "notification.changed" });

  return {
    ok: true,
    id: comment.id,
    taskTitle: task.title,
    authorName: author?.name ?? params.agentId,
    createdAt: comment.createdAt,
  };
}
