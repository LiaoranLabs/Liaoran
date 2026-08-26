




const TASK_ITEM =
  /^((?:\s*>)*\s*(?:[-*+]|\d{1,9}[.)])\s+\[)([ xX])(\](?:\s|$))/;

export function toggleMarkdownTaskCheckboxAtLine(
  markdown: string,
  line: number,
): string | null {
  const lines = markdown.split("\n");
  const target = lines[line - 1];
  if (target === undefined || !TASK_ITEM.test(target)) return null;
  lines[line - 1] = target.replace(
    TASK_ITEM,
    (_all, pre: string, mark: string, post: string) =>
      pre + (mark === " " ? "x" : " ") + post,
  );
  return lines.join("\n");
}
