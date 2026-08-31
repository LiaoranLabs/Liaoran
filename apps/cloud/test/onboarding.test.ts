import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import * as schema from "../src/db/user/schema";
import { ensureLoginProvisioned, provisionUser } from "../src/lib/provision";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { getUserDb, type UserDb } from "../src/lib/user-db";
import { listAgents } from "../src/services/agent";
import { seedOnboardingTasks } from "../src/services/onboarding";
import { createTask } from "../src/services/task";

async function createFreshUserDb(): Promise<UserDb> {
  const userId = crypto.randomUUID();
  const userData = getUserDataManager(env);
  await provisionUser(env.liaoran_control, userData, {
    userId,
    email: `${userId}@test.local`,
    name: `Onboarding ${userId.slice(0, 8)}`,
  });
  return getUserDb(userId, userData);
}

function parseChecklist(raw: string | null) {
  return JSON.parse(raw ?? "null") as Array<{
    id: string;
    title: string;
    isCompleted: boolean;
  }>;
}

describe("onboarding task seeder", () => {
  it("repairs a login whose Liaoran agent was seeded before onboarding tasks", async () => {
    const userId = crypto.randomUUID();
    const email = `${userId}@test.local`;
    const userData = getUserDataManager(env);

    // Non-interactive provisioning intentionally seeds agents but not
    // onboarding tasks, matching a partially provisioned account whose
    // task transaction failed after the Liaoran seed succeeded.
    await provisionUser(env.liaoran_control, userData, {
      userId,
      email,
      name: "Onboarding Retry",
    });
    const db = await getUserDb(userId, userData);
    const [seededLiaoran] = await listAgents(db, { persona: "liaoran" });
    expect(seededLiaoran).toBeDefined();
    expect(await db.select().from(schema.tasks)).toHaveLength(0);

    await ensureLoginProvisioned(env.liaoran_control, userData, {
      userId,
      email,
      name: "Onboarding Retry",
      onboardingLocale: "en",
    });

    const agents = await listAgents(db, { persona: "liaoran" });
    expect(agents).toHaveLength(1);
    expect(agents[0]?.id).toBe(seededLiaoran?.id);
    expect(await db.select().from(schema.tasks)).toHaveLength(2);
  });

  it.each([
    { locale: "en" as const, reviewCopy: /review/i },
    { locale: "zh-CN" as const, reviewCopy: /复核/ },
  ])(
    "seeds a fresh $locale store with localized real tasks",
    async ({ locale, reviewCopy }) => {
      const db = await createFreshUserDb();
      const startedAt = Date.now();

      await expect(seedOnboardingTasks(db, locale)).resolves.toEqual({
        created: true,
      });

      const finishedAt = Date.now();
      const tasks = await db.select().from(schema.tasks);
      const [liaoran] = await listAgents(db, { persona: "liaoran" });

      expect(liaoran).toBeDefined();
      expect(tasks).toHaveLength(2);

      const duty = tasks.find((task) => task.assigneeId === liaoran?.id);
      const guide = tasks.find((task) => task.id !== duty?.id);

      expect(duty).toBeDefined();
      expect(guide).toBeDefined();
      expect(guide).toMatchObject({
        status: "inbox",
        kind: "user",
        assigneeId: null,
        dueDate: null,
        recurrence: null,
      });
      expect(guide?.title.trim()).not.toBe("");
      expect(guide?.description).toMatch(reviewCopy);

      const checklist = parseChecklist(guide?.checklist ?? null);
      expect(checklist).toHaveLength(4);
      expect(checklist).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            title: expect.stringContaining(duty?.title ?? "__missing__"),
            isCompleted: false,
          }),
        ]),
      );
      expect(checklist.every((item) => item.id && item.title)).toBe(true);
      expect(checklist.map((item) => item.title).join(" ")).not.toContain(
        "{dutyTitle}",
      );

      expect(duty).toMatchObject({
        status: "next",
        kind: "user",
        assigneeId: liaoran?.id,
      });
      expect(duty?.title.trim()).not.toBe("");
      expect(duty?.description).toContain("task_changes");
      expect(duty?.description).toContain(
        `<!-- liaoran:response-language=${locale} -->`,
      );
      expect(duty?.description).toContain(
        "<!-- liaoran:automation-mode=task-assistant -->",
      );
      expect(JSON.parse(duty?.recurrence ?? "null")).toEqual({
        rule: "interval",
        intervalMinutes: 60,
        strategy: "fluid",
      });

      const dueAt = new Date(duty?.dueDate ?? "invalid").getTime();
      expect(dueAt).toBeGreaterThan(startedAt);
      expect(dueAt).toBeLessThanOrEqual(finishedAt + 15 * 60 * 1000);
    },
  );

  it("is idempotent and does not localize an already-seeded store again", async () => {
    const db = await createFreshUserDb();
    await expect(seedOnboardingTasks(db, "en")).resolves.toEqual({
      created: true,
    });
    const before = (await db.select().from(schema.tasks))
      .map(({ id, title, description }) => ({ id, title, description }))
      .sort((a, b) => a.id.localeCompare(b.id));

    await expect(seedOnboardingTasks(db, "zh-CN")).resolves.toEqual({
      created: false,
    });

    const after = (await db.select().from(schema.tasks))
      .map(({ id, title, description }) => ({ id, title, description }))
      .sort((a, b) => a.id.localeCompare(b.id));
    expect(after).toEqual(before);
  });

  it("converges concurrent seed attempts on one stable task pair", async () => {
    const db = await createFreshUserDb();

    const results = await Promise.all([
      seedOnboardingTasks(db, "en"),
      seedOnboardingTasks(db, "zh-CN"),
    ]);

    expect(results.map((result) => result.created).sort()).toEqual([
      false,
      true,
    ]);
    const tasks = await db.select().from(schema.tasks);
    expect(tasks).toHaveLength(2);
    expect(new Set(tasks.map((task) => task.id)).size).toBe(2);
  });

  it("does not inject onboarding tasks into a non-empty store", async () => {
    const db = await createFreshUserDb();
    const existing = await createTask(db, { title: "Keep my real task" });

    await expect(seedOnboardingTasks(db, "en")).resolves.toEqual({
      created: false,
    });

    const tasks = await db.select().from(schema.tasks);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      id: existing.id,
      title: "Keep my real task",
    });
  });
});
