import {
  SKILL_FILENAME,
  parseSkillMarkdownSummary,
  skillDirectoryNameFromName,
} from "@liaoran/shared/files/workspace-skills";

export function skillUploadRelativePathFromMarkdown(
  markdown: string,
  fileName: string,
): string {
  const fallbackName = stripMdExtension(fileName || SKILL_FILENAME);
  const summary = parseSkillMarkdownSummary(markdown, fallbackName);
  const dir = skillDirectoryNameFromName(summary.name || fallbackName);
  return `${dir}/${SKILL_FILENAME}`;
}

function stripMdExtension(value: string): string {
  return value.replace(/\.md$/i, "");
}
