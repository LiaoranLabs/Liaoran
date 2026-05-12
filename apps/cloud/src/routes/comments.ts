import { zValidator } from "@hono/zod-validator";
import { CreateCommentInput, UpdateCommentInput } from "@liaoran/shared";
import { Hono } from "hono";
import { broadcastToUser } from "../lib/broadcast";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import * as agentTaskService from "../services/agent-task";
import * as commentService from "../services/comment";
import * as taskService from "../services/task";

export const commentsRouter = new Hono<{ Bindings: RouteEnv }>();

// List comments for a task. apps/web hits GET /api/comments?taskId=...
commentsRouter.get("/", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const taskId = c.req.query("taskId");
    if (!taskId) return c.json({ error: "taskId required" }, 400);

    const task = await taskService.getTask(db, taskId);
    if (!task) return c.json({ error: "Not found" }, 404);

    const rows = await commentService.listCommentsWithAuthors(
      db,
      taskId,
      user,
    );
    return c.json(rows);
  }),
);

// Create comment. apps/web hits POST /api/comments/on/:taskId
commentsRouter.post(
  "/on/:taskId",
  zValidator("json", CreateCommentInput),
  (c) =>
    withAuthedUserDb(c, async (user, db) => {
      const taskId = c.req.param("taskId");
      const input = c.req.valid("json");

      const task = await taskService.getTask(db, taskId);
      if (!task) return c.json({ error: "Not found" }, 404);

      let agentTaskId: string | null = null;
      if (input.agentTaskId) {
        const agentTask = await agentTaskService.getAgentTask(
          db,
          input.agentTaskId,
        );
        if (!agentTask || agentTask.taskId !== taskId) {
          return c.json(
            { error: "Agent activity does not belong to this task." },
            400,
          );
        }
        if (agentTask.status !== "pending" && agentTask.status !== "running") {
          return c.json({ error: "Agent activity is not active." }, 400);
        }
        agentTaskId = input.agentTaskId;
      }

      const comment = await commentService.createComment(db, {
        id: input.id,
        text: input.text,
        taskId,
        userId: user.id,
        agentTaskId,
      });

      await commentService.logCommentAction(db, taskId, user.id, comment.id);
      const [commentWithAuthor] = await commentService.addAuthorsToComments(
        db,
        [comment],
        user,
      );

      c.executionCtx.waitUntil(
        broadcastToUser(c.env.UserRoom, user.id, {
          type: "comment.created",
          comment: commentWithAuthor,
        }),
      );

      // hooks emission and the wake-up-assigned-bot path from
      // apps/server are intentionally deferred — they belong to the
      // run-trigger plumbing the cloud rebuild wires later.

      return c.json(commentWithAuthor, 201);
    }),
);

// Update / delete: per-user DB scoping is the authorization. Any
// comment in this DB belongs to this user (themselves or one of
// their agents), so an id-only lookup is sufficient — author-id
// scoping would 404 on agent-authored comments.
commentsRouter.patch(
  "/:commentId",
  zValidator("json", UpdateCommentInput),
  (c) =>
    withAuthedUserDb(c, async (_user, db) => {
      const commentId = c.req.param("commentId");
      const input = c.req.valid("json");

      const comment = await commentService.getComment(db, commentId);
      if (!comment) return c.json({ error: "Not found" }, 404);

      const updated = await commentService.updateComment(db, commentId, input);
      return c.json(updated);
    }),
);

commentsRouter.delete("/:commentId", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const commentId = c.req.param("commentId");

    const comment = await commentService.getComment(db, commentId);
    if (!comment) return c.json({ error: "Not found" }, 404);

    await commentService.deleteComment(db, commentId);

    c.executionCtx.waitUntil(
      broadcastToUser(c.env.UserRoom, user.id, {
        type: "comment.deleted",
        taskId: comment.taskId,
        commentId,
      }),
    );

    return c.json({ ok: true });
  }),
);
