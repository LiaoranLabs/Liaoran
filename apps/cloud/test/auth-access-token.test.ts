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
    email: "",
    name: "",
  });
});
