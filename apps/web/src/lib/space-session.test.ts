import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveSpaceCapabilities } from "./space-capabilities";

vi.mock("@/locales", () => ({
  translate: (_locale: string, key: string) => key,
}));
vi.mock("@/stores/ui", () => ({
  useUiStore: { getState: () => ({ locale: "en" }) },
}));

const actor = { id: "person-a", name: "Alice", email: "alice@example.com" };

async function coldBoot(
  selectedOrganization: string | null = null,
  cached = true,
) {
  vi.resetModules();
  const localValues = new Map<string, string>();
  if (cached) {
    localValues.set(
      "liaoran:session-cache",
      JSON.stringify({
        userId: actor.id,
        name: actor.name,
        email: actor.email,
        admin: false,
        cachedAt: Date.now(),
      }),
    );
  }
  const storage = (values: Map<string, string>) => ({
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
  const selections = new Map<string, string>();
  if (selectedOrganization)
    selections.set(`liaoran:active-space:${actor.id}`, selectedOrganization);
  vi.stubGlobal("window", { localStorage: storage(localValues) });
  vi.stubGlobal("sessionStorage", storage(selections));
  vi.stubGlobal("fetch", vi.fn());
  return import("./space-session");
}

afterEach(() => vi.unstubAllGlobals());

describe("cold-start space capabilities", () => {
  it("permits cached personal work before any spaces request succeeds", async () => {
    const session = await coldBoot();
    const capabilities = resolveSpaceCapabilities(actor, session.pageSpaceId);
    expect(capabilities).toMatchObject({
      space: { id: actor.id, kind: "personal", name: "Alice", role: "owner" },
      canWrite: true,
      canManage: true,
      isOrganization: false,
    });
    expect(session.getCurrentSpace()).toEqual(capabilities.space);
    expect(session.isSpaceRoleReadOnly()).toBe(false);
    expect(() => session.assertSpaceWritable()).not.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("denies an organization with unknown offline membership", async () => {
    const session = await coldBoot("org-a");
    const capabilities = resolveSpaceCapabilities(actor, session.pageSpaceId);
    expect(capabilities).toMatchObject({
      space: null,
      canWrite: false,
      canManage: false,
    });
    expect(session.getCurrentSpace()).toBeNull();
    expect(session.isSpaceRoleReadOnly()).toBe(true);
    expect(() => session.assertSpaceWritable()).toThrow("spaces.readOnly");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps organization capabilities consistent with the authoritative role", async () => {
    const session = await coldBoot("org-a");
    for (const role of ["viewer", "editor", "owner"] as const) {
      const response = {
        spaces: [
          { id: "org-a", kind: "organization" as const, name: "Team", role },
        ],
        invitations: [],
      };
      session.setCurrentSpaces(actor.id, response);
      const capabilities = resolveSpaceCapabilities(
        actor,
        session.pageSpaceId,
        response.spaces,
      );
      expect(session.getCurrentSpace()).toEqual(capabilities.space);
      expect(session.isSpaceRoleReadOnly()).toBe(!capabilities.canWrite);
      expect(session.canResumeSpaceSync(actor.id, "org-a", response)).toBe(
        role !== "viewer",
      );
    }
  });

  it("does not resume paused synchronization from personal inference alone", async () => {
    const session = await coldBoot();
    expect(
      session.canResumeSpaceSync(actor.id, actor.id, {
        spaces: [],
        invitations: [],
      }),
    ).toBe(false);
    expect(
      session.canResumeSpaceSync(actor.id, actor.id, {
        spaces: [session.getCurrentSpace()!],
        invitations: [],
      }),
    ).toBe(true);
  });

  it("rejects stale metadata and resume attempts across actor or space changes", async () => {
    const session = await coldBoot("org-a");
    const response = {
      spaces: [
        {
          id: "org-a",
          kind: "organization" as const,
          name: "Team",
          role: "editor" as const,
        },
      ],
      invitations: [],
    };
    session.setCurrentSpaces("person-b", response);
    expect(session.getCurrentSpace()).toBeNull();
    expect(session.canResumeSpaceSync("person-b", "org-a", response)).toBe(
      false,
    );
    expect(session.canResumeSpaceSync(actor.id, "org-b", response)).toBe(false);
    expect(
      session.canResumeSpaceSync(actor.id, "org-a", {
        spaces: [],
        invitations: [],
      }),
    ).toBe(false);
    session.setCurrentSpaces(actor.id, response);
    session.setSpaceTransitioning(true);
    expect(session.isSpaceReadOnly()).toBe(true);
    expect(session.canResumeSpaceSync(actor.id, "org-a", response)).toBe(false);
  });

  it("requires an actual actor before inferring personal ownership", async () => {
    const session = await coldBoot(null, false);
    expect(resolveSpaceCapabilities(null, null).canWrite).toBe(false);
    expect(session.isSpaceRoleReadOnly()).toBe(true);
    expect(session.pinSpaceActor(actor.id)).toBe(true);
    expect(session.isSpaceRoleReadOnly()).toBe(false);
  });
});
