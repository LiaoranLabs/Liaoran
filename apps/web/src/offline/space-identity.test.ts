import { describe, expect, it } from "vitest";
import { localSpaceDatabaseName } from "./space-identity";

describe("space database identity", () => {
  it("keeps the existing personal database path", () => {
    expect(localSpaceDatabaseName("user-a", null)).toBe(
      "liaoran-local-db-user-a-v1.sqlite3",
    );
  });

  it("isolates two members of one organization and two organizations of one member", () => {
    const keys = [
      localSpaceDatabaseName("user-a", "org-a"),
      localSpaceDatabaseName("user-b", "org-a"),
      localSpaceDatabaseName("user-a", "org-b"),
      localSpaceDatabaseName("user-a", null),
      localSpaceDatabaseName("user-a:space:org-a", null),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });
});
