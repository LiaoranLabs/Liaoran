import { taskEventTriggerMatches } from "@liaoran/shared/task-events";
import type { TaskEvent } from "@liaoran/shared";
import type { PostgresSql } from "../db/postgres";

const PREFIX = "taskEvent:";
const CURSOR_KEY = "taskEvents:cursor";
const CLAIM_LEASE_MS = 60_000;
export const TASK_EVENT_PAGE_SIZE = 500;

interface TaskEventCursor {
  generation: string;
  position: number;
}

const taskEventKey = (taskId: string) => `${PREFIX}${taskId}`;

async function readCursor(
  storage: Pick<DurableObjectStorage, "get">,
  generation: string,
): Promise<{ stored: TaskEventCursor | undefined; position: number | null }> {
  const stored = await storage.get<TaskEventCursor>(CURSOR_KEY);
  if (stored?.generation !== generation) return { stored, position: null };
  return { stored, position: stored.position };
}

export interface TaskEventChange {
  position: number;
  taskId: string;
  event: TaskEvent;
}

export async function readTaskEventChanges(
  sql: PostgresSql,
  since: number,
  head: number,
): Promise<TaskEventChange[]> {
  return sql.exec<TaskEventChange & Record<string, unknown>>(
    `SELECT c.position, c.record_id AS "taskId",
            'task.' || CASE c.change_kind WHEN 'insert' THEN 'created' ELSE 'updated' END AS event
     FROM sync_entity_changes c
     WHERE c.entity = 'tasks' AND c.position > $1 AND c.position <= $2
       AND c.source_client_id IS NOT NULL AND c.change_kind IN ('insert', 'update')
       AND c.document->>'deletedAt' IS NULL AND c.document->>'purgedAt' IS NULL
       AND (c.change_kind = 'update' OR NOT EXISTS (
         SELECT 1 FROM agents a
         WHERE a.tenant_key = c.tenant_key AND a.id = c.document->>'assigneeId'
           AND a.bot_config IS NOT NULL
       ))
     ORDER BY c.position ASC LIMIT ${TASK_EVENT_PAGE_SIZE}`,
    since,
    head,
  );
}

export interface TaskEventTarget {
  id: string;
  title: string;
  assigneeId: string | null;
  status: string;
  trigger: unknown;
}

export interface QueuedTaskEvent {
  taskId: string;
  agentId: string;
  title: string;
  event: TaskEvent;
  generation: string;
  position: number;
  sourcePositions: Record<string, number>;
  count: number;
  readyAt: string;
}

export class TaskEventQueue {
  private readonly storage: DurableObjectStorage;

  constructor(storage: DurableObjectStorage) {
    this.storage = storage;
  }

  async cursor(generation: string): Promise<number | null> {
    return (await readCursor(this.storage, generation)).position;
  }

  async enqueue(
    generation: string,
    head: number,
    changes: readonly TaskEventChange[],
    targets: readonly TaskEventTarget[],
    now: Date,
  ): Promise<boolean> {
    return this.storage.transaction(async (storage) => {
      const cursor = await readCursor(storage, generation);
      const since = cursor.position ?? -1;
      if (head <= since) return false;
      if (cursor.stored && cursor.position === null) {
        const previous = await storage.list({ prefix: PREFIX });
        if (previous.size) await storage.delete([...previous.keys()]);
      }
      const queued = await Promise.all(targets.map(async (target) => {
        const matched = changes.filter(
          (change) =>
            change.position > since && taskEventTriggerMatches(target, change),
        );
        const last = matched.at(-1);
        if (!last || !target.assigneeId) return false;
        const key = taskEventKey(target.id);
        const stored = await storage.get<QueuedTaskEvent>(key);
        const previous =
          stored?.generation === generation &&
          stored.agentId === target.assigneeId &&
          stored.event === last.event
            ? stored
            : undefined;
        const sourcePositions = Object.fromEntries(
          Object.entries({
            ...previous?.sourcePositions,
            ...Object.fromEntries(
              matched.map((change) => [change.taskId, change.position]),
            ),
          }).slice(-200),
        );
        await storage.put(key, {
          taskId: target.id,
          agentId: target.assigneeId,
          title: target.title,
          event: last.event,
          generation,
          position: last.position,
          sourcePositions,
          count: (previous?.count ?? 0) + matched.length,
          readyAt: previous?.readyAt ?? now.toISOString(),
        } satisfies QueuedTaskEvent);
        return true;
      }));
      await storage.put(CURSOR_KEY, {
        generation,
        position: head,
      } satisfies TaskEventCursor);
      return queued.includes(true);
    });
  }

  async list(): Promise<QueuedTaskEvent[]> {
    const entries = await this.storage.list<QueuedTaskEvent>({
      prefix: PREFIX,
    });
    return [...entries.values()].sort((a, b) =>
      a.readyAt.localeCompare(b.readyAt),
    );
  }

  async claimDue(now: Date): Promise<QueuedTaskEvent[]> {
    return this.storage.transaction(async (storage) => {
      const entries = await storage.list<QueuedTaskEvent>({ prefix: PREFIX });
      const due = [...entries.values()].filter(
        (entry) => Date.parse(entry.readyAt) <= now.getTime(),
      );
      const readyAt = new Date(now.getTime() + CLAIM_LEASE_MS).toISOString();
      await Promise.all(
        due.map((entry) =>
          storage.put(taskEventKey(entry.taskId), { ...entry, readyAt }),
        ),
      );
      return due;
    });
  }

  async settle(entry: QueuedTaskEvent, retryAt?: Date): Promise<void> {
    await this.storage.transaction(async (storage) => {
      const key = taskEventKey(entry.taskId);
      const current = await storage.get<QueuedTaskEvent>(key);
      if (
        current?.generation !== entry.generation ||
        current.agentId !== entry.agentId ||
        current.event !== entry.event
      )
        return;
      if (retryAt) {
        await storage.put(key, {
          ...current,
          readyAt: new Date(
            Math.max(Date.parse(current.readyAt), retryAt.getTime()),
          ).toISOString(),
        });
      } else if (current.position === entry.position) {
        await storage.delete(key);
      } else if (current.position > entry.position) {
        const sourcePositions = Object.fromEntries(
          Object.entries(current.sourcePositions).filter(
            ([, position]) => position > entry.position,
          ),
        );
        await storage.put(key, {
          ...current,
          sourcePositions,
          count: Math.max(1, current.count - entry.count),
        });
      }
    });
  }
}
