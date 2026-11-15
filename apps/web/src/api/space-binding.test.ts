import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/stores/ui", () => ({
  useUiStore: { getState: () => ({ locale: "en" }) },
}));
vi.mock("@/lib/access-session", () => ({
  getAccessSession: vi.fn(),
}));

async function bootTeam(member: boolean) {
  vi.resetModules();
  const storage = (values: Record<string, string>) => ({
    getItem: (key: string) => values[key] ?? null,
  });
  vi.stubGlobal("window", {
    localStorage: storage({
      "liaoran:session-cache": JSON.stringify({ userId: "person-a" }),
    }),
  });
  vi.stubGlobal("sessionStorage", storage({ "liaoran:active-space:person-a": "org-a" }));
  const fetch = vi.fn().mockImplementation(() => Promise.resolve(Response.json({ ok: true })));
  vi.stubGlobal("fetch", fetch);
  const session = await import("@/lib/space-session");
  session.setCurrentSpaces("person-a", {
    spaces: member
      ? [{ id: "org-a", kind: "organization", name: "Team", role: "editor" }]
      : [{ id: "person-a", kind: "personal", name: "Alice", role: "owner" }],
    invitations: member
      ? []
      : [{
          id: "pending",
          organizationId: "org-a",
          organizationName: "Team",
          email: "alice@example.com",
          role: "editor",
          expiresAt: "2099-01-01T00:00:00.000Z",
        }],
  });
  return { ...(await import("./client")), fetch, session };
}

afterEach(() => vi.unstubAllGlobals());

describe("actor and team request binding", () => {
  it("blocks pending-only Team task and file writes without making a request", async () => {
    const { api, fetch, session } = await bootTeam(false);
    expect(session.getCurrentSpace()).toBeNull();
    expect(() => session.assertSpaceWritable()).toThrow();
    await expect(api.post("/sync/mutate", { type: "task.create" })).rejects.toMatchObject({ status: 403 });
    await expect(api.patch("/workspace/file", { path: "team.txt", content: "blocked" })).rejects.toMatchObject({ status: 403 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("binds accepted Team task and file writes to the Team while invitation actions stay on the actor", async () => {
    const { api, personalApi, scopedHeaders, scopedUrl, fetch } = await bootTeam(true);
    await api.post("/sync/mutate", { type: "task.create" });
    await api.patch("/workspace/file", { path: "team.txt", content: "saved" });
    await personalApi.post("/organization-invitations/pending/accept");
    const headers = fetch.mock.calls.map(([, init]) => new Headers(init.headers));
    expect(headers[0]?.get("X-Liaoran-Space")).toBe("org-a");
    expect(headers[1]?.get("X-Liaoran-Space")).toBe("org-a");
    expect(headers[2]?.has("X-Liaoran-Space")).toBe(false);
    expect(scopedHeaders()).toEqual({ "X-Liaoran-Space": "org-a" });
    expect(scopedUrl("/api/workspace/file?path=team.txt")).toBe(
      "/api/workspace/file?path=team.txt&spaceId=org-a",
    );
  });
});
