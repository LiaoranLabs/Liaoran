/**
 * GFM task-list checkbox toggling against the SOURCE markdown.
 *
 * The renderer is the only real GFM parser, so callers pass the
 * 1-based source line of the task item (react-markdown exposes it as
 * `node.position` on the rendered `<li>`). This verifies that line
 * looks like a task item and flips its checkbox — no re-parsing, no
 * ordinal counting that could drift from the renderer on GFM edge
 * cases (blockquoted items, indented code blocks, fences).
 */

// `- [ ] item`, `* [x] item`, `3. [X] item` — with optional `>` quote
// prefixes and indentation for nested/quoted items. GFM requires
// whitespace (or end of line) after `]`.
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
