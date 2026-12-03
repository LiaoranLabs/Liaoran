import {
  MutationObserver,
  QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { personalApi } from "@/api/client";
import { switchOfflineSpace } from "@/offline/runtime";
import { useAcceptSpaceInvitation } from "./use-spaces";

const session = vi.hoisted(() => ({
  actorId: "person-a" as string | null,
  cachedActorId: "person-a" as string | null,
  transitioning: false,
}));

vi.mock("@/api/client", () => ({
  personalApi: { post: vi.fn() },
}));
vi.mock("@/offline/runtime", () => ({
  switchOfflineSpace: vi.fn(),
}));
vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("@/lib/session-context", () => ({
  useProtectedSession: () => ({ user: { id: "person-a" } }),
}));
vi.mock("@/lib/session-cache", () => ({
  readCachedSession: () => session.cachedActorId ? { userId: session.cachedActorId } : null,
}));
vi.mock("@/lib/space-session", () => ({
  getBoundActorId: () => session.actorId,
  isSpaceTransitioning: () => session.transitioning,
}));
vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-query")>()),
  useIsMutating: () => 0,
  useMutation: vi.fn(() => ({ mutate: vi.fn() })),
  useQueryClient: vi.fn(),
}));

const organization = {
  id: "org-accepted",
  kind: "organization",
  name: "Invited team",
  role: "editor",
};

function invitationMutation() {
  const client = new QueryClient();
  vi.mocked(useQueryClient).mockReturnValue(client);
  useAcceptSpaceInvitation();
  const options = vi.mocked(useMutation).mock.calls[0]![0];
  return { client, mutation: new MutationObserver(client, options) };
}

describe("organization invitation acceptance", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    session.actorId = "person-a";
    session.cachedActorId = "person-a";
    session.transitioning = false;
  });

  it("waits for explicit server acceptance before opening the returned team", async () => {
    let complete!: (value: { organization: typeof organization }) => void;
    vi.mocked(personalApi.post).mockReturnValue(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    const { client, mutation } = invitationMutation();
    client.setQueryData(["spaces", "person-a"], { invitations: ["pending"] });
    client.setQueryData(["spaces", "person-b"], { invitations: [] });
    const pending = mutation.mutate("invitation/a");
    await vi.waitFor(() => expect(personalApi.post).toHaveBeenCalledOnce());
    expect(personalApi.post).toHaveBeenCalledWith(
      "/organization-invitations/invitation%2Fa/accept",
    );
    expect(switchOfflineSpace).not.toHaveBeenCalled();
    expect(client.getQueryState(["spaces", "person-a"])?.isInvalidated).toBe(false);

    complete({ organization });
    await expect(pending).resolves.toEqual({ organization });
    expect(client.getQueryState(["spaces", "person-a"])?.isInvalidated).toBe(true);
    expect(client.getQueryState(["spaces", "person-b"])?.isInvalidated).toBe(false);
    expect(switchOfflineSpace).toHaveBeenCalledWith(
      "person-a",
      organization.id,
      false,
      "/inbox",
    );
    client.clear();
  });

  it("keeps a rejected invitation pending without activating or granting team access", async () => {
    vi.mocked(personalApi.post).mockRejectedValue(new Error("Invitation unavailable"));
    const { client, mutation } = invitationMutation();
    const previous = { spaces: [], invitations: ["pending"] };
    client.setQueryData(["spaces", "person-a"], previous);

    await expect(mutation.mutate("denied")).rejects.toThrow("Invitation unavailable");
    expect(switchOfflineSpace).not.toHaveBeenCalled();
    expect(client.getQueryData(["spaces", "person-a"])).toEqual(previous);
    expect(client.getQueryState(["spaces", "person-a"])?.isInvalidated).toBe(true);
    expect(toast.error).toHaveBeenCalledOnce();
    client.clear();
  });

  it.each([null, "person-b"])(
    "ignores late acceptance after the cached actor changes to %s",
    async (cachedActorId) => {
      let complete!: (value: { organization: typeof organization }) => void;
      vi.mocked(personalApi.post).mockReturnValue(new Promise((resolve) => {
        complete = resolve;
      }));
      const { client, mutation } = invitationMutation();
      const invalidate = vi.spyOn(client, "invalidateQueries");
      const pending = mutation.mutate("late");
      await vi.waitFor(() => expect(personalApi.post).toHaveBeenCalledOnce());
      session.cachedActorId = cachedActorId;
      complete({ organization });
      await pending;
      expect(invalidate).not.toHaveBeenCalled();
      expect(switchOfflineSpace).not.toHaveBeenCalled();
      client.clear();
    },
  );

  it.each(["account", "navigation"])(
    "does not switch if %s changes while refreshing accepted membership",
    async (change) => {
      vi.mocked(personalApi.post).mockResolvedValue({ organization });
      const { client, mutation } = invitationMutation();
      let finishRefresh!: () => void;
      const invalidate = vi.spyOn(client, "invalidateQueries").mockReturnValue(
        new Promise<void>((resolve) => {
          finishRefresh = resolve;
        }),
      );
      const pending = mutation.mutate("accepted");
      await vi.waitFor(() => expect(invalidate).toHaveBeenCalledOnce());
      if (change === "account") session.cachedActorId = "person-b";
      else session.transitioning = true;
      finishRefresh();
      await pending;
      expect(switchOfflineSpace).not.toHaveBeenCalled();
      client.clear();
    },
  );
});
