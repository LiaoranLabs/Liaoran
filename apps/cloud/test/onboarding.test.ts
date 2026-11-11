import { translate } from "@liaoran/shared";
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import * as schema from "../src/db/schema/tenant";
import { ensureLoginProvisioned, provisionUser } from "../src/lib/provision";

import { getTenantDb, type TenantDb } from "../src/db";
import { listAgents } from "../src/services/agent";
import { createComment } from "../src/services/comment";
import {
  getOnboardingTaskSource,
  getWorkLoopStatus,
  seedOnboardingTasks,
  syncWorkLoopTask,
} from "../src/services/onboarding";
import { createTask, updateTask } from "../src/services/task";

async function createFreshTenantDb(): Promise<TenantDb> {
  const userId = crypto.randomUUID();
  const userData = env;
  await provisionUser(userData, {
    userId,
    email: `${userId}@test.local`,
    name: `Onboarding ${userId.slice(0, 8)}`,
  });
  return getTenantDb(userId, userData);
}

function parseChecklist(raw: string | null) {
  return JSON.parse(raw ?? "null") as Array<{
    id: string;
    title: string;
    isCompleted: boolean;
  }>;
}

describe("onboarding task sources", () => {
  it("reads current source content without changing either task or its history", async () => {
    const db = await createFreshTenantDb();
    await seedOnboardingTasks(db, "en");
    const [liaoran] = await listAgents(db, { persona: "liaoran" });
    const seeded = await db.select().from(schema.tasks);
    const duty = seeded.find((task) => task.assigneeId === liaoran!.id)!;
    const guide = seeded.find((task) => task.id !== duty.id)!;
    await updateTask(db, duty.id, {
      title: "My assistant",
      description: "My instructions",
      status: "someday",
      recurrence: null,
      assigneeId: null,
    });
    await updateTask(db, guide.id, { status: "done" });
    await createComment(db, {
      taskId: duty.id,
      userId: liaoran!.id,
      text: "Earlier run note",
    });
    const before = await db.select().from(schema.tasks);

    expect(await getOnboardingTaskSource(db, duty.id, "zh-CN")).toEqual({
      title: translate("zh-CN", "onboarding.task.duty.title"),
      description: translate("zh-CN", "onboarding.task.duty.description"),
      checklist: null,
      trigger: { event: "task.created", enabled: true },
      dueDate: null,
      time: null,
      timezone: null,
      recurrence: null,
    });
    const source = await getOnboardingTaskSource(db, guide.id, "en");
    expect(source?.title).toBe(translate("en", "onboarding.task.guide.title"));
    expect(source?.checklist).toEqual(parseChecklist(guide.checklist));
    expect(await db.select().from(schema.tasks)).toEqual(before);
    expect(await db.select().from(schema.comments)).toHaveLength(1);
  });

  it("does not infer a source from the title, instructions or assignee", async () => {
    const db = await createFreshTenantDb();
    await seedOnboardingTasks(db, "en");
    const [liaoran] = await listAgents(db, { persona: "liaoran" });
    const copied = await createTask(db, {
      title: translate("en", "onboarding.task.duty.title"),
      description: translate("en", "onboarding.task.duty.description"),
      assigneeId: liaoran!.id,
    });
    expect(await getOnboardingTaskSource(db, copied.id, "en")).toBeNull();
  });

  it("does not expose another tenant's onboarding source", async () => {
    const firstDb = await createFreshTenantDb();
    await seedOnboardingTasks(firstDb, "en");
    const secondDb = await createFreshTenantDb();
    const tasks = await firstDb.select().from(schema.tasks);
    for (const task of tasks) {
      expect(await getOnboardingTaskSource(secondDb, task.id, "en")).toBeNull();
    }
  });
});

describe("work loop task sync", () => {
  it("upgrades a legacy recurring work loop to the current source without touching its status", async () => {
    const db = await createFreshTenantDb();
    await seedOnboardingTasks(db, "en");
    const [liaoran] = await listAgents(db, { persona: "liaoran" });
    const [duty] = (await db.select().from(schema.tasks)).filter(
      (task) => task.assigneeId === liaoran!.id,
    );
    await updateTask(db, duty!.id, {
      trigger: null,
      description: "Legacy hourly instructions",
      dueDate: new Date(Date.now() + 60_000),
      recurrence: { rule: "interval", intervalMinutes: 60, strategy: "fluid" },
      status: "someday",
    });

    expect(await getWorkLoopStatus(db, "zh-CN")).toEqual({ status: "outdated" });
    expect(await syncWorkLoopTask(db, "zh-CN")).toEqual({ status: "current" });
    expect(await getWorkLoopStatus(db, "zh-CN")).toEqual({ status: "current" });

    const [synced] = (await db.select().from(schema.tasks)).filter(
      (task) => task.id === duty!.id,
    );
    expect(synced).toMatchObject({
      title: translate("zh-CN", "onboarding.task.duty.title"),
      description: translate("zh-CN", "onboarding.task.duty.description"),
      status: "someday",
      dueDate: null,
      recurrence: null,
      alarmEnabled: 0,
    });
    expect(JSON.parse(synced!.trigger ?? "null")).toEqual({
      event: "task.created",
      enabled: true,
    });
  });

  it("reports a missing work loop without writing anything", async () => {
    const db = await createFreshTenantDb();
    expect(await syncWorkLoopTask(db, "en")).toEqual({ status: "missing" });
    expect(await db.select().from(schema.tasks)).toEqual([]);
  });
});

describe("onboarding task seeder", () => {
  it("repairs a login whose Liaoran agent was seeded before onboarding tasks", async () => {
    const userId = crypto.randomUUID();
    const email = `${userId}@test.local`;
    const userData = env;

    // Non-interactive provisioning intentionally seeds agents but not
    // onboarding tasks, matching a partially provisioned account whose
    // task transaction failed after the Liaoran seed succeeded.
    await provisionUser(userData, {
      userId,
      email,
      name: "Onboarding Retry",
    });
    const db = await getTenantDb(userId, userData);
    const [seededLiaoran] = await listAgents(db, { persona: "liaoran" });
    expect(seededLiaoran).toBeDefined();
    expect(await db.select().from(schema.tasks)).toHaveLength(0);

    await ensureLoginProvisioned(userData, {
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
      const db = await createFreshTenantDb();
      await expect(seedOnboardingTasks(db, locale)).resolves.toEqual({
        created: true,
      });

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
        dueDate: null,
        time: null,
        timezone: null,
        alarmEnabled: 0,
        recurrence: null,
      });
      expect(duty?.title.trim()).not.toBe("");
      expect(duty?.description).toContain("task_view");
      expect(duty?.description).not.toContain("task_changes");
      expect(duty?.description).not.toContain("<!-- liaoran:");
      expect(JSON.parse(duty?.trigger ?? "null")).toEqual({
        event: "task.created",
        enabled: true,
      });
    },
  );

  it("is idempotent and does not localize an already-seeded store again", async () => {
    const db = await createFreshTenantDb();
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
    const db = await createFreshTenantDb();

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
    const db = await createFreshTenantDb();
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
