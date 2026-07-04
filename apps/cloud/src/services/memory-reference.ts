export const MEMORY_ROOT = "/.liaoran/memory";
export const MEMORY_INDEX_FILENAME = "MEMORY.md";
export const DEFAULT_MAX_ACTIVE_MEMORY_REFERENCES = 80;

/**
 * Reserved scope for memories with no project affiliation — saved from
 * taskless runs (agent-chat) or facts that aren't about any one project.
 * Reuses the whole topic-file machinery (index, retention, archival) as
 * a pseudo-project under the same projects/ root; the projectId filter
 * partitions it from any real project the user happens to name
 * "general". memory_recall always searches this scope in addition to
 * the run's project.
 */
export const GENERAL_MEMORY_SCOPE = {
  projectId: "__general__",
  projectName: "general",
} as const;

const DEFAULT_MEMORY_KIND = "fact";
const MAX_MEMORY_BODY_CHARS = 8000;
const MAX_MEMORY_REFERENCE_CAP = 500;
const MARKDOWN_MIME = "text/markdown; charset=utf-8";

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
export type MemoryStatus = "active" | "archived";

export interface MemoryWorkspace {
  readFile(path: string): Promise<string | null>;
  writeFile(path: string, content: string, mimeType?: string): Promise<void>;
  mkdir(path: string, opts?: { recursive?: boolean }): Promise<void>;
  glob(pattern: string): Promise<Array<{ path: string }>>;
}

export interface SaveMemoryReferenceParams {
  projectId: string;
  projectName: string;
  content: string;
  title?: string;
  topic?: string;
  kind?: MemoryKind;
  sourceTaskId?: string | null;
  agentId?: string | null;
  agentTaskId?: string | null;
  agentName?: string | null;
  maxActiveReferences?: number | null;
  now?: Date;
}

export interface MemoryFile {
  path: string;
  filename: string;
  projectId: string;
  projectName: string;
  title: string;
  topic: string;
  kind: MemoryKind;
  status: MemoryStatus;
  content: string;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string;
  sourceTaskId?: string;
  agentId?: string;
  agentTaskId?: string;
  agentName?: string;
}

