import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import { UserWorkspace } from "../src/agent/user-workspace";

type ShareRevisionInternals = {
  invalidateShareRevisions(
    path: string,
    includeDescendants: boolean,
  ): void;
};

function createSubject(state: DurableObjectState): UserWorkspace {
  const subject = Object.create(UserWorkspace.prototype) as UserWorkspace;
  Object.defineProperties(subject, {
    ctx: { value: state },
  });
  return subject;
}

function revisionRows(state: DurableObjectState): Array<{
  path: string;
  revision: string;
}> {
  return state.storage.sql
    .exec<{ path: string; revision: string }>(
      `SELECT path, revision
       FROM workspace_file_share_revisions
       ORDER BY path`,
    )
    .toArray();
}

describe("UserWorkspace share revisions", () => {
  it("invalidates descendants of an emoji directory without touching a similar sibling", async () => {
    const storage = env.UserData.get(
      env.UserData.idFromName(`workspace-revisions-${crypto.randomUUID()}`),
    );

    await runInDurableObject(storage, async (_instance, state) => {
      state.storage.sql.exec(
        `CREATE TABLE workspace_file_share_revisions (
          path TEXT PRIMARY KEY NOT NULL,
          revision TEXT NOT NULL
        )`,
      );
      state.storage.sql.exec(
        `INSERT INTO workspace_file_share_revisions (path, revision)
         VALUES (?, ?), (?, ?), (?, ?)`,
        "/📁/nested/report.pdf",
        "descendant-revision",
        "/📁",
        "directory-revision",
        "/📁-archive/report.pdf",
        "sibling-revision",
      );

      const subject = createSubject(state);
      (
        subject as unknown as ShareRevisionInternals
      ).invalidateShareRevisions("/📁", true);

      expect(revisionRows(state)).toEqual([
        {
          path: "/📁-archive/report.pdf",
          revision: "sibling-revision",
        },
      ]);
    });
  });
});
