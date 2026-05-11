import { QueryClient } from "@tanstack/react-query";

/**
 * Singleton QueryClient used by both the React Query provider in
 * main.tsx and the TanStack DB collections that wrap REST endpoints
 * via queryCollectionOptions. Sharing a single instance lets a
 * collection's queryFn populate the same cache useQuery reads from.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60,
      retry: 1,
    },
  },
});
