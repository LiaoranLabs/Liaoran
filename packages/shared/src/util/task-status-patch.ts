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
        archivedAt: null,
      };
    case "next":
      return {
        status: "next",
        blockerReason: null,
        reviewAt: null,
        completedAt: null,
        archivedAt: null,
      };
    case "in_progress":
      return {
        status: "in_progress",
        completedAt: null,
        archivedAt: null,
      };
    case "waiting":
      return {
        status: "waiting",
        reviewAt: null,
        completedAt: null,
        archivedAt: null,
      };
    case "blocked":
      return {
        status: "blocked",
        reviewAt: null,
        completedAt: null,
        archivedAt: null,
      };
    case "someday":
      return {
        status: "someday",
        recurrence: null,
        reviewAt: null,
        blockerReason: null,
        completedAt: null,
        archivedAt: null,
      };
    case "reference":
      return {
        status: "reference",
        blockerReason: null,
        reviewAt: null,
        completedAt: null,
        archivedAt: null,
      };
    case "archived":
      // Stamp the archival time; completedAt is left intact (a done task can
      // be archived). Non-archived transitions above clear archivedAt.
      return { status: "archived", archivedAt: new Date() };
  }
}
