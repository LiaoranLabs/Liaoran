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
    } catch {
      // Lifecycle observers must not be able to break the auth gate itself.
    }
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

export function pauseApiRequests(): ApiRequestPauseLease {
  const id = ++nextPauseId;
  pauseLeases.add(id);
  emitGateSnapshot();
  for (const { controller } of activeRequests) {
    controller.abort(new ApiRequestsPausedError());
  }
  let released = false;
  return {
    waitForDrain: drainActiveRequests,
    run<T>(request: (signal: AbortSignal) => Promise<T>): Promise<T> {
      // A newer auth transition permanently supersedes an older lease. Do not
      // let the old lifecycle become authoritative again merely because the
      // newer lease has already released.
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
