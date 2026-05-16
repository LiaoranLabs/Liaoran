import { createHttpClient } from "@liaoran/shared/http";
import { tokens } from "../auth/tokens";
import { CLOUD_URL } from "../lib/env";

export const api = createHttpClient({
  baseUrl: CLOUD_URL,
  requestInterceptor: async (init) => {
    const bearer = await tokens.getBearer();
    return {
      ...init,
      headers: {
        ...init.headers,
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
      },
    };
  },
  on401: () => tokens.clear(),
});
