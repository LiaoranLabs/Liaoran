export const SKILLS_ROOT = "/.liaoran/skills";

const SKILL_FILENAME = "SKILL.md";
const DEFAULT_CONTEXT_LIMIT = 8;
const DEFAULT_CONTEXT_BUDGET_CHARS = 6000;

type WorkspaceEntry = {
  path: string;
  name?: string;
  type: "file" | "directory" | "symlink";
};

export interface SkillWorkspace {
  readFile(path: string): Promise<string | null>;
  readDir(path: string): Promise<WorkspaceEntry[]>;
}

export type SkillSource = {
  path: string;
  name: string;
  description: string;
  whenToUse?: string;
  content: string;
  baseDir: string;
};

type SkillFrontmatter = {
  name?: string;
  description?: string;
  whenToUse?: string;
};

export async function buildSkillsContext(
  workspace: SkillWorkspace,
  opts?: { limit?: number; budgetChars?: number },
): Promise<string> {
  const sources = await listSkills(workspace);
  if (sources.length === 0) return "";

  const limit = Math.max(1, opts?.limit ?? DEFAULT_CONTEXT_LIMIT);
  const budget = Math.max(
    500,
    opts?.budgetChars ?? DEFAULT_CONTEXT_BUDGET_CHARS,
  );
  const lines = [
    "Skills:",
    [
      `Local skills are stored in ${SKILLS_ROOT}.`,
      "The list below is only an index.",
      "When a skill matches the user's task, call invoke_skills with the skill name before responding; it returns the full SKILL.md instructions.",
    ].join(" "),
  ];

  let used = lines.join("\n").length;
  for (const source of sources.slice(0, limit)) {
    const details = [
      `file: ${source.path}`,
      ...(source.whenToUse ? [`when to use: ${source.whenToUse}`] : []),
    ].join("; ");
    const section = `- ${source.name}: ${source.description || "(none)"} (${details})`;
    if (used + section.length + 1 > budget) break;
    lines.push(section);
    used += section.length + 1;
  }

  if (sources.length > limit) {
    lines.push(
      `\n(${sources.length - limit} more skill(s) exist under ${SKILLS_ROOT}.)`,
    );
  }

  return truncate(lines.join("\n"), budget);
}

export async function listSkills(
  workspace: SkillWorkspace,
): Promise<SkillSource[]> {
  const entries = await workspace.readDir(SKILLS_ROOT).catch(() => []);
  const sources: SkillSource[] = [];
  const seenPaths = new Set<string>();

  for (const entry of entries) {
    const candidate = skillCandidate(entry);
    if (!candidate || seenPaths.has(candidate.path)) continue;
    seenPaths.add(candidate.path);

    const source = await readSkillSource(
      workspace,
      candidate.path,
      candidate.fallbackName,
    );
    if (source) sources.push(source);
  }

  return sources.sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  );
}

export async function loadSkill(
  workspace: SkillWorkspace,
  name: string,
): Promise<SkillSource | null> {
  const normalizedName = normalizeSkillName(name);
  if (!normalizedName) return null;

  const sources = await listSkills(workspace);
  return (
    sources.find((source) => normalizeSkillName(source.name) === normalizedName) ??
    sources.find((source) =>
      [source.path, stripMdExtension(basename(source.path)), basename(source.baseDir)]
        .map(normalizeSkillName)
        .includes(normalizedName),
    ) ??
    null
  );
}

export function formatLoadedSkill(skill: SkillSource): string {
  const content = skill.content.replaceAll("${LIAORAN_SKILL_DIR}", skill.baseDir);
  return [
    "<skill>",
    `<name>${skill.name}</name>`,
    `<path>${skill.path}</path>`,
    `Base directory for this skill: ${skill.baseDir}`,
    "",
    content.trim(),
    "</skill>",
  ].join("\n");
}

function skillCandidate(
  entry: WorkspaceEntry,
): { path: string; fallbackName: string } | null {
  if (entry.type === "directory") {
    return {
      path: `${trimTrailingSlash(entry.path)}/${SKILL_FILENAME}`,
      fallbackName: entry.name ?? basename(entry.path),
    };
  }

  if (entry.type === "file" && entry.path.toLowerCase().endsWith(".md")) {
    return {
      path: entry.path,
      fallbackName: stripMdExtension(entry.name ?? basename(entry.path)),
    };
  }

  return null;
}

