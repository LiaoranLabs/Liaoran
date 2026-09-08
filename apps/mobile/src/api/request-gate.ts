import {
  abortWithReason,
  getAbortReason,
  throwIfAborted,
} from "@liaoran/shared/util/abort";

export class ApiRequestsPausedError extends Error {
  constructor() {
    super("API requests are paused during an authentication transition");
    this.name = "ApiRequestsPausedError";
  }
}

export interface ApiRequestPauseLease {
  waitForDrain(): Promise<void>;
  run<T>(request: (signal: AbortSignal) => Promise<T>): Promise<T>;
  release(): void;
}

export interface ApiRequestGateSnapshot {
  paused: boolean;
  epoch: number;
}

interface ActiveRequest {
  controller: AbortController;
  promise: Promise<unknown>;
}

const activeRequests = new Set<ActiveRequest>();
const pauseLeases = new Set<number>();
const gateListeners = new Set<(snapshot: ApiRequestGateSnapshot) => void>();
let nextPauseId = 0;

export function getApiRequestGateSnapshot(): ApiRequestGateSnapshot {
  return { paused: pauseLeases.size > 0, epoch: nextPauseId };
}

function emitGateSnapshot(): void {
  const snapshot = getApiRequestGateSnapshot();
  for (const listener of gateListeners) {
    try {
      listener(snapshot);
    } catch {}
  }
}

export function subscribeApiRequestGate(
  listener: (snapshot: ApiRequestGateSnapshot) => void,
): () => void {
  gateListeners.add(listener);
  listener(getApiRequestGateSnapshot());
  return () => gateListeners.delete(listener);
}

export function waitForApiRequestsResumed(): Promise<void> {
  if (pauseLeases.size === 0) return Promise.resolve();
  return new Promise((resolve) => {
    const unsubscribe = subscribeApiRequestGate((snapshot) => {
      if (snapshot.paused) return;
      unsubscribe();
      resolve();
    });
  });
}

function trackRequest<T>(
  request: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let promise: Promise<T>;
  try {
    promise = Promise.resolve(request(controller.signal));
  } catch (error) {
    promise = Promise.reject(error);
  }
  const active: ActiveRequest = { controller, promise };
  activeRequests.add(active);
  void promise.then(
    () => activeRequests.delete(active),
    () => activeRequests.delete(active),
  );
  return promise;
}

async function drainActiveRequests(): Promise<void> {
  while (activeRequests.size > 0) {
    await Promise.allSettled([...activeRequests].map(({ promise }) => promise));
  }
}

export function runApiRequest<T>(
  request: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (pauseLeases.size > 0) {
    return Promise.reject(new ApiRequestsPausedError());
  }
  return trackRequest(request);
}

/** Link caller cancellation to the account gate for the full JSON request. */
export function runApiRequestWithSignal<T>(
  request: (signal: AbortSignal) => Promise<T>,
  externalSignal?: AbortSignal,
  run: typeof runApiRequest = runApiRequest,
): Promise<T> {
  return run(async (gateSignal) => {
    const controller = new AbortController();
    const abortFromGate = () =>
      abortWithReason(controller, getAbortReason(gateSignal));
    const abortFromCaller = () =>
      abortWithReason(
        controller,
        externalSignal && getAbortReason(externalSignal),
      );
    gateSignal.addEventListener("abort", abortFromGate, { once: true });
    externalSignal?.addEventListener("abort", abortFromCaller, { once: true });
    if (gateSignal.aborted) abortFromGate();
    if (externalSignal?.aborted) abortFromCaller();
    try {
      throwIfAborted(controller.signal);
      const result = await request(controller.signal);
      throwIfAborted(controller.signal);
      return result;
    } finally {
      gateSignal.removeEventListener("abort", abortFromGate);
      externalSignal?.removeEventListener("abort", abortFromCaller);
    }
  });
}

