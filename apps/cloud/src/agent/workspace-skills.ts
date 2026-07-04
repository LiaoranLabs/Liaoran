/**
 * workspace-skills — an `agents/skills` SkillSource over the user's
 * shared workspace (`/.liaoran/skills` in the UserWorkspace DO).
 *
 * Replaces the hand-rolled services/agent-skills.ts + invoke_skills
 * tool: Think's skill registry now owns registration, dedup, and the
 * `activate_skill` / `read_skill_resource` tools. This module only
 * turns workspace files into skills.
 *
 * The source is deliberately lazy and self-sufficient: Think calls
 * `getSkills()` once at DO start — before `startTask` has stored the
 * run's meta — and refreshes the registry at the top of every turn,
 * BEFORE `beforeTurn` runs. So the source resolves its workspace (and
 * whether skills are allowed at all) through a callback at scan time,
 * returning an empty catalog until the run is briefed. The fingerprint
 * changing on a later scan makes the registry re-inject the catalog.
 *
 * Layout rules preserved from the old system:
 *   /.liaoran/skills/<dir>/SKILL.md   — directory skill (may bundle
 *     resources next to SKILL.md; exposed via read_skill_resource)
 *   /.liaoran/skills/<name>.md        — bare single-file skill
 * Frontmatter `name` / `description` fall back to the file name and
 * first body line, and `${LIAORAN_SKILL_DIR}` in the body expands to
 * the skill's directory.
 */
import { parseSkillFrontmatter } from "agents/skills";
import type {
  SkillContent,
  SkillDescriptor,
  SkillResource,
  SkillResourceDescriptor,
  SkillSource,
} from "agents/skills";

export const SKILLS_ROOT = "/.liaoran/skills";

const SKILL_FILENAME = "SKILL.md";
const RESOURCE_FILE_CAP = 40;
const RESOURCE_DEPTH_CAP = 3;
const SOURCE_ID = "liaoran-user-workspace";

export type WorkspaceEntry = {
  path: string;
  name?: string;
  type: "file" | "directory" | "symlink";
};

/** The minimal read surface the source needs; the UserWorkspace RPC
 * stub satisfies it structurally. */
export interface SkillsWorkspaceLike {
  readFile(path: string): Promise<string | null>;
  readDir(path: string): Promise<WorkspaceEntry[]>;
}

/**
 * Resolves the workspace to scan, or null when skills are unavailable
 * for this run (no meta yet, billing plan without the skills feature,
 * or the agent's botConfig doesn't opt in).
 */
export type SkillsWorkspaceResolver = () => Promise<SkillsWorkspaceLike | null>;

type ScannedSkill = {
  descriptor: SkillDescriptor;
  body: string;
  path: string;
  baseDir: string;
  /** Directory skills may bundle resources; bare .md skills do not. */
  hasResourceDir: boolean;
};

export interface WorkspaceSkillsSource extends SkillSource {
  /**
   * Last-scan catalog without a rescan. Think's registry refresh scans
   * at the top of every turn, before `beforeTurn` builds the system
   * prompt — this lets the primer reuse that scan instead of paying a
   * second RPC walk of /.liaoran/skills.
   */
  cachedDescriptors(): SkillDescriptor[];
}

export function createWorkspaceSkillSource(
  resolveWorkspace: SkillsWorkspaceResolver,
): WorkspaceSkillsSource {
  return new WorkspaceSkillSource(resolveWorkspace);
}

class WorkspaceSkillSource implements WorkspaceSkillsSource {
  readonly id = SOURCE_ID;
  fingerprint = "empty";

  private skills = new Map<string, ScannedSkill>();
  private workspace: SkillsWorkspaceLike | null = null;

  constructor(private readonly resolveWorkspace: SkillsWorkspaceResolver) {}

  async list(): Promise<SkillDescriptor[]> {
    await this.scan();
    return this.cachedDescriptors();
  }

  cachedDescriptors(): SkillDescriptor[] {
    return [...this.skills.values()].map((skill) => skill.descriptor);
  }

  async load(name: string): Promise<SkillContent | null> {
    if (this.skills.size === 0) await this.scan();
    const skill = this.find(name);
    if (!skill) return null;
    const resources = skill.hasResourceDir
      ? await this.enumerateResources(skill)
      : [];
    return {
      ...skill.descriptor,
      body: skill.body.replaceAll("${LIAORAN_SKILL_DIR}", skill.baseDir),
      rawContent: skill.body,
      ...(resources.length > 0 ? { resources } : {}),
    };
  }

  async readResource(name: string, path: string): Promise<SkillResource | null> {
    const skill = this.find(name);
    if (!skill || !skill.hasResourceDir) return null;
    if (!isSafeRelativePath(path)) return null;
    const content = await this.workspace
      ?.readFile(`${skill.baseDir}/${path}`)
      .catch(() => null);
    if (content == null) return null;
    return { path, kind: resourceKind(path), encoding: "text", content };
  }

  async refresh(): Promise<void> {
    await this.scan();
  }

  private find(name: string): ScannedSkill | null {
    const wanted = normalizeSkillName(name);
    if (!wanted) return null;
    for (const [key, skill] of this.skills) {
      if (key === wanted) return skill;
    }
    for (const skill of this.skills.values()) {
      const aliases = [
        skill.path,
        stripMdExtension(basename(skill.path)),
        basename(skill.baseDir),
      ].map(normalizeSkillName);
      if (aliases.includes(wanted)) return skill;
    }
    return null;
  }

