import type { QueryClient } from "@tanstack/react-query";
import type { CommentWithAuthor } from "./schemas/index";
import type { WsServerMessage } from "./ws-types";
import type { Collections } from "./hooks/use-collections-context";

// Inlined from apps/web/src/lib/workspace-paths.ts so the shared
// package stays self-contained. Both apps would otherwise re-export
// this one-liner; copying is cheaper than adding a new dependency
// surface for a 4-line helper.
/** Parent directory of an absolute workspace path. Root maps to root. */
function dirOf(path: string): string {
  if (path === "/") return "/";
  const idx = path.lastIndexOf("/");
  if (idx <= 0) return "/";
  return path.slice(0, idx) || "/";
}

const TASK_DATE_FIELDS = [
  "dueDate",
  "startDate",
  "reviewAt",
  "completedAt",
  "clarifyLastTouchedAt",
  "clarifyReviewedAt",
  "createdAt",
  "updatedAt",
] as const;

const TASK_JSON_ARRAY_FIELDS = [
  "contexts",
  "attachments",
  "checklist",
  "blockedBy",
  "blocks",
] as const;

function parseJsonString(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function coerceNumberRecord(value: unknown): Record<string, number> | null {
  const raw = typeof value === "string" ? parseJsonString(value) : value;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const entries = Object.entries(raw).filter(
    (entry): entry is [string, number] =>
      typeof entry[1] === "number" && Number.isFinite(entry[1]),
  );
  return entries.length > 0 ? Object.fromEntries(entries) : null;
}

function coerceTaskWireFields<T extends object>(task: T): T {
  const next = { ...task };
  const record = next as Record<string, unknown>;
  for (const field of TASK_DATE_FIELDS) {
    const value = record[field];
    if (!(value instanceof Date) && typeof value !== "string") continue;
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isNaN(date.getTime())) record[field] = date;
  }
  for (const field of TASK_JSON_ARRAY_FIELDS) {
    const value = record[field];
    if (value == null || Array.isArray(value)) continue;
    if (typeof value !== "string") continue;
    const parsed = parseJsonString(value);
    record[field] = Array.isArray(parsed) ? parsed : null;
  }
  if (typeof record.recurrence === "string") {
    const parsed = parseJsonString(record.recurrence);
    record.recurrence =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed
        : null;
  }
  if ("orderNums" in record) {
    record.orderNums = coerceNumberRecord(record.orderNums);
  }
  return next;
}

export interface RealtimeContext {
  queryClient: QueryClient;
  collections: Collections;
}

/** Apply a server event to the query cache + TanStack DB collections
 *  and return the set of root query keys that were fully written
 *  through. Those keys don't need a follow-up invalidation — the
 *  cache is already correct. Used by both the web and mobile WS
 *  clients so the write-through logic stays in one place. */
