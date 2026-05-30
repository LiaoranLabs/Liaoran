import * as labelService from "./label";
import * as sectionService from "./section";
import * as taskService from "./task";

import type { UserDb as Db } from "../lib/user-db";

export const MEMORY_SECTION_TITLE = "memory";
export const MEMORY_LABEL = "memory";
export const DEFAULT_MAX_ACTIVE_MEMORY_REFERENCES = 80;

const DEFAULT_MEMORY_KIND = "fact";
const MAX_DESCRIPTION_CHARS = 8000;
const MAX_MEMORY_REFERENCE_CAP = 500;

// Single source of truth for memory kinds — the extractor's zod enum and
// the memory_save Typebox union both derive from this array.
export const MEMORY_KINDS = [
  "preference",
  "architecture",
  "workflow",
  "decision",
  "pitfall",
  "convention",
  "reference",
  "fact",
] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

export interface SaveMemoryReferenceParams {
  projectId: string;
  content: string;
  title?: string;
  topic?: string;
  kind?: MemoryKind;
  sourceTaskId?: string | null;
  agentId?: string | null;
  agentTaskId?: string | null;
  agentName?: string | null;
  maxActiveReferences?: number | null;
}

type SavedMemoryTask =
  | NonNullable<Awaited<ReturnType<typeof taskService.createTask>>>
  | NonNullable<Awaited<ReturnType<typeof taskService.updateTask>>>;

export interface MemoryReferenceResult {
  task: SavedMemoryTask;
  section: Awaited<ReturnType<typeof sectionService.createSection>>;
  created: boolean;
  sectionCreated: boolean;
  archivedTasks: SavedMemoryTask[];
}

interface MemoryTaskRow {
  id: string;
  title: string;
  description?: string | null;
  status: string;
  projectId?: string | null;
  sectionId?: string | null;
  updatedAt?: string | Date | null;
  createdAt?: string | Date | null;
  archivedAt?: string | Date | null;
}

function normalizeTopicPart(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}:_./-]+/gu, "-")
    .replace(/-+/g, "-")
    .replace(/^[-:]+|[-:]+$/g, "");
}

export function normalizeMemoryTopic(input: {
  topic?: string;
  kind?: string;
  title?: string;
  content: string;
}): string {
  const explicit = input.topic ? normalizeTopicPart(input.topic) : "";
  if (explicit) return explicit;

  const subject = normalizeTopicPart(
    input.title ?? input.content.slice(0, 80),
  ).slice(0, 80);
  return `${input.kind ?? DEFAULT_MEMORY_KIND}:${subject || "untitled"}`;
}

