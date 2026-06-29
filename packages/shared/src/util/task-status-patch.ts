import type { Task, TaskStatus } from "../schemas/index.ts";
import { buildMarkDonePatch } from "./task-pill-variant.ts";

export function buildTaskStatusPatch(
  task: Task,
  next: TaskStatus,
): Partial<Task> {
  switch (next) {
    case "done": {
      const donePatch = buildMarkDonePatch(task);
      if (donePatch.status === "next") {
        return {
          ...buildTaskStatusPatch(task, "next"),
          ...donePatch,
        };
      }
      return donePatch;
    }
    case "inbox":
      return {
        status: "inbox",
        blockerReason: null,
        reviewAt: null,
        completedAt: null,
      };
    case "next":
      return {
        status: "next",
        blockerReason: null,
        reviewAt: null,
        completedAt: null,
      };
    case "in_progress":
      return {
        status: "in_progress",
        completedAt: null,
      };
    case "waiting":
      return {
        status: "waiting",
        reviewAt: null,
        completedAt: null,
      };
    case "blocked":
      return {
        status: "blocked",
        reviewAt: null,
        completedAt: null,
      };
    case "someday":
      return {
        status: "someday",
        dueDate: null,
        recurrence: null,
        reviewAt: null,
        blockerReason: null,
        completedAt: null,
      };
    case "reference":
      return {
        status: "reference",
        blockerReason: null,
        reviewAt: null,
        completedAt: null,
      };
    case "archived":
      return { status: "archived" };
  }
}
