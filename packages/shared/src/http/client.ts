import { ApiError, extractErrorMessage } from "./errors.ts";
import type { HttpClient, HttpClientConfig } from "./types.ts";

export function createHttpClient(config: HttpClientConfig): HttpClient {
  const fetchImpl = config.fetchImpl ?? fetch;

  async function fetchJson(path: string, init: RequestInit): Promise<Response> {
    const fetchOnce = async (): Promise<Response> => {
      const initial: RequestInit = {
        ...init,
        headers: { "Content-Type": "application/json", ...init.headers },
      };
      const finalInit = config.requestInterceptor
        ? await config.requestInterceptor(initial)
        : initial;
      return fetchImpl(`${config.baseUrl}${path}`, finalInit);
    };

    let res = await fetchOnce();
    if (res.status === 401 && config.on401) {
      const shouldRetry = await config.on401();
      if (shouldRetry === true) {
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
    const res = await fetchJson(path, init);
    return res.json() as Promise<T>;
  }

  return {
    get: <T>(path: string) => send<T>(path, { method: "GET" }),
    getText: async (path: string) => {
      const res = await fetchJson(path, { method: "GET" });
      return res.text();
    },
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
    delete: <T>(path: string, data?: unknown) =>
      send<T>(path, {
        method: "DELETE",
        body: data == null ? undefined : JSON.stringify(data),
      }),
  };
}
