import {
  SKILL_FILENAME,
  WORKSPACE_SKILLS_DIR,
  parseSkillMarkdownSummary,
  skillDirectoryNameFromName,
  skillFallbackNameFromPath,
  type WorkspaceSkillSummary,
} from "@liaoran/shared/files/workspace-skills";
import {
  getUploadRelativePath,
  withUploadRelativePath,
  type WorkspaceUploadFile,
} from "./workspace-upload";

export {
  SKILL_FILENAME,
  WORKSPACE_SKILLS_DIR,
  parseSkillMarkdownSummary,
  skillFallbackNameFromPath,
  type WorkspaceSkillSummary,
};

export async function prepareSkillFileUpload(
  file: File,
): Promise<WorkspaceUploadFile> {
  const markdown = await file.text();
  const fallbackName = stripMdExtension(file.name);
  const summary = parseSkillMarkdownSummary(markdown, fallbackName);
  const dir = skillDirectoryNameFromName(summary.name || fallbackName);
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

function stripMdExtension(value: string): string {
  return value.replace(/\.md$/i, "");
}

function selectedParentDirectoryPrefix(paths: string[]): string | null {
  const segments = paths.map((path) => path.split(/[\\/]+/).filter(Boolean));
  const firstSegments = new Set(
    segments.map((parts) => parts[0]).filter(Boolean),
  );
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
  return path
    .split(/[\\/]+/)
    .filter(Boolean)
    .slice(1)
    .join("/");
}