/** Keep the request lease alive until a streamed body finishes or is cancelled. */
export function runApiStreamRequest(
  request: (signal: AbortSignal) => Promise<Response>,
  externalSignal?: AbortSignal,
  run: typeof runApiRequest = runApiRequest,
): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    void run(async (gateSignal) => {
      const controller = new AbortController();
      const abortFromGate = () =>
        abortWithReason(controller, getAbortReason(gateSignal));
      const abortFromCaller = () =>
        abortWithReason(
          controller,
          externalSignal && getAbortReason(externalSignal),
        );
      gateSignal.addEventListener("abort", abortFromGate, { once: true });
      externalSignal?.addEventListener("abort", abortFromCaller, {
        once: true,
      });
      if (gateSignal.aborted) abortFromGate();
      if (externalSignal?.aborted) abortFromCaller();
      const signal = controller.signal;
      try {
        throwIfAborted(signal);
        const response = await request(signal);
        if (signal.aborted) {
          await response.body?.cancel(getAbortReason(signal));
          throwIfAborted(signal);
        }
        if (!response.body) {
          resolve(response);
          return;
        }
        const source = response.body;
        await new Promise<void>((finish) => {
          let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
          let consumingBody = false;
          let closed = false;
          const complete = () => {
            if (closed || consumingBody) return;
            closed = true;
            signal.removeEventListener("abort", abort);
            reader?.releaseLock();
            finish();
          };
          let output: ReadableStreamDefaultController<Uint8Array>;
          const abort = () => {
            const reason = getAbortReason(signal);
            output.error(reason);
            const cancelled = reader
              ? reader.cancel(reason)
              : source.cancel(reason);
            void cancelled
              .catch(() => {})
              .finally(() => {
                if (!consumingBody) complete();
              });
          };
          const body = new ReadableStream<Uint8Array>(
            {
              start(streamController) {
                output = streamController;
                signal.addEventListener("abort", abort, { once: true });
              },
              async pull(streamController) {
                if (closed) {
                  streamController.error(
                    new TypeError("Response body was already consumed"),
                  );
                  return;
                }
                try {
                  reader ??= source.getReader();
                  const chunk = await reader.read();
                  if (closed || signal.aborted) return;
                  if (chunk.done) {
                    streamController.close();
                    complete();
                  } else {
                    streamController.enqueue(chunk.value);
                  }
                } catch (error) {
                  if (closed || signal.aborted) return;
                  streamController.error(error);
                  complete();
                }
              },
              async cancel(reason) {
                try {
                  if (reader) await reader.cancel(reason);
                  else await source.cancel(reason);
                } finally {
                  complete();
                }
              },
            },
            { highWaterMark: 0 },
          );
          // Expo's native fetch streams, but RN's global Response constructor
          // does not accept ReadableStream bodies. Preserve the native response
          // and its metadata instead of constructing a buffered polyfill body.
          const bodyMethods = new Set([
            "arrayBuffer",
            "blob",
            "bytes",
            "formData",
            "json",
            "text",
          ]);
          resolve(
            new Proxy(response, {
              get(target, key) {
                if (key === "body") return body;
                if (key === "clone") {
                  return () => {
                    throw new TypeError(
                      "Streaming API responses must be consumed once",
                    );
                  };
                }
                const value = Reflect.get(target, key, target);
                if (typeof value !== "function") return value;
                if (typeof key === "string" && bodyMethods.has(key)) {
                  return async (...args: unknown[]) => {
                    throwIfAborted(signal);
                    if (consumingBody || body.locked || source.locked) {
                      throw new TypeError(
                        "Response body is already being consumed",
                      );
                    }
                    consumingBody = true;
                    try {
                      return await Reflect.apply(value, target, args);
                    } finally {
                      consumingBody = false;
                      complete();
                    }
                  };
                }
                return value.bind(target);
              },
            }),
          );
        });
      } finally {
        gateSignal.removeEventListener("abort", abortFromGate);
        externalSignal?.removeEventListener("abort", abortFromCaller);
      }
    }).catch(reject);
  });
}

export function pauseApiRequests(): ApiRequestPauseLease {
  const id = ++nextPauseId;
  pauseLeases.add(id);
  emitGateSnapshot();
  for (const { controller } of activeRequests) {
    abortWithReason(controller, new ApiRequestsPausedError());
  }
  let released = false;
  return {
    waitForDrain: drainActiveRequests,
    run<T>(request: (signal: AbortSignal) => Promise<T>): Promise<T> {
      if (released || nextPauseId !== id || !pauseLeases.has(id)) {
        return Promise.reject(new ApiRequestsPausedError());
      }
      return trackRequest(request);
    },
    release(): void {
      if (released) return;
      released = true;
      pauseLeases.delete(id);
      if (pauseLeases.size === 0) emitGateSnapshot();
    },
  };
}
