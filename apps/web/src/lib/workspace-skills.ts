import {
  getUploadRelativePath,
  withUploadRelativePath,
  type WorkspaceUploadFile,
} from "./workspace-upload";

export const WORKSPACE_SKILLS_DIR = "/.liaoran/skills";
const SKILL_FILENAME = "SKILL.md";

export interface WorkspaceSkillSummary {
  name: string;
  description: string;
}

type SkillFrontmatter = {
  name?: string;
  description?: string;
};

export function parseSkillMarkdownSummary(
  markdown: string,
  fallbackName: string,
): WorkspaceSkillSummary {
  const { frontmatter, body } = splitFrontmatter(markdown);
  const name = frontmatter.name?.trim() || fallbackName;
  const description =
    frontmatter.description?.trim() || firstBodyLine(body) || name;
  return { name, description };
}

export async function prepareSkillFileUpload(
  file: File,
): Promise<WorkspaceUploadFile> {
  const markdown = await file.text();
  const fallbackName = stripMdExtension(file.name);
  const summary = parseSkillMarkdownSummary(markdown, fallbackName);
  const dir = sanitizeSkillDirectoryName(summary.name || fallbackName);
  return withUploadRelativePath(file, `${dir}/${SKILL_FILENAME}`);
}

export function prepareSkillDirectoryUploadFiles(
  files: File[],
): WorkspaceUploadFile[] {
  const paths = files.map(getUploadRelativePath);
  const stripPrefix = selectedParentDirectoryPrefix(paths);
  return files.map((file, index) => {
    const relativePath = stripPrefix
      ? stripFirstPathSegment(paths[index])
      : paths[index];
    return withUploadRelativePath(file, relativePath);
  });
}

export function skillFallbackNameFromPath(path: string): string {
  const parts = path.split("/").filter(Boolean);
  const basename = parts.at(-1) ?? "";
  if (basename.toLowerCase() === SKILL_FILENAME.toLowerCase()) {
    return parts.at(-2) ?? stripMdExtension(basename);
  }
  return stripMdExtension(basename);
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
    if (line) return line.length > 160 ? `${line.slice(0, 157)}...` : line;
  }
  return "";
}

function stripMdExtension(value: string): string {
  return value.replace(/\.md$/i, "");
}

function sanitizeSkillDirectoryName(value: string): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "skill";
}

function selectedParentDirectoryPrefix(paths: string[]): string | null {
  const segments = paths.map((path) => path.split(/[\\/]+/).filter(Boolean));
  const firstSegments = new Set(segments.map((parts) => parts[0]).filter(Boolean));
  if (firstSegments.size !== 1) return null;

  const hasRootSkill = segments.some(
    (parts) =>
      parts.length === 2 &&
      parts[1]?.toLowerCase() === SKILL_FILENAME.toLowerCase(),
  );
  if (hasRootSkill) return null;

  const hasNestedSkill = segments.some(
    (parts) =>
      parts.length >= 3 &&
      parts.at(-1)?.toLowerCase() === SKILL_FILENAME.toLowerCase(),
  );
  return hasNestedSkill ? [...firstSegments][0] : null;
}

function stripFirstPathSegment(path: string): string {
  return path.split(/[\\/]+/).filter(Boolean).slice(1).join("/");
}
