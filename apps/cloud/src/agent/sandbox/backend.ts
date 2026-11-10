import {
  ContainerBackend,
  type ContainerHostHolder,
} from "@cloudflare/computer/backends/container";
import type { BackendHandle } from "@cloudflare/computer";

function untilAborted<T>(promise: Promise<T>, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      reject(signal.reason);
      promise.then(
        (late) => (late as { body?: ReadableStream | null })?.body?.cancel(),
        () => {},
      );
    };
    signal.addEventListener("abort", abort, { once: true });
    promise
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}

function withoutSignal(arg: unknown) {
  if (!arg || typeof arg !== "object" || !("signal" in arg)) return arg;
  const { signal: _, ...rest } = arg as { signal?: unknown };
  return rest;
}

export function withoutRpcSignals<T extends object>(host: T): T {
  const remote = host as Record<string, (...args: unknown[]) => unknown>;
  return new Proxy(host, {
    get: (_, name) =>
      typeof name === "string" && name !== "then"
        ? (...args: unknown[]) => {
            const signal = args
              .map((arg) => (arg as { signal?: unknown } | null)?.signal)
              .find((value) => value instanceof AbortSignal);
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
): ContainerHostHolder {
  return {
    getWorkspaceContainer: async () =>
      withoutRpcSignals(await holder.getWorkspaceContainer()),
  };
}

export class ProjectContainerBackend extends ContainerBackend {
  private connection: BackendHandle | undefined;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;

  hold() {
    clearTimeout(this.idleTimer);
  }

  release() {
    this.hold();
    this.idleTimer = setTimeout(() => {
      void this.close().catch((error) =>
        console.error("Workspace connection cleanup failed", error),
      );
    }, 30_000);
  }

  override async connect() {
    this.connection = await super.connect();
    return this.connection;
  }

  async close() {
    this.hold();
    await this.connection?.close();
    this.connection = undefined;
  }
}
