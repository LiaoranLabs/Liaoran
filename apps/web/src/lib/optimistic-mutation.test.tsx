import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { createOptimisticMutation } from "./optimistic-mutation";

vi.mock("sonner", () => ({
  toast: { error: vi.fn() },
}));

import { toast } from "sonner";

function wrapper(qc: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

describe("createOptimisticMutation", () => {
  it("applies the delta synchronously on mutate() and replaces on success", async () => {
    const qc = new QueryClient();
    qc.setQueryData<string[]>(["items"], []);

    const useTestMutation = createOptimisticMutation<
      { value: string },
      { id: string; value: string },
      { snapshots: Array<readonly [readonly unknown[], unknown]>; optimistic: string }
    >({
      mutationFn: async ({ value }) => ({ id: "real-1", value }),
      apply: (qcInner, input) => {
        const prev = qcInner.getQueryData<string[]>(["items"]) ?? [];
        const optimistic = `optimistic-${input.value}`;
        qcInner.setQueryData(["items"], [optimistic, ...prev]);
        return {
          snapshots: [[["items"], prev]],
          optimistic,
        };
      },
      confirm: (qcInner, output, _input, delta) => {
        const list = qcInner.getQueryData<string[]>(["items"]) ?? [];
        qcInner.setQueryData(
          ["items"],
          list.map((v) => (v === delta.optimistic ? output.value : v)),
        );
      },
      invalidateOnSettle: [["items"]],
    });

    const { result } = renderHook(() => useTestMutation(), {
      wrapper: wrapper(qc),
    });

    act(() => {
      result.current.mutate({ value: "hello" });
    });

    // Optimistic insert is visible synchronously
    expect(qc.getQueryData<string[]>(["items"])).toEqual(["optimistic-hello"]);

    await waitFor(() =>
      expect(qc.getQueryData<string[]>(["items"])).toEqual(["hello"]),
    );
  });

  it("rolls back cache and toasts on error", async () => {
    const qc = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    qc.setQueryData<string[]>(["items"], ["existing"]);

    const useTestMutation = createOptimisticMutation<void, void, { snapshots: Array<readonly [readonly unknown[], unknown]> }>({
      mutationFn: async () => {
        throw new Error("boom");
      },
      apply: (qcInner) => {
        const prev = qcInner.getQueryData<string[]>(["items"]) ?? [];
        qcInner.setQueryData(["items"], ["optimistic", ...prev]);
        return { snapshots: [[["items"], prev]] };
      },
      errorToast: "Couldn't add item",
    });

    const { result } = renderHook(() => useTestMutation(), {
      wrapper: wrapper(qc),
    });

    act(() => {
      result.current.mutate();
    });

    expect(qc.getQueryData<string[]>(["items"])).toEqual(["optimistic", "existing"]);

    await waitFor(() =>
      expect(qc.getQueryData<string[]>(["items"])).toEqual(["existing"]),
    );
    expect(toast.error).toHaveBeenCalledWith("Couldn't add item");
  });
});
