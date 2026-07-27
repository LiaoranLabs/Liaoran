/**
 * Formatting helpers for surfacing `task.attachments` rows to agents
 * through tools like `task_view` and `project_view`.
 *
 * The DB stores attachments as JSON-stringified text; reads through
 * `taskService.getTask` / `listTasks` parse it to an array via the
 * service's `toWireTask`. Tools that touch attachments still go
 * through `readAttachments` so legacy / partially-typed rows
 * round-trip safely.
 */

import { type AttachmentLite } from "@liaoran/shared/agent/tool-results";

// Single source: the shared module owns the type and the line format
// (the task_view payload and project_view output must match).
export { type AttachmentLite };

export function readAttachments(raw: unknown): AttachmentLite[] {
  if (Array.isArray(raw)) return raw as AttachmentLite[];
  if (typeof raw === "string" && raw.length > 0) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as AttachmentLite[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}
