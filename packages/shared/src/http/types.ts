export interface HttpClientConfig {
  baseUrl: string;

  headers?: HeadersInit;

  readOnly?: boolean | (() => boolean);

  fetchImpl?: typeof fetch;

  requestInterceptor?: (
    init: RequestInit,
  ) => RequestInit | Promise<RequestInit>;

  on401?: (signal?: AbortSignal) => boolean | void | Promise<boolean | void>;
}

export interface HttpClient {
  get: <T>(path: string, signal?: AbortSignal) => Promise<T>;
  getText?: (path: string, signal?: AbortSignal) => Promise<string>;
  /** Returns the response body without buffering; the caller must consume or cancel it. */
  getStream?: (path: string, signal?: AbortSignal) => Promise<Response>;
  post: <T>(path: string, data?: unknown, signal?: AbortSignal) => Promise<T>;
  patch: <T>(path: string, data?: unknown, signal?: AbortSignal) => Promise<T>;
  put: <T>(path: string, data?: unknown, signal?: AbortSignal) => Promise<T>;
  delete: <T>(path: string, data?: unknown, signal?: AbortSignal) => Promise<T>;
}
