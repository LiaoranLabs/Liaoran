import { translate } from "@liaoran/shared";
import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import * as schema from "../src/db/schema/tenant";
import { ensureLoginProvisioned, provisionUser } from "../src/lib/provision";

import { getTenantDb, runEntityWrite, type TenantDb } from "../src/db";
import { listAgents } from "../src/services/agent";
import { createComment } from "../src/services/comment";
import {
  resetOnboardingTasks,
  seedOnboardingTasks,
} from "../src/services/onboarding";
import { createTask, deleteTask, updateTask } from "../src/services/task";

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

describe("onboarding task reset", () => {
  it("restores edited, completed and deleted onboarding tasks and keeps their history", async () => {
    const db = await createFreshTenantDb();
    await seedOnboardingTasks(db, "en");
    const [liaoran] = await listAgents(db, { persona: "liaoran" });
    const seeded = await db.select().from(schema.tasks);
    const duty = seeded.find((task) => task.assigneeId === liaoran!.id)!;
    const guide = seeded.find((task) => task.id !== duty.id)!;
    await updateTask(db, duty.id, {
      description: "Old instructions",
      status: "someday",
      recurrence: null,
    });
    await updateTask(db, guide.id, { status: "done" });
    await deleteTask(db, guide.id);
    await deleteTask(db, guide.id);
    expect(
      (await db.select().from(schema.tasks)).find((t) => t.id === guide.id)
        ?.deletedAt,
    ).not.toBeNull();
    await createComment(db, {
      taskId: duty.id,
      userId: liaoran!.id,
      text: "Earlier run note",
    });
    await runEntityWrite(db, {
      entity: "tasks",
      statement: (tx) =>
        tx
          .update(schema.tasks)
          .set({
            orderNums: JSON.stringify({ next: 3 }),
            attachments: JSON.stringify([{ name: "old.md" }]),
            agentLastRunId: "run-old",
            agentLastTouchedAt: new Date().toISOString(),
          })
          .where(eq(schema.tasks.id, duty.id))
          .returning({ id: schema.tasks.id }),
    });

    await resetOnboardingTasks(db, "zh-CN");

    const tasks = await db.select().from(schema.tasks);
    const restoredDuty = tasks.find((task) => task.id === duty.id)!;
    const restoredGuide = tasks.find((task) => task.id === guide.id)!;
    expect(tasks).toHaveLength(2);
    expect(restoredDuty).toMatchObject({
      title: translate("zh-CN", "onboarding.task.duty.title"),
      description: translate("zh-CN", "onboarding.task.duty.description"),
      status: "next",
      assigneeId: liaoran!.id,
      deletedAt: null,
      orderNums: null,
      attachments: null,
      agentLastRunId: null,
      agentLastTouchedAt: null,
    });
    expect(JSON.parse(restoredDuty.recurrence ?? "null")).toMatchObject({
      rule: "interval",
      intervalMinutes: 60,
    });
    expect(new Date(restoredDuty.dueDate!).getTime()).toBeGreaterThan(
      Date.now(),
    );
    expect(restoredGuide).toMatchObject({
      status: "inbox",
      deletedAt: null,
      completedAt: null,
      archivedAt: null,
    });
    expect(
      parseChecklist(restoredGuide.checklist).every(
        (step) => !step.isCompleted,
      ),
    ).toBe(true);
    expect(await db.select().from(schema.comments)).toHaveLength(1);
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
      expect(duty?.description).not.toContain("<!-- liaoran:");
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
