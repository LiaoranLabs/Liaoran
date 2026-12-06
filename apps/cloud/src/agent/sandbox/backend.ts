import {
  ContainerBackend,
  type ContainerHostHolder,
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

export function signalFreeContainer(
  holder: ContainerHostHolder,
  signal: AbortSignal,
): ContainerHostHolder {
  return {
    getWorkspaceContainer: async () => {
      signal.throwIfAborted();
      const host = await waitFor(Promise.resolve(holder.getWorkspaceContainer()), signal);
      return withoutRpcSignals(host, signal);
    },
  };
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

export class ProjectContainerBackend extends ContainerBackend {
  private connection: BackendHandle | undefined;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly signal: AbortSignal;

  constructor(options: ConstructorParameters<typeof ContainerBackend>[0], signal: AbortSignal) {
    super(options);
    this.signal = signal;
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
    return waitFor(super.connect().then(async (connection) => {
      if (this.signal.aborted) {
        await connection.close();
        this.signal.throwIfAborted();
      }
      this.connection = connection;
      return withEntrySync(connection);
    }), this.signal);
  }

  async close() {
    this.hold();
    const connection = this.connection;
    this.connection = undefined;
    await connection?.close();
  }
}
