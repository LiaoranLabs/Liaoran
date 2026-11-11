import { translate } from "@liaoran/shared";
import {
  createExecutionContext,
  env,
  waitOnExecutionContext,
} from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { getTenantDb } from "../src/db";
import * as schema from "../src/db/schema/tenant";
import { signAccessToken } from "../src/lib/access-token";
import { provisionUser } from "../src/lib/provision";
import { createTask, deleteTask } from "../src/services/task";
import { setUserLanguagePreference } from "../src/services/user-language-preference";
import { app } from "../src/worker";

async function fixture() {
  const userId = crypto.randomUUID();
  await provisionUser(env, {
    userId,
    email: `${userId}@test.local`,
    name: "Task source test",
    onboardingLocale: "en",
  });
  const db = await getTenantDb(userId, env);
  const tasks = await db.select().from(schema.tasks);
  const duty = tasks.find((task) => task.assigneeId)!;
  const token = await signAccessToken(env, {
    userId,
    sessionId: "source-test",
  });
  return {
    db,
    duty,
    async fetch(taskId: string, locale?: string) {
      const ctx = createExecutionContext();
      const headers = new Headers({ authorization: `Bearer ${token}` });
      if (locale) headers.set("x-liaoran-locale", locale);
      const response = await app.request(
        `/api/tasks/${taskId}/source`,
        { headers },
        env,
        ctx,
      );
      await waitOnExecutionContext(ctx);
      return response;
    },
  };
}

describe("task source route", () => {
  it("returns only current source content in the requested language", async () => {
    const f = await fixture();
    await setUserLanguagePreference(f.db, "en");
    const response = await f.fetch(f.duty.id, "zh-CN");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      source: {
        title: translate("zh-CN", "onboarding.task.duty.title"),
        description: translate("zh-CN", "onboarding.task.duty.description"),
        checklist: null,
        trigger: { event: "task.created", enabled: true },
        dueDate: null,
        time: null,
        timezone: null,
        recurrence: null,
      },
    });
    await setUserLanguagePreference(f.db, "zh-CN");
    expect(await (await f.fetch(f.duty.id)).json()).toEqual({
      source: {
        title: translate("zh-CN", "onboarding.task.duty.title"),
        description: translate("zh-CN", "onboarding.task.duty.description"),
        checklist: null,
        trigger: { event: "task.created", enabled: true },
        dueDate: null,
        time: null,
        timezone: null,
        recurrence: null,
      },
    });
  });

  it("has no source for ordinary tasks and hides missing, deleted and foreign tasks", async () => {
    const f = await fixture();
    const ordinary = await createTask(f.db, { title: "Ordinary task" });
    expect(await (await f.fetch(ordinary.id)).json()).toEqual({ source: null });
    expect((await f.fetch(crypto.randomUUID())).status).toBe(404);
    const other = await fixture();
    expect((await other.fetch(f.duty.id)).status).toBe(404);
    await deleteTask(f.db, f.duty.id);
    await deleteTask(f.db, f.duty.id);
    expect((await f.fetch(f.duty.id)).status).toBe(404);
  });

  it("requires authentication and removes the old bulk reset route", async () => {
    const source = await app.request("/api/tasks/task-id/source", {}, env);
    expect(source.status).toBe(401);
    const reset = await app.request(
      "/api/users/me/onboarding/reset",
      { method: "POST" },
      env,
    );
    expect(reset.status).toBe(404);
  });
});