async function readSkillSource(
  workspace: SkillWorkspace,
  path: string,
  fallbackName: string,
): Promise<SkillSource | null> {
  const content = await workspace.readFile(path).catch(() => null);
  if (content == null) return null;

  const parsed = parseSkillMarkdown(content, fallbackName);
  return {
    path,
    name: parsed.name,
    description: parsed.description,
    ...(parsed.whenToUse ? { whenToUse: parsed.whenToUse } : {}),
    content,
    baseDir: parentDir(path),
  };
}

function parseSkillMarkdown(markdown: string, fallbackName: string) {
  const { frontmatter, body } = splitFrontmatter(markdown);
  const name = frontmatter.name?.trim() || fallbackName;
  const description =
    frontmatter.description?.trim() || firstBodyLine(body) || name;
  return {
    name,
    description,
    ...(frontmatter.whenToUse ? { whenToUse: frontmatter.whenToUse } : {}),
    body,
  };
}

function splitFrontmatter(markdown: string): {
  frontmatter: SkillFrontmatter;
  body: string;
} {
  const match = markdown.match(
    /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/,
  );
  if (!match) return { frontmatter: {}, body: markdown };

  const values: Record<string, string> = {};
  const lines = match[1].split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const parsed = line.match(/^([A-Za-z][A-Za-z0-9_-]*):[ \t]*(.*)$/);
    if (!parsed) continue;
    const marker = parsed[2].trim();
    if (marker.startsWith("|") || marker.startsWith(">")) {
      const blockLines: string[] = [];
      index += 1;
      while (index < lines.length) {
        const blockLine = lines[index];
        if (/^[A-Za-z][A-Za-z0-9_-]*:[ \t]*/.test(blockLine)) {
          index -= 1;
          break;
        }
        blockLines.push(blockLine);
        index += 1;
      }
      values[parsed[1]] = parseYamlBlockScalar(blockLines, marker[0]);
    } else {
      values[parsed[1]] = parseYamlScalar(parsed[2]);
    }
  }

  return {
    frontmatter: {
      name: values.name,
      description: values.description,
      whenToUse:
        values.whenToUse ??
        values.when_to_use ??
        values["when-to-use"] ??
        values.when,
    },
    body: markdown.slice(match[0].length),
  };
}

function parseYamlScalar(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2) {
    const quote = trimmed[0];
    if (
      (quote === '"' || quote === "'") &&
      trimmed[trimmed.length - 1] === quote
    ) {
      const inner = trimmed.slice(1, -1);
      return quote === '"'
        ? inner.replace(/\\"/g, '"').replace(/\\n/g, "\n")
        : inner;
    }
  }
  return trimmed;
}

function parseYamlBlockScalar(lines: string[], marker: string): string {
  const nonBlank = lines.filter((line) => line.trim().length > 0);
  const indent = nonBlank.length
    ? Math.min(...nonBlank.map((line) => line.match(/^[ \t]*/)?.[0].length ?? 0))
    : 0;
  const normalized = lines.map((line) =>
    line.trim().length > 0 ? line.slice(indent) : "",
  );
  if (marker === ">") {
    return normalized.join(" ").replace(/\s+/g, " ").trim();
  }
  return normalized.join("\n").trim();
}

function firstBodyLine(markdown: string): string {
  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.replace(/^#+\s*/, "").trim();
    if (line) return truncate(line, 160);
  }
  return "";
}

function truncate(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  return `${value.slice(0, Math.max(0, maxChars - 15)).trimEnd()}\n[truncated]`;
}

function stripMdExtension(value: string): string {
  return value.replace(/\.md$/i, "");
}

function trimTrailingSlash(path: string): string {
  return path.replace(/\/+$/, "");
}

function basename(path: string): string {
  return path.split("/").filter(Boolean).pop() ?? "";
}

function parentDir(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx <= 0 ? "/" : path.slice(0, idx);
}

function normalizeSkillName(value: string): string {
  return value
    .trim()
    .replace(/^[$/]+/, "")
    .toLowerCase();
}
