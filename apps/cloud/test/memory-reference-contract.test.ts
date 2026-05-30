import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import * as schema from "../src/db/user/schema";
import { getD1Manager } from "../src/lib/d1-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDb } from "../src/lib/user-db";
import {
  MEMORY_LABEL,
  MEMORY_SECTION_TITLE,
  formatMemoryReferences,
  recallMemoryReferences,
  saveMemoryReference,
} from "../src/services/memory-reference";
import {
  buildAgentMemoryExtractionPrompt,
  saveAgentRunMemoryReferences,
} from "../src/services/agent-memory-extractor";
import { listLabelsForTask } from "../src/services/label";

async function makeDb() {
  const userId = crypto.randomUUID();
  const d1 = getD1Manager(env);
  await provisionUser(env.liaoran_control, d1, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });
  return getUserDb(userId, env.liaoran_control, d1);
}

describe("memory reference tasks", () => {
  it("stores memory as one reference task in a project memory section", async () => {
    const db = await makeDb();
    const projectId = crypto.randomUUID();
    await db.insert(schema.projects).values({
      id: projectId,
      name: "Memory Project",
      status: "active",
    });

    const first = await saveMemoryReference(db, {
      projectId,
      topic: "project:liaoran:workflow:agent-tools",
      kind: "workflow",
      title: "Agent tool workflow",
      content: "Cloud only exposes tools that have runtime implementations.",
      agentId: "agent-1",
      agentTaskId: "run-1",
    });

    expect(first.created).toBe(true);
    expect(first.sectionCreated).toBe(true);
    expect(first.section.title).toBe(MEMORY_SECTION_TITLE);
    expect(first.task?.status).toBe("reference");
    expect(first.task?.projectId).toBe(projectId);
    expect(first.task?.sectionId).toBe(first.section.id);
    expect(first.task?.description).toContain("memory: true");
    expect(first.task?.description).toContain(
      "topic: project:liaoran:workflow:agent-tools",
    );

    const second = await saveMemoryReference(db, {
      projectId,
      topic: "project:liaoran:workflow:agent-tools",
      kind: "workflow",
      title: "Agent tool workflow",
      content: "Memory tools persist as reference tasks in the memory section.",
      agentId: "agent-1",
      agentTaskId: "run-2",
    });

    expect(second.created).toBe(false);
    expect(second.task?.id).toBe(first.task?.id);
    expect(second.task?.description).toContain("## Update");
    expect(second.task?.description).toContain("Memory tools persist");

    const sections = await db
      .select()
      .from(schema.sections)
      .where(eq(schema.sections.projectId, projectId));
    expect(sections).toHaveLength(1);

    const tasks = await recallMemoryReferences(db, {
      projectId,
      query: "runtime implementations",
    });
    expect(tasks.map((task) => task.id)).toEqual([first.task?.id]);

    const labels = await listLabelsForTask(db, first.task!.id);
    expect(labels.map((label) => label.name)).toContain(MEMORY_LABEL);
  });

  it("formats an empty recall result explicitly", () => {
    expect(formatMemoryReferences([])).toBe("(no matching memory references)");
  });

  it("auto-saves only durable high-confidence run memory candidates", async () => {
    const db = await makeDb();
    const projectId = crypto.randomUUID();
    const taskId = crypto.randomUUID();
    await db.insert(schema.projects).values({
      id: projectId,
      name: "Extractor Project",
      status: "active",
    });
    await db.insert(schema.tasks).values({
      id: taskId,
      title: "Implement memory",
      status: "in_progress",
      kind: "user",
      projectId,
    });

    const events: Array<{ type: string }> = [];
    const result = await saveAgentRunMemoryReferences(db, {
      projectId,
      taskId,
      taskTitle: "Implement memory",
      taskDescription: "Make project memory visible.",
      summary: "Memory should be stored as project reference tasks.",
      agentId: "agent-1",
      agentTaskId: "run-1",
      agentName: "Developer",
      extractCandidates: async () => [
        {
          title: "Memory references live in project memory section",
          topic: "project:liaoran:decision:memory-section",
          kind: "decision",
          content:
            "Project memory is stored as reference tasks in the project's memory section so users can review it as a normal column.",
          confidence: 0.92,
        },
        {
          title: "Temporary progress",
          topic: "project:liaoran:fact:temporary-progress",
          kind: "fact",
          content: "The implementation is halfway done.",
          confidence: 0.4,
        },
      ],
      broadcast: async (event) => {
        events.push({ type: String(event.type) });
      },
    });

    expect(result.saved).toBe(1);
    expect(result.rejected).toBe(1);
    expect(events.map((event) => event.type)).toEqual([
      "section.created",
      "task.created",
    ]);

    const memories = await recallMemoryReferences(db, {
      projectId,
      query: "memory section",
    });
    expect(memories).toHaveLength(1);
    expect(memories[0]?.title).toBe(
      "Memory references live in project memory section",
    );
    expect(memories[0]?.sectionId).toBe(result.results[0]?.section.id);
    expect(result.results[0]?.section.title).toBe(MEMORY_SECTION_TITLE);
  });

  it("rejects auto-memory candidates that look like secrets", async () => {
    const db = await makeDb();
    const projectId = crypto.randomUUID();
    await db.insert(schema.projects).values({
      id: projectId,
      name: "Secret Project",
      status: "active",
    });

    const result = await saveAgentRunMemoryReferences(db, {
      projectId,
      summary: "Never persist secrets.",
      agentId: "agent-1",
      agentTaskId: "run-1",
      extractCandidates: async () => [
        {
          title: "API key",
          topic: "project:secret:fact:api-key",
          kind: "fact",
          content: "Use apiKey=synthetic-example for requests.",
          confidence: 0.99,
        },
      ],
      broadcast: async () => {},
    });

    expect(result.saved).toBe(0);
    expect(result.rejected).toBe(1);
    expect(await recallMemoryReferences(db, { projectId })).toEqual([]);
  });

  it("instructs auto-memory extraction to follow the user's language", () => {
    const prompt = buildAgentMemoryExtractionPrompt({
      projectId: "project-1",
      taskTitle: "记忆需要符合用户语言",
      taskDescription: "用户希望 memory reference 的标题和正文使用中文。",
      summary: "保存项目记忆时，标题和正文应该跟随用户主语言。",
      runComments: ["topic 仍然要用稳定 slug，方便合并。"],
    });

    expect(prompt).toContain(
      "Write title and content in the user's dominant language",
    );
    expect(prompt).toContain("Keep topic as a stable ASCII slug");
    expect(prompt).toContain("记忆需要符合用户语言");
  });

  it("soft-archives old memory references when the active cap is exceeded", async () => {
    const db = await makeDb();
    const projectId = crypto.randomUUID();
    await db.insert(schema.projects).values({
      id: projectId,
      name: "Retention Project",
      status: "active",
    });

    const first = await saveMemoryReference(db, {
      projectId,
      topic: "project:liaoran:fact:first",
      title: "First memory",
      content: "First durable memory should be archived when it is oldest.",
      maxActiveReferences: 2,
    });
    await db
      .update(schema.tasks)
      .set({ updatedAt: "2020-01-01T00:00:00.000Z" })
      .where(eq(schema.tasks.id, first.task!.id));

    await saveMemoryReference(db, {
      projectId,
      topic: "project:liaoran:fact:second",
      title: "Second memory",
      content: "Second durable memory should stay active.",
      maxActiveReferences: 2,
    });
    const third = await saveMemoryReference(db, {
      projectId,
      topic: "project:liaoran:fact:third",
      title: "Third memory",
      content: "Third durable memory should stay active.",
      maxActiveReferences: 2,
    });

    expect(third.archivedTasks.map((task) => task.id)).toEqual([
      first.task!.id,
    ]);

    const rows = await db
      .select({
        id: schema.tasks.id,
        title: schema.tasks.title,
        status: schema.tasks.status,
        archivedAt: schema.tasks.archivedAt,
        deletedAt: schema.tasks.deletedAt,
      })
      .from(schema.tasks)
      .where(eq(schema.tasks.projectId, projectId));

    const archived = rows.find((task) => task.id === first.task!.id);
    expect(archived?.status).toBe("reference");
    expect(archived?.archivedAt).toBeTruthy();
    expect(archived?.deletedAt).toBeNull();

    const recalled = await recallMemoryReferences(db, { projectId });
    expect(recalled.map((task) => task.title).sort()).toEqual([
      "Second memory",
      "Third memory",
    ]);
  });
});
