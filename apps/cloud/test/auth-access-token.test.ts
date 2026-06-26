import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import {
  ACCESS_TOKEN_COOKIE_NAME,
  signAccessToken,
} from "../src/lib/access-token";
import { getAuthedUser } from "../src/lib/auth";

it("resolves the authenticated user from an access JWT cookie", async () => {
  const token = await signAccessToken(env, {
    userId: "user-1",
    email: "user@test.local",
    name: "User One",
    databaseId: "database-1",
    sessionId: "session-1",
  });
  const user = await getAuthedUser(
    env,
    new Headers({
      Cookie: `${ACCESS_TOKEN_COOKIE_NAME}=${token}`,
    }),
  );

  expect(user).toEqual({
    id: "user-1",
    email: "user@test.local",
    name: "User One",
  });
});

it("rejects Better Auth session bearer tokens on business auth", async () => {
  await expect(
    getAuthedUser(
      env,
      new Headers({
        Authorization: "Bearer better-auth-session-token",
      }),
    ),
  ).rejects.toThrow(/authentication required/i);
});