function escapeYamlValue(value: string): string {
  return value.replace(/\n/g, " ").replace(/"/g, '\\"');
}

function buildFrontmatter(input: {
  topic: string;
  kind: string;
  sourceTaskId?: string | null;
  agentId?: string | null;
  agentTaskId?: string | null;
  agentName?: string | null;
  status?: "active" | "archived";
  archivedAt?: string;
}): string {
  const lines = [
    "---",
    "memory: true",
    `topic: ${input.topic}`,
    `kind: ${input.kind}`,
    `status: ${input.status ?? "active"}`,
  ];
  if (input.sourceTaskId) lines.push(`sourceTaskId: ${input.sourceTaskId}`);
  if (input.agentId) lines.push(`agentId: ${input.agentId}`);
  if (input.agentTaskId) lines.push(`agentTaskId: ${input.agentTaskId}`);
  if (input.agentName) {
    lines.push(`agentName: "${escapeYamlValue(input.agentName)}"`);
  }
  if (input.archivedAt) lines.push(`archivedAt: ${input.archivedAt}`);
  lines.push(`updatedAt: ${new Date().toISOString()}`);
  lines.push("---");
  return lines.join("\n");
}

export function parseMemoryMetadata(description: string | null | undefined) {
  if (!description?.startsWith("---\n")) return null;
  const end = description.indexOf("\n---", 4);
  if (end < 0) return null;
  const metaBlock = description.slice(4, end).trim();
  const meta: Record<string, string> = {};
  for (const line of metaBlock.split("\n")) {
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim().replace(/^"|"$/g, "");
    if (key) meta[key] = value;
  }
  return meta;
}

function stripFrontmatter(description: string | null | undefined): string {
  if (!description?.startsWith("---\n")) return description?.trim() ?? "";
  const end = description.indexOf("\n---", 4);
  if (end < 0) return description.trim();
  return description.slice(end + "\n---".length).trim();
}

function truncateDescription(value: string): string {
  if (value.length <= MAX_DESCRIPTION_CHARS) return value;
  return `${value.slice(0, MAX_DESCRIPTION_CHARS - 300).trimEnd()}\n\n## Truncated\nOlder memory detail was trimmed to keep this reference task readable.`;
}

function buildMemoryDescription(
  params: SaveMemoryReferenceParams & { topic: string; kind: string },
  existingDescription?: string | null,
): string {
  const frontmatter = buildFrontmatter({ ...params, status: "active" });
  const content = params.content.trim();
  const existingBody = stripFrontmatter(existingDescription);
  if (!existingBody) {
    return `${frontmatter}\n\n## Summary\n${content}`;
  }
  if (existingBody.includes(content)) {
    return `${frontmatter}\n\n${existingBody}`;
  }
  const entry = [
    `## Update ${new Date().toISOString().slice(0, 10)}`,
    content,
  ].join("\n");
  return truncateDescription(`${frontmatter}\n\n${existingBody}\n\n${entry}`);
}

function buildMemoryStatusDescription(
  task: MemoryTaskRow,
  status: "active" | "archived",
): string {
  const meta = parseMemoryMetadata(task.description);
  if (meta?.memory !== "true" || !meta.topic) return task.description ?? "";
  const archivedAt = status === "archived" ? new Date().toISOString() : undefined;
  const frontmatter = buildFrontmatter({
    topic: meta.topic,
    kind: meta.kind || DEFAULT_MEMORY_KIND,
    sourceTaskId: meta.sourceTaskId,
    agentId: meta.agentId,
    agentTaskId: meta.agentTaskId,
    agentName: meta.agentName,
    status,
    archivedAt,
  });
  return `${frontmatter}\n\n${stripFrontmatter(task.description)}`;
}

async function ensureMemoryLabel(db: Db, taskId: string) {
  const label = await labelService.getOrCreateGlobalLabel(db, MEMORY_LABEL);
  await labelService.addLabelToTask(db, taskId, label.name);
}

function findMemorySection<T extends { title: string }>(
  sections: T[],
): T | undefined {
  return sections.find(
    (section) =>
      section.title.trim().toLowerCase() === MEMORY_SECTION_TITLE.toLowerCase(),
  );
}

export async function ensureMemorySection(
  db: Db,
  projectId: string,
): Promise<{
  section: Awaited<ReturnType<typeof sectionService.createSection>>;
  created: boolean;
}> {
  const sections = await sectionService.listSectionsForProject(db, projectId);
  const existing = findMemorySection(sections);
  if (existing) return { section: existing, created: false };

  const orderNum =
    sections.reduce((max, section) => Math.max(max, section.orderNum ?? 0), 0) +
    65536;
  const section = await sectionService.createSection(db, {
    projectId,
    title: MEMORY_SECTION_TITLE,
    description:
      "Reference tasks that store long-lived agent memory for this project.",
    orderNum,
  });
  return { section, created: true };
}

async function listMemoryReferenceTasks(
  db: Db,
  projectId: string,
  sectionId: string,
): Promise<MemoryTaskRow[]> {
  const tasks = (await taskService.listTasks(db, {
    projectId,
    status: "reference",
    includeArchived: true,
  })) as MemoryTaskRow[];
  return tasks.filter((task) => {
    if (task.sectionId !== sectionId) return false;
    const meta = parseMemoryMetadata(task.description);
    return meta?.memory === "true";
  });
}

function findMemoryTaskByTopic(
  tasks: MemoryTaskRow[],
  topic: string,
): MemoryTaskRow | null {
  return (
    tasks.find(
      (task) => parseMemoryMetadata(task.description)?.topic === topic,
    ) ?? null
  );
}

function normalizeActiveCap(value: number | null | undefined): number {
  if (value === null) return Number.POSITIVE_INFINITY;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_MAX_ACTIVE_MEMORY_REFERENCES;
  }
  return Math.max(1, Math.min(Math.floor(value), MAX_MEMORY_REFERENCE_CAP));
}

