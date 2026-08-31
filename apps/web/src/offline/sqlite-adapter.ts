import type {
  LocalSqlParam,
  LocalSqlStatement,
  LocalSqliteAdapter,
} from "@liaoran/shared";

type WorkerRequest =
  | { id: number; type: "open"; databaseName: string }
  | { id: number; type: "exec"; statements: LocalSqlStatement[] }
  | { id: number; type: "execRaw"; sql: string }
  | { id: number; type: "select"; sql: string; params?: LocalSqlParam[] }
  | { id: number; type: "export" }
  | { id: number; type: "close" };

type WorkerResponse =
  | {
      id: number;
      ok: true;
      rows?: Record<string, unknown>[];
      bytes?: Uint8Array;
    }
  | { id: number; ok: false; error: string };

type DatabaseName = string | (() => string);

export type WebSqliteAdapter = LocalSqliteAdapter & {
  exportDatabase(): Promise<Uint8Array>;
};

function resolveName(name: DatabaseName): string {
  return typeof name === "function" ? name() : name;
}

export function createWebSqliteAdapter(params: {
  databaseName: DatabaseName;
}): WebSqliteAdapter {
  let worker: Worker | null = null;
  let nextId = 0;
  let queue: Promise<unknown> = Promise.resolve();

  function ensureWorker(): Worker {
    worker ??= new Worker(new URL("./sqlite-worker.ts", import.meta.url), {
      type: "module",
    });
    return worker;
  }

  function request<T>(message: Omit<WorkerRequest, "id">): Promise<T> {
    const id = ++nextId;
    const run = () =>
      new Promise<T>((resolve, reject) => {
        const activeWorker = ensureWorker();
        const onMessage = (event: MessageEvent<WorkerResponse>) => {
          if (event.data.id !== id) return;
          activeWorker.removeEventListener("message", onMessage);
          if (event.data.ok) {
            resolve((event.data.bytes ?? event.data.rows ?? undefined) as T);
            return;
          }
          reject(new Error(event.data.error));
        };
        activeWorker.addEventListener("message", onMessage);
        activeWorker.postMessage({ ...message, id } satisfies WorkerRequest);
      });
    const next = queue.then(run, run);
    queue = next.catch(() => undefined);
    return next;
  }

  return {
    open() {
      return request<void>({
        type: "open",
        databaseName: resolveName(params.databaseName),
      });
    },
    exec(statements) {
      return request<void>({ type: "exec", statements });
    },
    execRaw(sql) {
      return request<void>({ type: "execRaw", sql });
    },
    select<T extends Record<string, unknown>>(sql: string, params = []) {
      return request<T[]>({ type: "select", sql, params });
    },
    exportDatabase() {
      return request<Uint8Array>({ type: "export" });
    },
    async transaction(run) {
      await request<void>({ type: "exec", statements: [{ sql: "BEGIN" }] });
      try {
        const result = await run();
        await request<void>({ type: "exec", statements: [{ sql: "COMMIT" }] });
        return result;
      } catch (error) {
        await request<void>({
          type: "exec",
          statements: [{ sql: "ROLLBACK" }],
        }).catch(() => undefined);
        throw error;
      }
    },
    async close() {
      await request<void>({ type: "close" }).catch(() => undefined);
      worker?.terminate();
      worker = null;
    },
  };
}
