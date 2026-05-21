import { useMemo } from "react";
import { FileCode2 } from "lucide-react";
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

  // Simple LCS-based diff
  const m = oldLines.length;
  const n = newLines.length;

  // Build LCS table
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = oldLines[i - 1] === newLines[j - 1]
        ? dp[i - 1][j - 1] + 1
        : Math.max(dp[i - 1][j], dp[i][j - 1]);
    }
  }

  // Backtrack to build diff
  let i = m, j = n;
  const result: DiffLine[] = [];
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && oldLines[i - 1] === newLines[j - 1]) {
      result.push({ type: "unchanged", oldNum: i, newNum: j, text: oldLines[i - 1] });
      i--; j--;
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

function ChangeCount({ count, variant }: { count: number; variant: "removed" | "added" }) {
  if (count === 0) return null;

  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 font-medium",
        variant === "removed"
          ? "border-status-blocked-border bg-status-blocked text-status-blocked-foreground"
          : "border-success-border bg-success text-success-foreground",
      )}
    >
      {variant === "removed" ? `-${count}` : `+${count}`}
    </span>
  );
}

function DiffContent({ text }: { text: string }) {
  if (text.length === 0) {
    return <span className="italic text-muted-foreground/60">␠ empty line</span>;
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
  const removed = diff.filter((line) => line.type === "removed").length;
  const added = diff.filter((line) => line.type === "added").length;

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-background text-xs shadow-sm">
      <div className="flex items-start justify-between gap-3 border-b border-border bg-muted/40 px-3 py-2.5">
        <div className="flex min-w-0 items-start gap-2.5">
          <div className="mt-0.5 rounded-md border border-border bg-background p-1 text-muted-foreground">
            <FileCode2 className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0">
            <div className="truncate font-mono text-xs text-foreground">{filePath}</div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              {diff.length} line{diff.length !== 1 ? "s" : ""} in preview
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <ChangeCount count={removed} variant="removed" />
          <ChangeCount count={added} variant="added" />
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] border-separate border-spacing-0 font-mono text-xs leading-4">
          <tbody>
            {diff.map((line, idx) => (
              <tr key={idx} className={cn("align-top", getRowClasses(line.type))}>
                <td
                  className={cn(
                    "w-11 select-none border-b border-border/60 px-2 py-0.5 text-right tabular-nums",
                    getGutterClasses(line.type),
                  )}
                >
                  {line.oldNum ?? ""}
                </td>
                <td
                  className={cn(
                    "w-11 select-none border-b border-l border-border/60 px-2 py-0.5 text-right tabular-nums",
                    getGutterClasses(line.type),
                  )}
                >
                  {line.newNum ?? ""}
                </td>
                <td
                  className={cn(
                    "w-8 select-none border-b border-l border-border/60 px-2 py-0.5 text-center text-xs font-semibold",
                    getGutterClasses(line.type),
                  )}
                >
                  {getMarker(line.type)}
                </td>
                <td className="border-b border-l border-border/60 px-3 py-1 text-foreground">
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
    <div className="overflow-hidden rounded-lg border border-border bg-background text-xs shadow-sm">
      <div className="flex items-start justify-between gap-3 border-b border-border bg-muted/40 px-3 py-2.5">
        <div className="flex min-w-0 items-start gap-2.5">
          <div className="mt-0.5 rounded-md border border-border bg-background p-1 text-muted-foreground">
            <FileCode2 className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0">
            <div className="truncate font-mono text-xs text-foreground">{filePath}</div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              {lines.length} line{lines.length !== 1 ? "s" : ""} in file
            </div>
          </div>
        </div>
        <span className="inline-flex shrink-0 items-center rounded-full border border-success-border bg-success px-2 py-0.5 font-medium text-success-foreground">
          NEW
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[420px] border-separate border-spacing-0 font-mono text-xs leading-4">
          <tbody>
            {lines.map((line, idx) => (
              <tr key={idx} className="align-top border-l-2 border-l-diff-added-marker bg-diff-added-subtle">
                <td className="w-11 select-none border-b border-border/60 bg-diff-added-subtle px-2 py-0.5 text-right tabular-nums text-diff-added-foreground">
                  {idx + 1}
                </td>
                <td className="w-8 select-none border-b border-l border-border/60 bg-diff-added-subtle px-2 py-0.5 text-center text-xs font-semibold text-diff-added-foreground">
                  +
                </td>
                <td className="border-b border-l border-border/60 px-3 py-1 text-foreground">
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