function timeValue(value: string | Date | null | undefined): number {
  if (!value) return 0;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : 0;
}

async function enforceMemoryReferenceRetention(
  db: Db,
  params: {
    // Current memory reference tasks (post-save), already fetched by the
    // caller — avoids a second full scan per save.
    tasks: MemoryTaskRow[];
    keepTaskId: string;
    maxActiveReferences?: number | null;
  },
): Promise<SavedMemoryTask[]> {
  const maxActive = normalizeActiveCap(params.maxActiveReferences);
  if (!Number.isFinite(maxActive)) return [];

  const activeTasks = params.tasks.filter((task) => !task.archivedAt);
  if (activeTasks.length <= maxActive) return [];

  const sorted = activeTasks.sort((a, b) => {
    if (a.id === params.keepTaskId) return -1;
    if (b.id === params.keepTaskId) return 1;
    return (
      timeValue(b.updatedAt) - timeValue(a.updatedAt) ||
      timeValue(b.createdAt) - timeValue(a.createdAt) ||
      a.id.localeCompare(b.id)
    );
  });

  const archived: SavedMemoryTask[] = [];
  for (const task of sorted.slice(maxActive)) {
    const archivedTask = await taskService.updateTask(db, task.id, {
      status: "reference",
      archivedAt: new Date(),
      description: buildMemoryStatusDescription(task, "archived"),
    });
    if (archivedTask) archived.push(archivedTask);
  }
  return archived;
}

export async function saveMemoryReference(
  db: Db,
  params: SaveMemoryReferenceParams,
): Promise<MemoryReferenceResult> {
  const content = params.content.trim();
  if (!content) throw new Error("content is required");

  const kind = params.kind ?? DEFAULT_MEMORY_KIND;
  const topic = normalizeMemoryTopic({
    topic: params.topic,
    kind,
    title: params.title,
    content,
  });
  const { section, created: sectionCreated } = await ensureMemorySection(
    db,
    params.projectId,
  );
  // Fetch the project's memory reference tasks once and reuse for both the
  // topic lookup and retention (avoids a second full scan per save).
  const referenceTasks = await listMemoryReferenceTasks(
    db,
    params.projectId,
    section.id,
  );
  const existing = findMemoryTaskByTopic(referenceTasks, topic);
  const title = params.title?.trim() || topic;
  const description = buildMemoryDescription(
    { ...params, content, topic, kind },
    existing?.description,
  );

  const task = existing
    ? await taskService.updateTask(db, existing.id, {
        title,
        status: "reference",
        archivedAt: null,
        projectId: params.projectId,
        sectionId: section.id,
        description,
      })
    : await taskService.createTask(db, {
        title,
        status: "reference",
        description,
        projectId: params.projectId,
        sectionId: section.id,
      });
  if (!task) throw new Error("memory task disappeared during update");
  await ensureMemoryLabel(db, task.id);

  // Reflect this write in the cached list so retention counts the active
  // set as it stands post-save (the saved task replaces or joins it).
  const savedRow = task as MemoryTaskRow;
  const postSave = existing
    ? referenceTasks.map((t) => (t.id === savedRow.id ? savedRow : t))
    : [...referenceTasks, savedRow];
  const archivedTasks = await enforceMemoryReferenceRetention(db, {
    tasks: postSave,
    keepTaskId: task.id,
    maxActiveReferences: params.maxActiveReferences,
  });
  return { task, section, created: !existing, sectionCreated, archivedTasks };
}

/**
 * Emit the realtime events for a saved memory reference in the order the
 * client expects: `section.created` (only if the memory section was just
 * created), the `task.created`/`task.updated` for the saved row, then a
 * `task.updated` per task archived by retention. Shared by the
 * memory_save tool and the auto-extractor so the two paths can't drift.
 */