export function applyRealtimeUpdate(
  msg: WsServerMessage,
  ctx: RealtimeContext,
): Set<string> {
  const { queryClient, collections } = ctx;
  const handled = new Set<string>();

  switch (msg.type) {
    case "task.updated":
      // writeUpdate throws if the task isn't yet in the collection (e.g.,
      // collection hasn't loaded). Silently ignore — the subsequent
      // invalidateByType will trigger a refetch that picks up the change.
      try {
        collections.tasks.utils.writeUpdate(coerceTaskWireFields(msg.task));
      } catch {
        /* ignore */
      }
      handled.add("tasks");
      return handled;

    case "task.created":
      // writeUpsert: handles the race where an optimistic insert already
      // landed the row before the WS confirmation arrives.
      collections.tasks.utils.writeUpsert(coerceTaskWireFields(msg.task));
      handled.add("tasks");
      return handled;

    case "task.deleted":
      // writeDelete throws if the task isn't in the collection yet. Silently
      // ignore — the follow-up invalidation still triggers a refetch.
      try { collections.tasks.utils.writeDelete(msg.taskId); } catch { /* ignore */ }
      handled.add("tasks");
      return handled;

    case "task.moved": {
      // Payload carries the position fields directly — patch them in
      // without a full refetch. The kanban agent reorders rapidly; a
      // refetch per move would be ~200KB × N events.
      const existing = collections.tasks.get(msg.taskId);
      if (existing) {
        collections.tasks.utils.writeUpdate(coerceTaskWireFields({
          ...existing,
          projectId: msg.projectId,
          sectionId: msg.sectionId,
          ...(msg.orderNum !== undefined ? { orderNum: msg.orderNum } : {}),
          ...(msg.orderNums !== undefined
            ? { orderNums: msg.orderNums }
            : {}),
        }));
      }
      handled.add("tasks");
      return handled;
    }

    case "project.updated":
      // Event payload only carries `projectId`. Trigger a collection
      // refetch so projectsCollection picks up the new row data.
      queryClient.refetchQueries({ queryKey: ["projects-collection"] });
      handled.add("projects");
      return handled;

    case "comment.created": {
      const comment = {
        ...msg.comment,
        author: "author" in msg.comment ? msg.comment.author : null,
      } as CommentWithAuthor;
      // writeUpsert: handles the race where the optimistic insert
      // already landed the row before this confirmation arrived.
      collections.comments.utils.writeUpsert(comment);
      handled.add("comments");
      return handled;
    }

    case "comment.deleted":
      // writeDelete throws if the row isn't in the collection (never
      // hydrated, or already removed by the optimistic delete that
      // triggered this broadcast). Swallow either way.
      try {
        collections.comments.utils.writeDelete(msg.commentId);
      } catch {
        /* not in collection — fine */
      }
      handled.add("comments");
      return handled;

    case "workspace.files-changed": {
      // The only file-tree event after the shell-native paths refactor.
      //
      // Three consumers care:
      //   • Full workspace explorer (/workspace) — invalidate the
      //     directory the change lives in and the file query for the
      //     exact path. Glob results may also have shifted, so refresh
      //     those too (cheap; usually unmounted).
      //   • Project file tree (sidebar + project page) — when the path
      //     lives under /projects/<slug>/, look the slug up in the
      //     projects collection to find the projectId and invalidate
      //     ["project-files", projectId] / ["project-file", projectId].
      //     Falling back to a broad invalidate if the slug isn't
      //     known yet (e.g. brand-new project the client hasn't fetched).
      //   • Agent terminal file tree — broad invalidate since the
      //     /scratch/<agentTaskId>/ scoping convention is gone.
      queryClient.invalidateQueries({
        queryKey: ["workspace-files", dirOf(msg.path)],
      });
      queryClient.invalidateQueries({
        queryKey: ["workspace-file", msg.path],
      });
      queryClient.invalidateQueries({ queryKey: ["workspace-glob"] });

      const projectMatch = msg.path.match(/^\/projects\/([^/]+)/);
      if (projectMatch) {
        const slug = projectMatch[1];
        // Project rows from the collection cache. We avoid pulling in
        // useProjects here (no React hook in a plain fn) and read from
        // the query cache directly.
        const collectionCache =
          (queryClient.getQueryData(["projects-collection"]) as
            | Array<{ id: string; slug?: string }>
            | undefined) ?? [];
        const hit = collectionCache.find((p) => p.slug === slug);
        if (hit) {
          queryClient.invalidateQueries({
            queryKey: ["project-files", hit.id],
          });
          queryClient.invalidateQueries({
            queryKey: ["project-file", hit.id],
          });
        } else {
          // Fallback — broad invalidate; cheap since the trees only
          // mount for the currently-open project.
          queryClient.invalidateQueries({ queryKey: ["project-files"] });
          queryClient.invalidateQueries({ queryKey: ["project-file"] });
        }
        handled.add("project-files");
        handled.add("project-file");
        handled.add("projects");
      }

      queryClient.invalidateQueries({ queryKey: ["agent-task-files"] });
      queryClient.invalidateQueries({ queryKey: ["agent-task-file"] });
      handled.add("workspace-files");
      handled.add("workspace-file");
      return handled;
    }
  }

  return handled;
}
