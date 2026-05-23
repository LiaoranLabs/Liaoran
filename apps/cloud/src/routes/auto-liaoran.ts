import { isTerminalStatus, type TaskStatus } from "@liaoran/shared";
import { z } from "zod";

export const AskAiInput = z.object({
  source: z.enum(["auto-create", "task-detail"]).optional(),
  triggerCommentId: z.string().uuid().optional(),
});

export type AskAiInput = z.infer<typeof AskAiInput>;
export type AskAiSource = AskAiInput["source"];

export type TaskLiaoranStatusGate =
  | { ok: true }
  | { ok: false; code: "not_inbox" | "closed_task"; message: string };

export function taskLiaoranStatusGate(
  status: TaskStatus,
  source: AskAiSource,
): TaskLiaoranStatusGate {
  if (source === "task-detail") {
    return { ok: true };
  }

  if (source === "auto-create") {
    if (isTerminalStatus(status)) {
      return {
        ok: false,
        code: "closed_task",
        message: "Liaoran can only start on open tasks.",
      };
    }
    return { ok: true };
  }

  if (status !== "inbox") {
    return {
      ok: false,
      code: "not_inbox",
      message:
        "Liaoran can only help from task detail while the task is still in Inbox.",
    };
  }
  return { ok: true };
}