export async function broadcastMemoryReferenceResult(
  broadcast: (event: Record<string, unknown>) => Promise<void> | void,
  result: MemoryReferenceResult,
): Promise<void> {
  if (result.sectionCreated) {
    await broadcast({ type: "section.created", section: result.section });
  }
  await broadcast({
    type: result.created ? "task.created" : "task.updated",
    task: result.task,
  });
  for (const archivedTask of result.archivedTasks) {
    await broadcast({ type: "task.updated", task: archivedTask });
  }
}

function scoreMemoryTask(task: MemoryTaskRow, query: string): number {
  if (!query.trim()) return 1;
  const meta = parseMemoryMetadata(task.description);
  const haystacks = [
    { text: task.title, weight: 4 },
    { text: meta?.topic ?? "", weight: 5 },
    { text: task.description ?? "", weight: 1 },
  ];
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .map((term) => term.trim())
    .filter(Boolean);
  let score = 0;
  for (const term of terms) {
    for (const haystack of haystacks) {
      if (haystack.text.toLowerCase().includes(term)) score += haystack.weight;
    }
  }
  return score;
}

export async function recallMemoryReferences(
  db: Db,
  params: { projectId: string; query?: string; limit?: number },
) {
  const sections = await sectionService.listSectionsForProject(
    db,
    params.projectId,
  );
  const section = findMemorySection(sections);
  if (!section) return [];

  const tasks = (await taskService.listTasks(db, {
    projectId: params.projectId,
    status: "reference",
  })) as MemoryTaskRow[];
  const query = params.query?.trim() ?? "";
  return tasks
    .filter((task) => {
      if (task.sectionId !== section.id) return false;
      const meta = parseMemoryMetadata(task.description);
      return meta?.memory === "true";
    })
    .map((task) => ({ task, score: scoreMemoryTask(task, query) }))
    .filter((entry) => !query || entry.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        timeValue(b.task.updatedAt) - timeValue(a.task.updatedAt),
    )
    .slice(0, Math.max(1, Math.min(params.limit ?? 8, 20)))
    .map((entry) => entry.task);
}

function excerpt(description: string | null | undefined): string {
  const body = stripFrontmatter(description).replace(/\s+/g, " ").trim();
  return body.length > 500 ? `${body.slice(0, 497)}...` : body;
}

export function formatMemoryReferences(tasks: MemoryTaskRow[]): string {
  if (tasks.length === 0) return "(no matching memory references)";
  const lines = [`# Memory References (${tasks.length})`];
  for (const task of tasks) {
    const meta = parseMemoryMetadata(task.description);
    lines.push("");
    lines.push(`- ${task.title} — ${task.id}`);
    if (meta?.topic) lines.push(`  topic: ${meta.topic}`);
    if (meta?.kind) lines.push(`  kind: ${meta.kind}`);
    const text = excerpt(task.description);
    if (text) lines.push(`  ${text}`);
  }
  return lines.join("\n");
}

export async function buildMemoryContext(
  db: Db,
  params: { projectId: string; limit?: number; budgetChars?: number },
): Promise<string> {
  const memories = await recallMemoryReferences(db, {
    projectId: params.projectId,
    limit: params.limit ?? 6,
  });
  if (memories.length === 0) return "";

  const budget = params.budgetChars ?? 3500;
  const lines = ["## Project Memory", ""];
  // Track the joined length as we go instead of re-joining every
  // iteration to measure it (was O(n²) over the accumulated output).
  let used = lines.join("\n").length;
  for (const memory of memories) {
    const meta = parseMemoryMetadata(memory.description);
    const item = [
      `### ${memory.title}`,
      meta?.topic ? `topic: ${meta.topic}` : "",
      excerpt(memory.description),
      `source task: ${memory.id}`,
      "",
    ]
      .filter(Boolean)
      .join("\n");
    if (used + item.length > budget) break;
    lines.push(item);
    used += item.length + 1; // +1 for the "\n" join separator
  }
  return lines.join("\n").trim();
}
