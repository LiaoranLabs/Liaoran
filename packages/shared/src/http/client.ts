import { ApiError, extractErrorMessage } from "./errors.ts";
import type { HttpClient, HttpClientConfig } from "./types.ts";
import { getAbortReason, throwIfAborted } from "../util/abort.ts";

export function createHttpClient(config: HttpClientConfig): HttpClient {
  const fetchImpl = config.fetchImpl ?? fetch;
  const scopedHeaders = new Headers(config.headers);

  async function fetchResponse(
    path: string,
    init: RequestInit,
  ): Promise<Response> {
    const fetchOnce = async (): Promise<Response> => {
      const readOnly =
        typeof config.readOnly === "function"
          ? config.readOnly()
          : config.readOnly;
      if (
        readOnly &&
        !["GET", "HEAD", "OPTIONS"].includes(init.method ?? "GET")
      ) {
        throw new ApiError("This team is read-only.", 403, {
          code: "space_read_only",
        });
      }
      throwIfAborted(init.signal);
      const initial: RequestInit = {
        ...init,
        headers: { "Content-Type": "application/json", ...init.headers },
      };
      const finalInit = config.requestInterceptor
        ? await config.requestInterceptor(initial)
        : initial;
      throwIfAborted(init.signal);
      const headers = new Headers(finalInit.headers);
      scopedHeaders.forEach((value, name) => headers.set(name, value));
      return fetchImpl(`${config.baseUrl}${path}`, {
        ...finalInit,
        headers: Object.fromEntries(headers),
      });
    };

    let res = await fetchOnce();
    if (init.signal?.aborted) {
      await res.body?.cancel(getAbortReason(init.signal));
      throwIfAborted(init.signal);
    }
    if (res.status === 401 && config.on401) {
      const shouldRetry = await config.on401(init.signal ?? undefined);
      if (shouldRetry === true) {
        await res.body?.cancel();
        res = await fetchOnce();
      }
    }

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new ApiError(
        extractErrorMessage(body, res.status),
        res.status,
        body,
      );
    }
    return res;
  }

  async function send<T>(path: string, init: RequestInit): Promise<T> {
    const res = await fetchResponse(path, init);
    return res.json() as Promise<T>;
  }

  return {
    get: <T>(path: string, signal?: AbortSignal) =>
      send<T>(path, { method: "GET", signal }),
    getText: async (path: string, signal?: AbortSignal) => {
      const res = await fetchResponse(path, { method: "GET", signal });
      return res.text();
    },
    getStream: (path: string, signal?: AbortSignal) =>
      fetchResponse(path, { method: "GET", signal }),
    post: <T>(path: string, data?: unknown, signal?: AbortSignal) =>
      send<T>(path, {
        method: "POST",
        signal,
        body: data == null ? undefined : JSON.stringify(data),
      }),
    patch: <T>(path: string, data?: unknown, signal?: AbortSignal) =>
      send<T>(path, {
        method: "PATCH",
        signal,
        body: data == null ? undefined : JSON.stringify(data),
      }),
    put: <T>(path: string, data?: unknown, signal?: AbortSignal) =>
      send<T>(path, {
        method: "PUT",
        signal,
        body: data == null ? undefined : JSON.stringify(data),
      }),
    delete: <T>(path: string, data?: unknown, signal?: AbortSignal) =>
      send<T>(path, {
        method: "DELETE",
        signal,
        body: data == null ? undefined : JSON.stringify(data),
      }),
  };
}
