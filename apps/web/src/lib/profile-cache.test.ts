import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyProfileName, profileDataAfterRename } from "./profile-cache";
import { readCachedSession, writeCachedSession } from "./session-cache";

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  });
});

describe("profile name cache updates", () => {
  it("updates only matching people and leaves organization names and account fields intact", () => {
    const self = {
      id: "person-a",
      name: "Alice",
      email: "alice@example.com",
      image: "avatar.png",
      isAdmin: true,
    };
    const other = { id: "person-b", name: "Bob" };
    const bot = { id: "person-a", name: "Protected bot", botConfig: {} };
    expect(
      profileDataAfterRename([self, bot], ["agents"], "person-a", "Alicia"),
    ).toEqual([{ ...self, name: "Alicia" }, bot]);
    expect(
      profileDataAfterRename(
        [self, other],
        ["users", "task-owners", "org"],
        "person-a",
        "Alicia",
      ),
    ).toEqual([{ ...self, name: "Alicia" }, other]);
    expect(
      profileDataAfterRename(
        {
          members: [{ userId: "person-a", name: "Alice", role: "viewer" }],
          organization: { id: "org", name: "Team" },
        },
        ["organization", "org"],
        "person-a",
        "Alicia",
      ),
    ).toEqual({
      members: [{ userId: "person-a", name: "Alicia", role: "viewer" }],
      organization: { id: "org", name: "Team" },
    });
    expect(
      profileDataAfterRename(
        {
          spaces: [
            { id: "person-a", kind: "personal", name: "Alice" },
            { id: "org", kind: "organization", name: "Team" },
          ],
        },
        ["spaces", "person-a"],
        "person-a",
        "Alicia",
      ),
    ).toEqual({
      spaces: [
        { id: "person-a", kind: "personal", name: "Alicia" },
        { id: "org", kind: "organization", name: "Team" },
      ],
    });
    expect(
      profileDataAfterRename(
        { title: "Alice", name: "Alice" },
        ["tasks"],
        "person-a",
        "Alicia",
      ),
    ).toEqual({ title: "Alice", name: "Alice" });
  });

  it("updates the actual session, persistent fallback, and every cached human roster immediately", async () => {
    const client = new QueryClient();
    const session = {
      user: {
        id: "person-a",
        name: "Alice",
        email: "alice@example.com",
        admin: true,
      },
    };
    client.setQueryData(["access-session"], { session, expiresAt: 1234 });
    client.setQueryData(["users", "me"], {
      ...session.user,
      image: "avatar.png",
    });
    client.setQueryData(
      ["agents", { includeHumans: true }],
      [session.user, { id: "bot", name: "Liaoran" }],
    );
    writeCachedSession({
      userId: "person-a",
      name: "Alice",
      email: "alice@example.com",
      admin: true,
    });

    expect(
      await applyProfileName(
        client,
        { id: "person-a", name: "新名字" },
        () => true,
      ),
    ).toBe(true);
    expect(client.getQueryData(["access-session"])).toEqual({
      session: { user: { ...session.user, name: "新名字" } },
      expiresAt: 1234,
    });
    expect(client.getQueryData(["users", "me"])).toEqual({
      ...session.user,
      name: "新名字",
      image: "avatar.png",
    });
    expect(client.getQueryData(["agents", { includeHumans: true }])).toEqual([
      { ...session.user, name: "新名字" },
      { id: "bot", name: "Liaoran" },
    ]);
    expect(readCachedSession()).toMatchObject({
      userId: "person-a",
      name: "新名字",
      email: "alice@example.com",
      admin: true,
    });
  });

  it("does not write after the account changes during cancellation", async () => {
    const client = new QueryClient();
    const session = {
      session: { user: { id: "person-b", name: "Bob" } },
      expiresAt: 1234,
    };
    client.setQueryData(["access-session"], session);
    writeCachedSession({ userId: "person-b", name: "Bob" });
    let current = true;
    vi.spyOn(client, "cancelQueries").mockImplementation(async () => {
      current = false;
    });
    expect(
      await applyProfileName(
        client,
        { id: "person-a", name: "Alicia" },
        () => current,
      ),
    ).toBe(false);
    expect(client.getQueryData(["access-session"])).toEqual(session);
    expect(readCachedSession()).toMatchObject({
      userId: "person-b",
      name: "Bob",
    });
  });

  it("cancels a stale roster request before applying the saved name", async () => {
    const client = new QueryClient();
    const key = ["users", "task-owners", "org"];
    client.setQueryData(key, [{ id: "person-a", name: "Alice" }]);
    let resolveStale!: (value: Array<{ id: string; name: string }>) => void;
    const pending = client
      .fetchQuery({
        queryKey: key,
        staleTime: 0,
        queryFn: () =>
          new Promise<Array<{ id: string; name: string }>>((resolve) => {
            resolveStale = resolve;
          }),
      })
      .catch(() => undefined);
    await applyProfileName(
      client,
      { id: "person-a", name: "Alicia" },
      () => true,
    );
    resolveStale([{ id: "person-a", name: "Alice" }]);
    await pending;
    expect(client.getQueryData(key)).toEqual([
      { id: "person-a", name: "Alicia" },
    ]);
  });
});
