import {
  ContainerBackend,
  type ContainerBackendOptions,
  type IWorkspaceContainerAPI,
  type WorkspaceContainerAPI,
} from "@cloudflare/computer/backends/container";
import type { BackendHandle } from "@cloudflare/computer";
import { waitFor } from "./deadline.ts";
import { isSandboxLocalPath } from "./staging.ts";

function untilAborted<T>(promise: Promise<T>, signal: AbortSignal) {
  return waitFor(promise, signal).catch((error) => {
    if (signal.aborted) {
      void promise
        .then((late) => (late as { body?: ReadableStream | null })?.body?.cancel())
        .catch(() => {});
    }
    throw error;
  });
}

function withoutSignal(arg: unknown) {
  if (!arg || typeof arg !== "object" || !("signal" in arg)) return arg;
  const { signal: _, ...rest } = arg as { signal?: unknown };
  return rest;
}

export function withoutRpcSignals<T extends object>(host: T, session?: AbortSignal): T {
  const remote = host as Record<string, (...args: unknown[]) => unknown>;
  return new Proxy(host, {
    get: (_, name) =>
      typeof name === "string" && name !== "then"
        ? (...args: unknown[]) => {
            const request = args
              .map((arg) => (arg as { signal?: unknown } | null)?.signal)
              .find((value) => value instanceof AbortSignal);
            const signal = session && request
              ? AbortSignal.any([session, request])
              : session ?? request;
            signal?.throwIfAborted();
            const result = remote[name](...args.map(withoutSignal));
            return signal &&
              typeof (result as PromiseLike<unknown> | null)?.then ===
                "function"
              ? untilAborted(Promise.resolve(result), signal)
              : result;
          }
        : undefined,
  });
}

type PushedObject = { hash: Uint8Array; bytes: Uint8Array };
type PushedChange = { path: string; chunks?: { hash: Uint8Array }[] };
type PushRequest = { changes: ReadableStream<PushedChange> };
interface EntrySync {
  pushObjects(objects: ReadableStream<PushedObject>): Promise<unknown>;
  push(request: PushRequest): Promise<unknown>;
}

const hex = (hash: Uint8Array) => hash.join(",");

function streamOf<T>(next: () => Promise<T | undefined> | T | undefined) {
  return new ReadableStream<T>({
    async pull(controller) {
      const value = await next();
      if (value === undefined) controller.close();
      else controller.enqueue(value);
    },
  });
}

function entrySync(remote: EntrySync) {
  let objects: ReadableStream<PushedObject> | undefined;
  const overrides: Record<string, unknown> = {
    fetchChangePack: undefined,
    applyChangePack: undefined,
    pushObjects: async (stream: ReadableStream<PushedObject>) => {
      objects = stream;
    },
    push: async (request: PushRequest) => {
      const pending = objects;
      objects = undefined;
      const kept: PushedChange[] = [];
      const wanted = new Set<string>();
      for await (const change of request.changes) {
        if (isSandboxLocalPath(change.path)) continue;
        kept.push(change);
        for (const chunk of change.chunks ?? []) wanted.add(hex(chunk.hash));
      }
      if (pending) {
        const reader = pending.getReader();
        await remote.pushObjects(streamOf(async () => {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) return undefined;
            if (wanted.has(hex(value.hash))) return value;
          }
        }));
      }
      return remote.push({ ...request, changes: streamOf(() => kept.shift()) });
    },
  };
  return new Proxy(remote, {
    get: (source, name) =>
      typeof name === "string" && name in overrides
        ? overrides[name]
        : Reflect.get(source, name),
  });
}

export function withEntrySync(connection: BackendHandle): BackendHandle {
  const sync = entrySync(connection.rpc.sync as unknown as EntrySync);
  return {
    ...connection,
    rpc: new Proxy(connection.rpc, {
      get: (source, name) => (name === "sync" ? sync : Reflect.get(source, name)),
    }),
  };
}

type WorkspaceHost = Pick<WorkspaceContainerAPI, keyof IWorkspaceContainerAPI> & Partial<Disposable>;
interface WorkspaceHostHolder {
  getWorkspaceContainer(): WorkspaceHost | Promise<WorkspaceHost>;
}

export class ProjectContainerBackend extends ContainerBackend {
  private connection: BackendHandle | undefined;
  private connecting: Promise<BackendHandle> | undefined;
  private host: WorkspaceHost | undefined;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly signal: AbortSignal;

  constructor(
    options: Omit<ContainerBackendOptions, "container"> & {
      container: () => WorkspaceHostHolder | Promise<WorkspaceHostHolder>;
    },
    signal: AbortSignal,
  ) {
    super({
      ...options,
      container: async () => {
        const holder = await options.container();
        return { getWorkspaceContainer: () => this.openHost(holder) };
      },
    });
    this.signal = signal;
  }

  private async openHost(holder: WorkspaceHostHolder) {
    this.signal.throwIfAborted();
    const host: WorkspaceHost = await holder.getWorkspaceContainer();
    if (this.signal.aborted) {
      host[Symbol.dispose]?.();
      this.signal.throwIfAborted();
    }
    this.host = host;
    return withoutRpcSignals(host, this.signal) as IWorkspaceContainerAPI;
  }

  hold() {
    clearTimeout(this.idleTimer);
  }

  release() {
    this.hold();
    if (this.signal.aborted) return;
    this.idleTimer = setTimeout(() => {
      void this.close().catch((error) =>
        console.error("Workspace connection cleanup failed", error),
      );
    }, 30_000);
  }

  override async connect() {
    this.signal.throwIfAborted();
    this.connecting ??= waitFor(super.connect().then(async (connection) => {
      if (this.signal.aborted) {
        await connection.close();
        this.signal.throwIfAborted();
      }
      this.connection = connection;
      return connection;
    }), this.signal).finally(() => {
      const host = this.host;
      this.host = undefined;
      this.connecting = undefined;
      host?.[Symbol.dispose]?.();
    });
    return withEntrySync(await this.connecting);
  }

  async close() {
    this.hold();
    const connection = this.connection;
    this.connection = undefined;
    await connection?.close();
  }
}
