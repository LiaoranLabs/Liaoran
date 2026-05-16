import { QueryClient } from "@tanstack/react-query";

/**
 * Singleton QueryClient shared by the React Query provider and the
 * TanStack DB collections that wrap REST endpoints. Mirror of
 * apps/web/src/query-client.ts so collection cache keys behave the
 * same way across platforms.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60,
      retry: 1,
    },
  },
});
