import * as agentsSdk from "agents";
import { env, runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as agentDispatch from "../src/services/agent-dispatch";
import { tenantStore } from "./postgres-helpers";

type CommentDispatcher = {
  dispatchMentionedAgents(userId: string, commentIds: string[]): Promise<void>;
};

async function fixture() {
  const userId = crypto.randomUUID();
  const commentId = crypto.randomUUID();
  const taskId = crypto.randomUUID();
  const agentId = crypto.randomUUID();
  const storage = tenantStore(userId);
  await storage.sql.exec(
    "INSERT INTO comments (id, task_id, user_id, text) VALUES ($1, $2, $3, $4)",
    commentId,
    taskId,
    userId,
    "Please check the logs",
  );
  await storage.sql.exec(
    "INSERT INTO agents (id, name, bot_config) VALUES ($1, $2, '{}')",
    agentId,
    "Helper",
  );
  const stub = env.UserData.get(env.UserData.idFromName(userId));
  await stub.afterEntityWrite(userId, { head: 0, published: 0, changed: [] });
  const steer = vi.fn(async () => ({ accepted: true }));
  const targets: string[] = [];
  vi.spyOn(agentsSdk, "getAgentByName").mockImplementation(
    async (_namespace, name) => {
      targets.push(name);
      return { steerUserComment: steer } as never;
    },
  );
  const dispatch = vi
    .spyOn(agentDispatch, "startAgentExecutionRun")
    .mockResolvedValue({ ok: true, agentTaskId: "mentioned-run" });
  return {
    stub,
    userId,
    commentId,
    markerKey: `mentionDispatched:${commentId}`,
    storage,
    steer,
    targets,
    dispatch,
    async addRun(id: string, triggerCommentId: string | null = null) {
      await storage.sql.exec(
        "INSERT INTO agent_tasks (id, agent_id, task_id, kind, status, trigger_comment_id) VALUES ($1, $2, $3, 'task', 'running', $4)",
        id,
        agentId,
        taskId,
        triggerCommentId,
      );
    },
    async completeRun(id: string) {
      await storage.sql.exec(
        "UPDATE agent_tasks SET status = 'completed' WHERE id = $1",
        id,
      );
    },
  };
}

afterEach(() => vi.restoreAllMocks());

describe("UserData comment effect replay", () => {
  it.each(["marker", "trigger"] as const)(
    "does not steer an already dispatched mention into a later run (%s)",
    async (consumedBy) => {
      const f = await fixture();
      if (consumedBy === "trigger") {
        await f.addRun("old-run", f.commentId);
        await f.completeRun("old-run");
      }
      await f.addRun("new-run");
      await runInDurableObject(f.stub, async (instance, state) => {
        if (consumedBy === "marker") await state.storage.put(f.markerKey, true);
        const dispatcher = instance as unknown as CommentDispatcher;
        await dispatcher.dispatchMentionedAgents(f.userId, [f.commentId]);
        expect(await state.storage.get(f.markerKey)).toBe(true);
      });
      expect(f.steer).not.toHaveBeenCalled();
      expect(f.dispatch).not.toHaveBeenCalled();
    },
  );

  it("consumes a successful steer before the comment is replayed against a later run", async () => {
    const f = await fixture();
    await f.addRun("old-run");
    await runInDurableObject(f.stub, async (instance, state) => {
      const dispatcher = instance as unknown as CommentDispatcher;
      await dispatcher.dispatchMentionedAgents(f.userId, [f.commentId]);
      expect(await state.storage.get(f.markerKey)).toEqual({
        handledTextHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      });
      await f.completeRun("old-run");
      await f.addRun("new-run");
      await dispatcher.dispatchMentionedAgents(f.userId, [f.commentId]);
    });
    expect(f.targets).toEqual(["old-run"]);
    expect(f.steer).toHaveBeenCalledOnce();
  });

  it("allows an edited mention after the original text was steered into a completed run", async () => {
    const f = await fixture();
    await f.addRun("old-run");
    await runInDurableObject(f.stub, async (instance, state) => {
      const dispatcher = instance as unknown as CommentDispatcher;
      await dispatcher.dispatchMentionedAgents(f.userId, [f.commentId]);
      expect(await state.storage.get(f.markerKey)).toEqual({
        handledTextHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      });
      await f.completeRun("old-run");
      await f.storage.sql.exec(
        "UPDATE comments SET text = $1 WHERE id = $2",
        "@Helper please check the logs",
        f.commentId,
      );
      await dispatcher.dispatchMentionedAgents(f.userId, [f.commentId]);
      expect(await state.storage.get(f.markerKey)).toBe(true);
    });
    expect(f.steer).toHaveBeenCalledOnce();
    expect(f.dispatch).toHaveBeenCalledOnce();
  });

  it.each(["lost-response", "not-ready"] as const)(
    "keeps the original steer target when delivery is unconfirmed (%s)",
    async (failure) => {
      const f = await fixture();
      await f.addRun("old-run");
      await runInDurableObject(f.stub, async (instance, state) => {
        const dispatcher = instance as unknown as CommentDispatcher;
        f.steer.mockImplementationOnce(async () => {
          // The destination is durable before the remote run receives the RPC.
          expect(await state.storage.get(f.markerKey)).toEqual({
            agentTaskId: "old-run",
          });
          if (failure === "lost-response")
            throw new Error("Accepted remotely, response lost");
          return { accepted: false };
        });
        const first = dispatcher.dispatchMentionedAgents(f.userId, [
          f.commentId,
        ]);
        if (failure === "lost-response")
          await expect(first).rejects.toThrow("response lost");
        else await first;
        expect(await state.storage.get(f.markerKey)).toEqual({
          agentTaskId: "old-run",
        });
        await f.completeRun("old-run");
        await f.addRun("new-run");
        await dispatcher.dispatchMentionedAgents(f.userId, [f.commentId]);
        expect(await state.storage.get(f.markerKey)).toEqual({
          handledTextHash: expect.stringMatching(/^[a-f0-9]{64}$/),
        });
      });
      expect(f.targets).toEqual(["old-run", "old-run"]);
      expect(f.dispatch).not.toHaveBeenCalled();
    },
  );

  it("does not deliver an unchanged ignored comment to a later run but permits an edited mention", async () => {
    const f = await fixture();
    await runInDurableObject(f.stub, async (instance, state) => {
      const dispatcher = instance as unknown as CommentDispatcher;
      await dispatcher.dispatchMentionedAgents(f.userId, [f.commentId]);
      expect(await state.storage.get(f.markerKey)).toEqual({
        handledTextHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      });
      await f.addRun("new-run");
      await dispatcher.dispatchMentionedAgents(f.userId, [f.commentId]);
      expect(f.steer).not.toHaveBeenCalled();
      await f.completeRun("new-run");
      await f.storage.sql.exec(
        "UPDATE comments SET text = $1 WHERE id = $2",
        "@Helper please check the logs",
        f.commentId,
      );
      await dispatcher.dispatchMentionedAgents(f.userId, [f.commentId]);
      expect(await state.storage.get(f.markerKey)).toBe(true);
    });
    expect(f.dispatch).toHaveBeenCalledOnce();
    expect(f.steer).not.toHaveBeenCalled();
  });
});
