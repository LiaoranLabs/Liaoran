import { createHttpClient, type HttpClient } from "@liaoran/shared/http";
import { tokens } from "../auth/tokens";
import { CLOUD_URL } from "../lib/env";
import { queryClient } from "../query-client";

// Paths whose response is a collection (Array<T>). Pre-login GETs to
// these short-circuit to [] so the TanStack DB collections that fire
// startSyncImmediate() at module load don't fill the console with 401
// noise while the user is still on the login screen.
const COLLECTION_GET_PATHS = ["/tasks", "/projects", "/labels", "/sections"];

function isCollectionGet(path: string): boolean {
  const base = path.split("?")[0];
  return COLLECTION_GET_PATHS.includes(base);
}

// baseUrl includes /api so callers use root-relative paths
// (`/tasks`, `/users/me`) matching apps/web's convention and the
// shared collection factories. The cloud's worker mounts every
// non-system route under /api.
const rawApi = createHttpClient({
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

export const api: HttpClient = {
  get: async <T>(path: string): Promise<T> => {
    if (isCollectionGet(path) && !(await tokens.getBearer())) {
      return [] as unknown as T;
    }
    return rawApi.get<T>(path);
  },
  post: <T>(path: string, data?: unknown) => rawApi.post<T>(path, data),
  patch: <T>(path: string, data?: unknown) => rawApi.patch<T>(path, data),
  put: <T>(path: string, data?: unknown) => rawApi.put<T>(path, data),
  delete: <T>(path: string) => rawApi.delete<T>(path),
};

// Set the session bearer and wake any collections that already
// constructed (and emptily-fetched) during the pre-login window.
// Call after every successful sign-in / sign-up.
export async function applySession(token: string): Promise<void> {
  await tokens.setBearer(token);
  queryClient.invalidateQueries({ queryKey: ["tasks-collection"] });
  queryClient.invalidateQueries({ queryKey: ["projects-collection"] });
  queryClient.invalidateQueries({ queryKey: ["labels-collection"] });
  queryClient.invalidateQueries({ queryKey: ["sections-collection"] });
}
