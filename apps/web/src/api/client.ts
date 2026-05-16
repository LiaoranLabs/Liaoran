import { createHttpClient } from "@liaoran/shared";

export const api = createHttpClient({
  baseUrl: "/api",
  requestInterceptor: (init) => ({
    ...init,
    credentials: "include",
  }),
});
