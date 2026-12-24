export const TOOL_PREVIEW_LINES = 12;
export const TOOL_PREVIEW_ITEMS = 5;

export function toolTextPreview(
  text: string,
  limit: number,
  charsPerLine = 400,
) {
  const visible = text
    .slice(0, limit * charsPerLine)
    .split("\n", limit)
    .join("\n");
  return { text: visible, hasMore: visible.length < text.length };
}

export interface ToolDiffLine {
  type: "unchanged" | "removed" | "added";
  oldNum?: number;
  newNum?: number;
  text: string;
}

export function toolDiff(oldText: string, newText: string) {
  const before = oldText ? oldText.split("\n") : [];
  const after = newText ? newText.split("\n") : [];
  const m = before.length;
  const n = after.length;
  const approximate = m * n > 250_000;
  let lines: ToolDiffLine[] = [];
  if (approximate || m === 0 || n === 0) {
    lines = [
      ...before.map((text, index): ToolDiffLine => ({
        type: "removed",
        oldNum: index + 1,
        text,
      })),
      ...after.map((text, index): ToolDiffLine => ({
        type: "added",
        newNum: index + 1,
        text,
      })),
    ];
  } else {
    const table = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        table[i][j] =
          before[i - 1] === after[j - 1]
            ? table[i - 1][j - 1] + 1
            : Math.max(table[i - 1][j], table[i][j - 1]);
      }
    }
    let i = m;
    let j = n;
    while (i > 0 || j > 0) {
      if (i > 0 && j > 0 && before[i - 1] === after[j - 1]) {
        lines.push({
          type: "unchanged",
          oldNum: i,
          newNum: j,
          text: before[i - 1],
        });
        i--;
        j--;
      } else if (j > 0 && (i === 0 || table[i][j - 1] >= table[i - 1][j])) {
        lines.push({ type: "added", newNum: j, text: after[j - 1] });
        j--;
      } else {
        lines.push({ type: "removed", oldNum: i, text: before[i - 1] });
        i--;
      }
    }
    lines.reverse();
  }
  const added = lines.filter((line) => line.type === "added").length;
  const removed = lines.filter((line) => line.type === "removed").length;
  if (added || removed) {
    const visible: ToolDiffLine[] = [];
    let last = -1;
    for (let index = 0; index < lines.length; index++) {
      if (lines[index].type === "unchanged") continue;
      const start = Math.max(last + 1, index - 3);
      const end = Math.min(lines.length - 1, index + 3);
      if (start > last + 1) visible.push({ type: "unchanged", text: "…" });
      visible.push(...lines.slice(start, end + 1));
      last = end;
    }
    lines = visible;
  }
  return { lines, added, removed, approximate };
}