export interface MemoryReferenceResult {
  memory: MemoryFile;
  created: boolean;
  archivedMemories: MemoryFile[];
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

function sanitizePathSegment(value: string): string {
  const cleaned = value
    .trim()
    .replace(/[^\p{L}\p{N}._-]+/gu, "-")
    .replace(/-+/g, "-")
    .replace(/^\.+|[.-]+$/g, "")
    .slice(0, 120);
  return cleaned || "unknown";
}

function memoryName(topic: string): string {
  return sanitizePathSegment(topic.replace(/[:/]+/g, "-"));
}

function memoryFilename(topic: string): string {
  return `${memoryName(topic)}.md`;
}

export function memoryProjectDir(projectName: string): string {
  return `${MEMORY_ROOT}/projects/${sanitizePathSegment(projectName)}`;
}

export function memoryReferencePath(projectName: string, topic: string): string {
  return `${memoryProjectDir(projectName)}/${memoryFilename(topic)}`;
}

function basename(path: string): string {
  return path.split("/").filter(Boolean).pop() ?? "";
}

function escapeYamlValue(value: string): string {
  return value.replace(/\n/g, " ").replace(/"/g, '\\"');
}

function formatYamlString(key: string, value: string): string {
  return `${key}: "${escapeYamlValue(value)}"`;
}

function buildFrontmatter(input: {
  projectId: string;
  projectName: string;
  title: string;
  topic: string;
  kind: MemoryKind;
  status: MemoryStatus;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string;
  sourceTaskId?: string | null;
  agentId?: string | null;
  agentTaskId?: string | null;
  agentName?: string | null;
}): string {
  const lines = [
    "---",
    `name: ${memoryName(input.topic)}`,
    formatYamlString("description", input.title),
    "metadata:",
    "  node_type: memory",
    "  type: project",
  ];
  lines.push(
    `  projectId: ${input.projectId}`,
    formatYamlString("  projectName", input.projectName),
    `  topic: ${input.topic}`,
    `  kind: ${input.kind}`,
    `  status: ${input.status}`,
    `  createdAt: ${input.createdAt}`,
    `  updatedAt: ${input.updatedAt}`,
  );
  if (input.archivedAt) lines.push(`  archivedAt: ${input.archivedAt}`);
  if (input.sourceTaskId) lines.push(`  sourceTaskId: ${input.sourceTaskId}`);
  if (input.agentId) lines.push(`  agentId: ${input.agentId}`);
  if (input.agentTaskId) lines.push(`  agentTaskId: ${input.agentTaskId}`);
  if (input.agentName) {
    lines.push(formatYamlString("  agentName", input.agentName));
  }
  lines.push("---");
  return lines.join("\n");
}

export function parseMemoryMetadata(markdown: string | null | undefined) {
  if (!markdown?.startsWith("---\n")) return null;
  const end = markdown.indexOf("\n---", 4);
  if (end < 0) return null;
  const metaBlock = markdown.slice(4, end).trim();
  const meta: Record<string, string> = {};
  for (const line of metaBlock.split("\n")) {
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim();
    const value = line
      .slice(idx + 1)
      .trim()
      .replace(/^"|"$/g, "")
      .replace(/\\"/g, '"');
    if (key) meta[key] = value;
  }
  return meta;
}

function stripFrontmatter(markdown: string | null | undefined): string {
  if (!markdown?.startsWith("---\n")) return markdown?.trim() ?? "";
  const end = markdown.indexOf("\n---", 4);
  if (end < 0) return markdown.trim();
  return markdown.slice(end + "\n---".length).trim();
}

function truncateMemoryBody(value: string): string {
  if (value.length <= MAX_MEMORY_BODY_CHARS) return value;
  return `${value.slice(0, MAX_MEMORY_BODY_CHARS - 300).trimEnd()}\n\n## Truncated\nOlder memory detail was trimmed to keep this reference readable.`;
}

function isMemoryKind(value: string | undefined): value is MemoryKind {
  return MEMORY_KINDS.includes(value as MemoryKind);
}

function memoryStatus(value: string | undefined): MemoryStatus {
  return value === "archived" ? "archived" : "active";
}

function parseMemoryFile(path: string, markdown: string): MemoryFile | null {
  const meta = parseMemoryMetadata(markdown);
  const isMemory =
    meta?.memory === "true" ||
    (meta?.node_type === "memory" && meta.type === "project");
  if (!isMemory || !meta.topic || !meta.projectId) return null;
  const kind = isMemoryKind(meta.kind) ? meta.kind : DEFAULT_MEMORY_KIND;
  const content = stripFrontmatter(markdown);
  return {
    path,
    filename: basename(path),
    projectId: meta.projectId,
    projectName: meta.projectName || meta.projectId,
    title: meta.title || meta.description || meta.name || meta.topic,
    topic: meta.topic,
    kind,
    status: memoryStatus(meta.status),
    content,
    createdAt: meta.createdAt || meta.updatedAt || new Date(0).toISOString(),
    updatedAt: meta.updatedAt || meta.createdAt || new Date(0).toISOString(),
    ...(meta.archivedAt ? { archivedAt: meta.archivedAt } : {}),
    ...(meta.sourceTaskId ? { sourceTaskId: meta.sourceTaskId } : {}),
    ...(meta.agentId ? { agentId: meta.agentId } : {}),
    ...(meta.agentTaskId ? { agentTaskId: meta.agentTaskId } : {}),
    ...(meta.agentName ? { agentName: meta.agentName } : {}),
  };
}

async function readMemoryFile(
  workspace: MemoryWorkspace,
  path: string,
): Promise<MemoryFile | null> {
  const markdown = await workspace.readFile(path).catch(() => null);
  if (!markdown) return null;
  return parseMemoryFile(path, markdown);
}

async function listProjectMemoryFiles(
  workspace: MemoryWorkspace,
  params: {
    projectId: string;
    projectName: string;
  },
  opts?: { includeArchived?: boolean },
): Promise<MemoryFile[]> {
  const dir = memoryProjectDir(params.projectName);
  const entries = await workspace.glob(`${dir}/*.md`).catch(() => []);
  const memories: MemoryFile[] = [];
  for (const entry of entries) {
    if (basename(entry.path) === MEMORY_INDEX_FILENAME) continue;
    const memory = await readMemoryFile(workspace, entry.path);
    if (!memory || memory.projectId !== params.projectId) continue;
    if (!opts?.includeArchived && memory.status !== "active") continue;
    memories.push(memory);
  }
  return memories;
}

async function ensureMemoryDirectory(
  workspace: MemoryWorkspace,
  projectName: string,
): Promise<void> {
  await workspace.mkdir(memoryProjectDir(projectName), { recursive: true });
}

function buildMemoryBody(
  params: SaveMemoryReferenceParams & { content: string; now: Date },
  existingBody?: string,
): string {
  if (!existingBody) {
    return `## Summary\n${params.content}`;
  }
  if (existingBody.includes(params.content)) return existingBody;
  const entry = [
    `## Update ${params.now.toISOString().slice(0, 10)}`,
    params.content,
  ].join("\n");
  return truncateMemoryBody(`${existingBody}\n\n${entry}`);
}

function buildMemoryMarkdown(
  params: SaveMemoryReferenceParams & {
    title: string;
    topic: string;
    kind: MemoryKind;
    status: MemoryStatus;
    createdAt: string;
    updatedAt: string;
    archivedAt?: string;
    body: string;
  },
): string {
  return `${buildFrontmatter(params)}\n\n${params.body.trim()}\n`;
}

function normalizeActiveCap(value: number | null | undefined): number {
  if (value === null) return Number.POSITIVE_INFINITY;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_MAX_ACTIVE_MEMORY_REFERENCES;
  }
  return Math.max(1, Math.min(Math.floor(value), MAX_MEMORY_REFERENCE_CAP));
}

function timeValue(value: string | null | undefined): number {
  if (!value) return 0;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : 0;
}

async function archiveMemoryFile(
  workspace: MemoryWorkspace,
  memory: MemoryFile,
  now: Date,
): Promise<MemoryFile | null> {
  const markdown = await workspace.readFile(memory.path).catch(() => null);
  if (!markdown) return null;
  const archivedAt = now.toISOString();
  const archivedMarkdown = buildMemoryMarkdown({
    projectId: memory.projectId,
    projectName: memory.projectName,
    title: memory.title,
    topic: memory.topic,
    kind: memory.kind,
    status: "archived",
    createdAt: memory.createdAt,
    updatedAt: archivedAt,
    archivedAt,
    sourceTaskId: memory.sourceTaskId,
    agentId: memory.agentId,
    agentTaskId: memory.agentTaskId,
    agentName: memory.agentName,
    content: memory.content,
    body: stripFrontmatter(markdown),
  });
  await workspace.writeFile(memory.path, archivedMarkdown, MARKDOWN_MIME);
  return readMemoryFile(workspace, memory.path);
}

async function enforceMemoryReferenceRetention(
  workspace: MemoryWorkspace,
  params: {
    memories: MemoryFile[];
    keepPath: string;
    maxActiveReferences?: number | null;
    now: Date;
  },
): Promise<MemoryFile[]> {
  const maxActive = normalizeActiveCap(params.maxActiveReferences);
  if (!Number.isFinite(maxActive)) return [];

  const activeMemories = params.memories.filter(
    (memory) => memory.status === "active",
  );
  if (activeMemories.length <= maxActive) return [];

  const sorted = activeMemories.sort((a, b) => {
    if (a.path === params.keepPath) return -1;
    if (b.path === params.keepPath) return 1;
    return (
      timeValue(b.updatedAt) - timeValue(a.updatedAt) ||
      timeValue(b.createdAt) - timeValue(a.createdAt) ||
      a.path.localeCompare(b.path)
    );
  });

  const archived: MemoryFile[] = [];
  for (const memory of sorted.slice(maxActive)) {
    const archivedMemory = await archiveMemoryFile(
      workspace,
      memory,
      params.now,
    );
    if (archivedMemory) archived.push(archivedMemory);
  }
  return archived;
}

function excerpt(content: string | null | undefined): string {
  const body = (content ?? "").replace(/\s+/g, " ").trim();
  return body.length > 500 ? `${body.slice(0, 497)}...` : body;
}

function escapeMarkdownLinkText(value: string): string {
  return value.replace(/[[\]]/g, "\\$&");
}

async function writeProjectMemoryIndex(
  workspace: MemoryWorkspace,
  params: { projectId: string; projectName: string },
): Promise<void> {
  await ensureMemoryDirectory(workspace, params.projectName);
  const memories = (await listProjectMemoryFiles(workspace, params))
    .sort(
      (a, b) =>
        timeValue(b.updatedAt) - timeValue(a.updatedAt) ||
        a.title.localeCompare(b.title),
    );
  const lines = ["# Memory References", ""];
  if (memories.length === 0) {
    lines.push("(no active memory references)");
  } else {
    for (const memory of memories) {
      const summary = excerpt(memory.content);
      const suffix = summary ? ` — ${summary}` : "";
      lines.push(
        `- [${escapeMarkdownLinkText(memory.title)}](${memory.filename}) — ${memory.kind}${suffix}`,
      );
    }
  }
  await workspace.writeFile(
    `${memoryProjectDir(params.projectName)}/${MEMORY_INDEX_FILENAME}`,
    `${lines.join("\n")}\n`,
    MARKDOWN_MIME,
  );
}

export async function saveMemoryReference(
  workspace: MemoryWorkspace,
  params: SaveMemoryReferenceParams,
): Promise<MemoryReferenceResult> {
  const content = params.content.trim();
  if (!content) throw new Error("content is required");
  if (!params.projectName.trim()) throw new Error("projectName is required");
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();

  const kind = params.kind ?? DEFAULT_MEMORY_KIND;
  const topic = normalizeMemoryTopic({
    topic: params.topic,
    kind,
    title: params.title,
    content,
  });
  const path = memoryReferencePath(params.projectName, topic);
  await ensureMemoryDirectory(workspace, params.projectName);

  const existing = await readMemoryFile(workspace, path);
  const title = params.title?.trim() || existing?.title || topic;
  const createdAt = existing?.createdAt ?? nowIso;
  const body = buildMemoryBody(
    { ...params, content, now },
    existing?.content,
  );
  const markdown = buildMemoryMarkdown({
    ...params,
    content,
    title,
    topic,
    kind,
    status: "active",
    createdAt,
    updatedAt: nowIso,
    body,
  });

  await workspace.writeFile(path, markdown, MARKDOWN_MIME);
  const memory = await readMemoryFile(workspace, path);
  if (!memory) throw new Error("memory file disappeared during update");

  const postSave = await listProjectMemoryFiles(
    workspace,
    {
      projectId: params.projectId,
      projectName: params.projectName,
    },
    { includeArchived: true },
  );
  const archivedMemories = await enforceMemoryReferenceRetention(workspace, {
    memories: postSave,
    keepPath: path,
    maxActiveReferences: params.maxActiveReferences,
    now,
  });
  await writeProjectMemoryIndex(workspace, {
    projectId: params.projectId,
    projectName: params.projectName,
  });
  const finalMemory = (await readMemoryFile(workspace, path)) ?? memory;
  return { memory: finalMemory, created: !existing, archivedMemories };
}

const CJK_RE = /[぀-ヿ㐀-鿿豈-﫿]/;

/**
 * Split a query into matchable terms. Whitespace-delimited words as
 * before; terms containing CJK additionally contribute character
 * bigrams, because CJK carries no whitespace boundaries — without this
 * a sentence-shaped Chinese query is one giant term that never
 * substring-matches keyword-shaped memory files.
 */
function queryTerms(query: string): string[] {
  const terms = new Set<string>();
  for (const raw of query.toLowerCase().split(/\s+/)) {
    const term = raw.trim();
    if (!term) continue;
    terms.add(term);
    if (CJK_RE.test(term) && term.length >= 2) {
      for (let i = 0; i < term.length - 1; i++) {
        terms.add(term.slice(i, i + 2));
      }
    }
  }
  return [...terms];
}

function scoreMemory(memory: MemoryFile, terms: string[]): number {
  if (terms.length === 0) return 1;
  const haystacks = [
    { text: memory.title, weight: 4 },
    { text: memory.topic, weight: 5 },
    { text: memory.kind, weight: 2 },
    { text: memory.path, weight: 2 },
    { text: memory.content, weight: 1 },
  ];
  let score = 0;
  for (const term of terms) {
    for (const haystack of haystacks) {
      if (haystack.text.toLowerCase().includes(term)) {
        score += haystack.weight;
      }
    }
  }
  return score;
}

/**
 * Recall across one or more scopes (a project, the general scope, or
 * both), scored together so the best match wins regardless of scope.
 *
 * No-hit fallback: when a query matches nothing, return the most
 * recently updated entries instead of an empty list — recall doubles as
 * "what do you know", and a recency sample beats silence when substring
 * scoring misses (the model judges relevance from the excerpts).
 */
export async function recallMemories(
  workspace: MemoryWorkspace,
  params: {
    scopes: ReadonlyArray<{ projectId: string; projectName: string }>;
    query?: string;
    limit?: number;
  },
): Promise<MemoryFile[]> {
  const terms = queryTerms(params.query ?? "");
  const memories = (
    await Promise.all(
      params.scopes.map((scope) => listProjectMemoryFiles(workspace, scope)),
    )
  ).flat();
  const scored = memories.map((memory) => ({
    memory,
    score: scoreMemory(memory, terms),
  }));
  const hits = scored.filter((entry) => entry.score > 0);
  const pool = hits.length > 0 ? hits : scored;
  return pool
    .sort(
      (a, b) =>
        b.score - a.score ||
        timeValue(b.memory.updatedAt) - timeValue(a.memory.updatedAt),
    )
    .slice(0, Math.max(1, Math.min(params.limit ?? 8, 20)))
    .map((entry) => entry.memory);
}

export async function recallMemoryReferences(
  workspace: MemoryWorkspace,
  params: {
    projectId: string;
    projectName: string;
    query?: string;
    limit?: number;
  },
): Promise<MemoryFile[]> {
  return recallMemories(workspace, {
    scopes: [params],
    query: params.query,
    limit: params.limit,
  });
}

export function formatMemoryReferences(memories: MemoryFile[]): string {
  if (memories.length === 0) return "(no matching memory references)";
  const lines = [`# Memory References (${memories.length})`];
  for (const memory of memories) {
    lines.push("");
    lines.push(`- ${memory.title} — ${memory.path}`);
    lines.push(`  topic: ${memory.topic}`);
    lines.push(`  kind: ${memory.kind}`);
    const text = excerpt(memory.content);
    if (text) lines.push(`  ${text}`);
  }
  return lines.join("\n");
}

export async function buildMemoryContext(
  workspace: MemoryWorkspace,
  params: {
    projectId: string;
    projectName: string;
    limit?: number;
    budgetChars?: number;
  },
): Promise<string> {
  const memories = await recallMemoryReferences(workspace, {
    projectId: params.projectId,
    projectName: params.projectName,
    limit: params.limit ?? 6,
  });
  if (memories.length === 0) return "";

  const budget = params.budgetChars ?? 3500;
  const lines = ["## Project Memory", ""];
  // Track the joined length as we go instead of re-joining every
  // iteration to measure it (was O(n²) over the accumulated output).
  let used = lines.join("\n").length;
  for (const memory of memories) {
    const item = [
      `### ${memory.title}`,
      `topic: ${memory.topic}`,
      excerpt(memory.content),
      `source file: ${memory.path}`,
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
