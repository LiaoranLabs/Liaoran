import { useMemo } from "react";
import { cn } from "@/lib/utils";

interface DiffViewProps {
  filePath: string;
  oldText: string;
  newText: string;
}

interface DiffLine {
  type: "unchanged" | "removed" | "added";
  oldNum?: number;
  newNum?: number;
  text: string;
}

function computeDiff(oldText: string, newText: string): DiffLine[] {
  const oldLines = oldText.split("\n");
  const newLines = newText.split("\n");

  const m = oldLines.length;
  const n = newLines.length;

  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array(n + 1).fill(0),
  );
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] =
        oldLines[i - 1] === newLines[j - 1]
          ? dp[i - 1][j - 1] + 1
          : Math.max(dp[i - 1][j], dp[i][j - 1]);
    }
  }

  let i = m,
    j = n;
  const result: DiffLine[] = [];
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && oldLines[i - 1] === newLines[j - 1]) {
      result.push({
        type: "unchanged",
        oldNum: i,
        newNum: j,
        text: oldLines[i - 1],
      });
      i--;
      j--;
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      result.push({ type: "added", newNum: j, text: newLines[j - 1] });
      j--;
    } else {
      result.push({ type: "removed", oldNum: i, text: oldLines[i - 1] });
      i--;
    }
  }

  return result.reverse();
}

function DiffContent({ text }: { text: string }) {
  if (text.length === 0) {
    return (
      <span className="italic text-muted-foreground/60">␠ empty line</span>
    );
  }

  return <span className="whitespace-pre-wrap break-all">{text}</span>;
}

function getRowClasses(type: DiffLine["type"]) {
  switch (type) {
    case "removed":
      return "bg-diff-removed border-l-2 border-l-diff-removed-marker";
    case "added":
      return "bg-diff-added border-l-2 border-l-diff-added-marker";
    default:
      return "border-l-2 border-l-transparent";
  }
}

function getGutterClasses(type: DiffLine["type"]) {
  switch (type) {
    case "removed":
      return "bg-danger-subtle text-danger-foreground";
    case "added":
      return "bg-success-subtle text-success-foreground";
    default:
      return "bg-muted/20 text-muted-foreground/60";
  }
}

function getMarker(type: DiffLine["type"]) {
  if (type === "removed") return "−";
  if (type === "added") return "+";
  return "·";
}

export function DiffView({ filePath, oldText, newText }: DiffViewProps) {
  const diff = useMemo(() => computeDiff(oldText, newText), [oldText, newText]);
  const { removed, added } = useMemo(() => {
    let removed = 0;
    let added = 0;
    for (const line of diff) {
      if (line.type === "removed") removed++;
      else if (line.type === "added") added++;
    }
    return { removed, added };
  }, [diff]);

  return (
    <div className="overflow-hidden rounded-md border border-tool-border bg-tool-surface text-xs">
      <div className="flex items-baseline gap-2 border-b border-tool-border px-3 py-1">
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-tool-foreground">
          {filePath}
        </span>
        <span className="flex shrink-0 items-baseline gap-2 text-[11px] text-tool-muted">
          <span>
            {diff.length} line{diff.length !== 1 ? "s" : ""}
          </span>
          {removed > 0 && (
            <span className="text-danger-foreground">−{removed}</span>
          )}
          {added > 0 && (
            <span className="text-success-foreground">+{added}</span>
          )}
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[320px] border-separate border-spacing-0 font-mono text-xs leading-4">
          <tbody>
            {diff.map((line, idx) => (
              <tr
                key={idx}
                className={cn("align-top", getRowClasses(line.type))}
              >
                <td
                  className={cn(
                    "w-px select-none whitespace-nowrap border-b border-border/60 pl-2 pr-1 py-px text-right tabular-nums",
                    getGutterClasses(line.type),
                  )}
                >
                  {line.oldNum ?? ""}
                </td>
                <td
                  className={cn(
                    "w-px select-none whitespace-nowrap border-b border-l border-border/60 pl-1.5 pr-1 py-px text-right tabular-nums",
                    getGutterClasses(line.type),
                  )}
                >
                  {line.newNum ?? ""}
                </td>
                <td
                  className={cn(
                    "w-px select-none whitespace-nowrap border-b border-l border-border/60 px-1 py-px text-center font-semibold",
                    getGutterClasses(line.type),
                  )}
                >
                  {getMarker(line.type)}
                </td>
                <td className="border-b border-l border-border/60 px-2 py-px text-foreground">
                  <DiffContent text={line.text} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface FileContentViewProps {
  filePath: string;
  content: string;
}

export function FileContentView({ filePath, content }: FileContentViewProps) {
  const lines = content.split("\n");

  return (
    <div className="overflow-hidden rounded-md border border-tool-border bg-tool-surface text-xs">
      <div className="flex items-baseline gap-2 border-b border-tool-border px-3 py-1">
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-tool-foreground">
          {filePath}
        </span>
        <span className="shrink-0 text-[11px] text-tool-muted">
          {lines.length} line{lines.length !== 1 ? "s" : ""} · new
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 font-mono text-xs leading-4">
          <tbody>
            {lines.map((line, idx) => (
              <tr key={idx} className="align-top">
                <td className="w-px select-none whitespace-nowrap pl-2 pr-2 py-px text-right align-top tabular-nums text-tool-muted">
                  {idx + 1}
                </td>
                <td className="pr-3 py-px text-tool-foreground">
                  <DiffContent text={line} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
