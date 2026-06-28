export interface HttpClientConfig {
  /** Prefix prepended to every request path. e.g. "/api" or "https://liaoran.com/api". */
  baseUrl: string;
  /** Injectable fetch - useful for tests. Defaults to global `fetch`. */
  fetchImpl?: typeof fetch;
  /** Mutate the RequestInit before fetch - set credentials, add Authorization, etc. */
  requestInterceptor?: (init: RequestInit) => RequestInit | Promise<RequestInit>;
  /** Called when a response returns 401. Return true to retry once. */
  on401?: () => boolean | void | Promise<boolean | void>;
}

export interface HttpClient {
  get: <T>(path: string) => Promise<T>;
  getText?: (path: string) => Promise<string>;
  post: <T>(path: string, data?: unknown) => Promise<T>;
  patch: <T>(path: string, data?: unknown) => Promise<T>;
  put: <T>(path: string, data?: unknown) => Promise<T>;
  delete: <T>(path: string, data?: unknown) => Promise<T>;
}
