import assert from "node:assert/strict";
import test from "node:test";
import {
  getOAuthAccessToken,
  oauthCredentialsExist,
  writeOAuthCredentials,
} from "../src/services/oauth-store";

function createPreferenceDb() {
  const rows = new Map<string, string>();
  return {
    select() {
      return {
        from() {
          return {
            where() {
              return {
                async limit() {
                  const value = rows.values().next().value;
                  return value ? [{ value }] : [];
                },
              };
            },
          };
        },
      };
    },
    insert() {
      return {
        values(row: { key: string; value: string }) {
          return {
            async onConflictDoUpdate() {
              rows.set(row.key, row.value);
            },
          };
        },
      };
    },
  };
}

test("reads an unexpired OAuth access token from user preferences", async () => {
  const db = createPreferenceDb();

  await writeOAuthCredentials(db, "github-copilot", {
    access: "access-token",
    refresh: "refresh-token",
    expires: Date.now() + 120_000,
    accountId: "acct",
  });

  assert.equal(await oauthCredentialsExist(db, "github-copilot"), true);
  assert.equal(await getOAuthAccessToken(db, "github-copilot"), "access-token");
});
