/**
 * Lifecycle hook system — Hermes-compatible event names.
 *
 * 7 events:
 *   server.startup     — Server initialization complete
 *   on_session_start   — Agent task execution begins
 *   on_session_end     — Agent task execution finished (success or failure)
 *   pre_tool_call      — Before a tool is executed
 *   post_tool_call     — After a tool is executed
 *   card.changed       — Card created, updated, deleted, or unblocked
 *   comment.created    — New comment posted on a card
 *
 * Handlers run concurrently and never block the main flow.
 * Failed handlers log warnings but don't throw.
 *
 * Usage:
 *   hooks.on("card.changed", async ({ changes }) => {
 *     if (changes.unblockedBy) console.log("Card unblocked!");
 *     if (changes.status === "done") sendNotification();
 *   });
 */

type HookPayload = Record<string, unknown>;
type HookHandler = (payload: HookPayload) => Promise<void> | void;

const handlers = new Map<string, HookHandler[]>();

function on(event: string, handler: HookHandler): void {
  if (!handlers.has(event)) handlers.set(event, []);
  handlers.get(event)!.push(handler);
}

function off(event: string, handler: HookHandler): void {
  const list = handlers.get(event);
  if (!list) return;
  const idx = list.indexOf(handler);
  if (idx >= 0) list.splice(idx, 1);
}

async function emit(event: string, payload: HookPayload): Promise<void> {
  const list = handlers.get(event);
  if (!list || list.length === 0) return;

  const results = await Promise.allSettled(
    list.map((handler) => {
      try {
        return Promise.resolve(handler(payload));
      } catch (err) {
        return Promise.reject(err);
      }
    })
  );

  for (const result of results) {
    if (result.status === "rejected") {
      console.warn(`[hooks] ${event} handler failed:`, result.reason);
    }
  }
}

/**
 * Event payloads:
 *
 * server.startup
 *   { port, platform }
 *
 * on_session_start
 *   { taskId, agentId, cardId, cardName, projectId, boardId, workDir }
 *
 * on_session_end
 *   { taskId, agentId, cardId, projectId, boardId, success, error? }
 *
 * pre_tool_call
 *   { taskId, agentId, toolName, args, step }
 *
 * post_tool_call
 *   { taskId, agentId, toolName, result, step }
 *
 * card.changed
 *   { cardId, boardId, action, changes, previous? }
 *   action: "created" | "updated" | "deleted"
 *   changes: { status?, assigneeId?, name?, blockedBy?, unblockedBy?, ... }
 *   previous: { status?, assigneeId?, ... }
 *   unblockedBy in changes = dependency resolved
 *
 * comment.created
 *   { commentId, cardId, userId, isBot, text }
 */
export const hooks = { on, off, emit };
