import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import * as schema from "../src/db/user/schema";
import {
  ACCESS_TOKEN_COOKIE_NAME,
  signAccessToken,
} from "../src/lib/access-token";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDbByUserDataId } from "../src/lib/user-db";
import { withAuthedUserDb } from "../src/lib/with-auth";

describe("withAuthedUserDb access token routing", () => {
  it("opens UserData by token subject", async () => {
    const userData = getUserDataManager(env);
    const otherUserId = crypto.randomUUID();
    await provisionUser(env.liaoran_control, userData, {
      userId: otherUserId,
      email: "owner@test.local",
      name: "Owner",
    });
    const tokenUserId = crypto.randomUUID();
    const token = await signAccessToken(env, {
      userId: tokenUserId,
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
    const targetDb = await getUserDbByUserDataId(userData, tokenUserId);
    const rows = await targetDb.select().from(schema.agentTasks);
    expect(rows.map((row) => row.id)).toContain(agentTaskId);

    const staleDb = await getUserDbByUserDataId(userData, otherUserId);
    const staleRows = await staleDb.select().from(schema.agentTasks);
    expect(staleRows.map((row) => row.id)).not.toContain(agentTaskId);
  });
});
