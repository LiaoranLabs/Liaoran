export interface HttpClientConfig {
  baseUrl: string;

  fetchImpl?: typeof fetch;

  requestInterceptor?: (
    init: RequestInit,
  ) => RequestInit | Promise<RequestInit>;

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
