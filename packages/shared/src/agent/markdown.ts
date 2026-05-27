const MARKDOWN_PATTERNS = [
  /^#{1,6}[ \t]+\S/m,
  /^[ \t]{0,3}>\s+\S/m,
  /^[ \t]{0,3}[-*+]\s+\S/m,
  /^[ \t]{0,3}\d+\.\s+\S/m,
  /```[\s\S]*?```/,
  /(^|[\s([{:])`[^`\n]+`(?=$|[\s.,;:!?)}\]])/,
  /!\[[^\]\n]*]\([^)]+\)/,
  /\[[^\]\n]+]\((?:https?:\/\/|mailto:|\/|#)[^)]+\)/,
  /\*\*[^*\n]+?\*\*/,
  /^\|.+\|\s*\n\|?[ \t]*:?-{3,}:?[ \t]*(\|[ \t]*:?-{3,}:?[ \t]*)+\|?\s*$/m,
];

export function looksLikeMarkdown(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return MARKDOWN_PATTERNS.some((pattern) => pattern.test(trimmed));
}
