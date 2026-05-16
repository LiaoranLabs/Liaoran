import { createHttpClient } from "@liaoran/shared/http";
import { tokens } from "../auth/tokens";
import { CLOUD_URL } from "../lib/env";

// baseUrl includes /api so callers use root-relative paths
// (`/tasks`, `/users/me`) matching apps/web's convention and the
// shared collection factories. The cloud's worker mounts every
// non-system route under /api.
export const api = createHttpClient({
  baseUrl: `${CLOUD_URL}/api`,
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
