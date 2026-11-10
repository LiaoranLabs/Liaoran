import { useQueryClient } from "@tanstack/react-query";
import {
  useSandboxActions as useSharedSandboxActions,
  useSandboxStatus as useSharedSandboxStatus,
} from "@liaoran/shared/hooks/use-sandbox";
import { api } from "@/api/client";

export const SANDBOX_TERMINAL_PATH = "/settings/sandbox/terminal";

export function useSandboxStatus(enabled = true) {
  return useSharedSandboxStatus({
    api,
    queryClient: useQueryClient(),
    enabled,
  });
}

export function useSandboxActions() {
  return useSharedSandboxActions({ api, queryClient: useQueryClient() });
}
