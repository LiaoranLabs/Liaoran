import { QueryClient } from "@tanstack/react-query";

/**
 * Singleton QueryClient used by the React Query provider in main.tsx
 * and remaining command/read-through hooks. Persisted entities read
 * from local-db instead of React Query.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60,
      retry: 1,
    },
  },
});
