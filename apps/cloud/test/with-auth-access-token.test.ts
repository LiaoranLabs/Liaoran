import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import * as schema from "../src/db/user/schema";
import {
  ACCESS_TOKEN_COOKIE_NAME,
  signAccessToken,
} from "../src/lib/access-token";
import { getD1Manager } from "../src/lib/d1-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDbByDatabaseId } from "../src/lib/user-db";
import { withAuthedUserDb } from "../src/lib/with-auth";

describe("withAuthedUserDb access token routing", () => {
  it("opens the user DB named by a trusted access token without a control mapping for the token subject", async () => {
    const d1 = getD1Manager(env);
    const provisioned = await provisionUser(env.liaoran_control, d1, {
      userId: crypto.randomUUID(),
      email: "owner@test.local",
      name: "Owner",
    });
    const tokenUserId = crypto.randomUUID();
    const token = await signAccessToken(env, {
      userId: tokenUserId,
      databaseId: provisioned.databaseId,
      sessionId: "session-1",
    });
    const agentTaskId = crypto.randomUUID();

    const response = await withAuthedUserDb(
      {
        env,
        req: {
          raw: new Request("https://example.test/api/tasks", {
            headers: {
              Cookie: `${ACCESS_TOKEN_COOKIE_NAME}=${token}`,
            },
          }),
        },
        json: (body: unknown, status = 200) =>
          new Response(JSON.stringify(body), { status }),
      } as never,
      async (user, db) => {
        expect(user.id).toBe(tokenUserId);
        await db.insert(schema.agentTasks).values({
          id: agentTaskId,
          agentId: crypto.randomUUID(),
          taskId: null,
          kind: "agent-chat",
          status: "completed",
        });
        return new Response("ok");
      },
    );

    expect(response.status).toBe(200);
    const targetDb = await getUserDbByDatabaseId(d1, provisioned.databaseId);
    const rows = await targetDb.select().from(schema.agentTasks);
    expect(rows.map((row) => row.id)).toContain(agentTaskId);
  });
});