  private async scan(): Promise<void> {
    this.workspace = await this.resolveWorkspace().catch(() => null);
    const workspace = this.workspace;
    if (!workspace) {
      this.skills = new Map();
      this.fingerprint = "empty";
      return;
    }

    const entries = await workspace.readDir(SKILLS_ROOT).catch(() => []);
    const next = new Map<string, ScannedSkill>();
    const hashParts: string[] = [];

    for (const entry of entries) {
      const candidate = skillCandidate(entry);
      if (!candidate) continue;
      const content = await workspace
        .readFile(candidate.path)
        .catch(() => null);
      if (content == null) continue;

      const scanned = parseSkill(content, candidate);
      const key = normalizeSkillName(scanned.descriptor.name);
      if (!key || next.has(key)) continue;
      next.set(key, scanned);
      hashParts.push(`${candidate.path}\0${content}`);
    }

    this.skills = next;
    this.fingerprint =
      next.size === 0 ? "empty" : fnv1a(hashParts.sort().join(""));
  }

  private async enumerateResources(
    skill: ScannedSkill,
  ): Promise<SkillResourceDescriptor[]> {
    const workspace = this.workspace;
    if (!workspace) return [];
    const out: SkillResourceDescriptor[] = [];
    const walk = async (dir: string, depth: number): Promise<void> => {
      if (depth > RESOURCE_DEPTH_CAP || out.length >= RESOURCE_FILE_CAP) return;
      const entries = await workspace.readDir(dir).catch(() => []);
      for (const entry of entries) {
        if (out.length >= RESOURCE_FILE_CAP) return;
        if (entry.type === "directory") {
          await walk(trimTrailingSlash(entry.path), depth + 1);
          continue;
        }
        if (entry.type !== "file") continue;
        const rel = entry.path.slice(`${skill.baseDir}/`.length);
        if (!rel || rel === SKILL_FILENAME) continue;
        out.push({ path: rel, kind: resourceKind(rel), encoding: "text" });
      }
    };
    await walk(skill.baseDir, 0);
    return out;
  }
}

/**
 * The system-prompt index of available skills. Think normally injects
 * its own catalog via a session context block, but this agent owns its
 * whole system prompt in `beforeTurn` (persona + primers), which
 * bypasses session context — so the index is rendered here and joined
 * into that prompt instead.
 */
export function buildSkillsPrimer(
  descriptors: SkillDescriptor[],
  opts?: { limit?: number; budgetChars?: number },
): string {
  if (descriptors.length === 0) return "";
  const limit = Math.max(1, opts?.limit ?? 8);
  const budget = Math.max(500, opts?.budgetChars ?? 6000);

  const lines = [
    "Skills:",
    [
      `Local skills are stored in ${SKILLS_ROOT}.`,
      "The list below is only an index.",
      "When a skill matches the user's task, call activate_skill with the skill name before responding; it returns the full instructions. Bundled files are readable via read_skill_resource.",
    ].join(" "),
  ];

  let used = lines.join("\n").length;
  for (const descriptor of descriptors.slice(0, limit)) {
    const whenToUse = whenToUseOf(descriptor);
    const section = `- ${descriptor.name}: ${descriptor.description || "(none)"}${
      whenToUse ? ` (when to use: ${whenToUse})` : ""
    }`;
    if (used + section.length + 1 > budget) break;
    lines.push(section);
    used += section.length + 1;
  }

  if (descriptors.length > limit) {
    lines.push(
      `\n(${descriptors.length - limit} more skill(s) exist under ${SKILLS_ROOT}.)`,
    );
  }

  return lines.join("\n").slice(0, budget);
}

function whenToUseOf(descriptor: SkillDescriptor): string | null {
  const value = descriptor.metadata?.whenToUse;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function parseSkill(
  content: string,
  candidate: { path: string; fallbackName: string },
): ScannedSkill {
  const { data, body } = parseSkillFrontmatter(content);
  const name = stringOf(data.name) ?? candidate.fallbackName;
  const description =
    stringOf(data.description) ?? firstBodyLine(body) ?? name;
  const whenToUse = stringOf(data.whenToUse) ?? stringOf(data.when_to_use);
  const baseDir = parentDir(candidate.path);
  return {
    descriptor: {
      name,
      description,
      sourceId: SOURCE_ID,
      ...(whenToUse ? { metadata: { whenToUse } } : {}),
    },
    body,
    path: candidate.path,
    baseDir,
    hasResourceDir: basename(candidate.path) === SKILL_FILENAME,
  };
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

function stringOf(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function firstBodyLine(body: string): string | null {
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (line && !line.startsWith("#")) return line;
  }
  return null;
}

export function normalizeSkillName(name: string): string {
  return name
    .trim()
    .replace(/^[$/]+/, "")
    .toLowerCase();
}

function isSafeRelativePath(path: string): boolean {
  return (
    !path.startsWith("/") &&
    !path.includes("\0") &&
    path.split("/").every((part) => part !== "" && part !== "." && part !== "..")
  );
}

function resourceKind(path: string): SkillResourceDescriptor["kind"] {
  if (path.startsWith("references/")) return "reference";
  if (path.startsWith("scripts/")) return "script";
  if (path.startsWith("assets/")) return "asset";
  return "file";
}

function basename(path: string): string {
  const trimmed = trimTrailingSlash(path);
  const idx = trimmed.lastIndexOf("/");
  return idx === -1 ? trimmed : trimmed.slice(idx + 1);
}

function parentDir(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx <= 0 ? "/" : path.slice(0, idx);
}

function stripMdExtension(name: string): string {
  return name.replace(/\.md$/i, "");
}

function trimTrailingSlash(path: string): string {
  return path.replace(/\/+$/, "");
}

function fnv1a(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}
