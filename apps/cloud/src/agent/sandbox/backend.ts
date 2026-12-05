import {
  ContainerBackend,
  type ContainerHostHolder,
} from "@cloudflare/computer/backends/container";
import type { BackendHandle } from "@cloudflare/computer";
import { waitFor } from "./deadline.ts";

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

function withoutPackPull(connection: BackendHandle): BackendHandle {
  const hide = <T extends object>(target: T, hidden: string, replace?: (value: unknown) => unknown) =>
    new Proxy(target, {
      get: (source, name) => {
        const value = Reflect.get(source, name);
        if (name !== hidden) return value;
        return replace?.(value);
      },
    });
  return {
    ...connection,
    rpc: hide(connection.rpc, "sync", (sync) => hide(sync as object, "fetchChangePack")),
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
      return withoutPackPull(connection);
    }), this.signal);
  }

  async close() {
    this.hold();
    const connection = this.connection;
    this.connection = undefined;
    await connection?.close();
  }
}
