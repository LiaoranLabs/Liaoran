import { ApiError, extractErrorMessage } from "./errors";
import type { HttpClient, HttpClientConfig } from "./types";

export function createHttpClient(config: HttpClientConfig): HttpClient {
  const fetchImpl = config.fetchImpl ?? fetch;

  async function send<T>(path: string, init: RequestInit): Promise<T> {
    const initial: RequestInit = {
      ...init,
      headers: { "Content-Type": "application/json", ...init.headers },
    };
    const finalInit = config.requestInterceptor
      ? await config.requestInterceptor(initial)
      : initial;

    const res = await fetchImpl(`${config.baseUrl}${path}`, finalInit);

    if (res.status === 401 && config.on401) {
      await config.on401();
    }

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new ApiError(
        extractErrorMessage(body, res.status),
        res.status,
        body,
      );
    }
    return res.json() as Promise<T>;
  }

  return {
    get: <T>(path: string) => send<T>(path, { method: "GET" }),
    post: <T>(path: string, data?: unknown) =>
      send<T>(path, {
        method: "POST",
        body: data == null ? undefined : JSON.stringify(data),
      }),
    patch: <T>(path: string, data?: unknown) =>
      send<T>(path, {
        method: "PATCH",
        body: data == null ? undefined : JSON.stringify(data),
      }),
    put: <T>(path: string, data?: unknown) =>
      send<T>(path, {
        method: "PUT",
        body: data == null ? undefined : JSON.stringify(data),
      }),
    delete: <T>(path: string) => send<T>(path, { method: "DELETE" }),
  };
}
