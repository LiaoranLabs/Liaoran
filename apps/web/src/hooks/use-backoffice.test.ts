import {
  QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { personalApi as api } from "@/api/client";
import {
  backofficeSchedulesQueryOptions,
  useBackofficeScheduleAction,
  useBackofficeSchedules,
} from "./use-backoffice";

vi.mock("@/api/client", () => ({
  personalApi: { get: vi.fn(), post: vi.fn() },
}));
vi.mock("@/lib/session-context", () => ({
  useProtectedSession: () => ({ user: { admin: true } }),
}));
vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-query")>()),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
  useQueryClient: vi.fn(),
}));

const response = {
  observedAt: "2035-06-02T09:00:00.000Z",
  user: { alarmAt: null, events: [], error: null },
  agentRuns: { items: [], nextCursor: "page-2", error: null },
};

describe("backoffice schedule queries", () => {
  beforeEach(() => vi.clearAllMocks());

  it("encodes the target user, scope and cursor and forwards query cancellation", async () => {
    vi.mocked(api.get).mockResolvedValue(response);
    const client = new QueryClient();
    const options = backofficeSchedulesQueryOptions("user/1", {
      scope: "all",
      cursor: "cursor+2",
      limit: 10,
    });
    expect(await client.fetchQuery(options)).toEqual(response);
    expect(api.get).toHaveBeenCalledWith(
      "/backoffice/users/user%2F1/schedules?scope=all&limit=10&cursor=cursor%2B2",
      expect.any(AbortSignal),
    );
    client.clear();
  });

  it("separates users and page filters without previous-user placeholder data or polling", () => {
    useBackofficeSchedules("user-1", { scope: "active", limit: 10 });
    const options = vi.mocked(useQuery).mock.calls[0]![0];
    expect(options).toMatchObject({
      enabled: true,
      refetchInterval: false,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      retry: false,
    });
    expect(options).not.toHaveProperty("placeholderData");
    const keys = [
      options.queryKey,
      backofficeSchedulesQueryOptions("user-2", { scope: "active", limit: 10 })
        .queryKey,
      backofficeSchedulesQueryOptions("user-1", { scope: "all", limit: 10 })
        .queryKey,
      backofficeSchedulesQueryOptions("user-1", {
        scope: "active",
        cursor: "next",
        limit: 10,
      }).queryKey,
    ];
    expect(new Set(keys.map((key) => JSON.stringify(key))).size).toBe(4);
  });

  it("accepts only the new validated response shape", async () => {
    vi.mocked(api.get).mockResolvedValue({ status: { ok: true } });
    const client = new QueryClient();
    await expect(
      client.fetchQuery(
        backofficeSchedulesQueryOptions("user-1", {
          scope: "active",
          limit: 10,
        }),
      ),
    ).rejects.toThrow();
    client.clear();
  });

  it("submits only the allowed action and invalidates all pages of the target user", async () => {
    const client = new QueryClient();
    vi.mocked(useQueryClient).mockReturnValue(client);
    vi.mocked(api.post).mockResolvedValue({ accepted: true });
    const own = backofficeSchedulesQueryOptions("user/1", {
      scope: "active",
      limit: 10,
    }).queryKey;
    const ownNext = backofficeSchedulesQueryOptions("user/1", {
      scope: "all",
      cursor: "next",
      limit: 10,
    }).queryKey;
    const other = backofficeSchedulesQueryOptions("user-2", {
      scope: "active",
      limit: 10,
    }).queryKey;
    for (const key of [own, ownNext, other]) client.setQueryData(key, response);

    useBackofficeScheduleAction();
    const options = vi.mocked(useMutation).mock.calls[0]![0];
    const variables = { userId: "user/1", action: "wake" };
    const context = { client, meta: undefined, mutationKey: undefined };
    const result = await options.mutationFn!(variables, context);
    expect(result).toEqual({ accepted: true });
    expect(api.post).toHaveBeenCalledWith(
      "/backoffice/users/user%2F1/schedules/actions",
      { action: "wake" },
    );
    await options.onSuccess!(result, variables, undefined, context);
    expect(client.getQueryState(own)?.isInvalidated).toBe(true);
    expect(client.getQueryState(ownNext)?.isInvalidated).toBe(true);
    expect(client.getQueryState(other)?.isInvalidated).toBe(false);

    await expect(
      options.mutationFn!({ userId: "user/1", action: "cancel" }, context),
    ).rejects.toThrow();
    expect(api.post).toHaveBeenCalledTimes(1);
    client.clear();
  });
});
