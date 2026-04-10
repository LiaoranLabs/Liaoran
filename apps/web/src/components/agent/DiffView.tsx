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

export function DiffView({ filePath, oldText, newText }: DiffViewProps) {
  const diff = useMemo(() => computeDiff(oldText, newText), [oldText, newText]);
  const removed = diff.filter((l) => l.type === "removed").length;
  const added = diff.filter((l) => l.type === "added").length;

  return (
    <div className="rounded-md border border-border overflow-hidden text-xs">
      <div className="flex items-center justify-between bg-muted/50 px-3 py-1.5 border-b border-border">
        <span className="font-mono text-muted-foreground truncate">{filePath}</span>
        <span className="shrink-0 ml-2">
          {removed > 0 && <span className="text-red-400">-{removed}</span>}
          {removed > 0 && added > 0 && " "}
          {added > 0 && <span className="text-green-400">+{added}</span>}
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse font-mono">
          <tbody>
            {diff.map((line, idx) => (
              <tr
                key={idx}
                className={cn(
                  line.type === "removed" && "bg-red-500/10",
                  line.type === "added" && "bg-green-500/10",
                )}
              >
                <td className="w-8 select-none text-right pr-2 text-muted-foreground/50 border-r border-border">
                  {line.oldNum ?? ""}
                </td>
                <td className="w-8 select-none text-right pr-2 text-muted-foreground/50 border-r border-border">
                  {line.newNum ?? ""}
                </td>
                <td className="w-4 select-none text-center text-muted-foreground">
                  {line.type === "removed" ? "-" : line.type === "added" ? "+" : " "}
                </td>
                <td className="pl-2 pr-4 whitespace-pre">{line.text || " "}</td>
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
    <div className="rounded-md border border-border overflow-hidden text-xs">
      <div className="flex items-center justify-between bg-muted/50 px-3 py-1.5 border-b border-border">
        <span className="font-mono text-muted-foreground truncate">{filePath}</span>
        <span className="text-green-400 shrink-0 ml-2">NEW ({lines.length} lines)</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse font-mono">
          <tbody>
            {lines.map((line, idx) => (
              <tr key={idx} className="bg-green-500/5">
                <td className="w-8 select-none text-right pr-2 text-muted-foreground/50 border-r border-border">
                  {idx + 1}
                </td>
                <td className="pl-3 pr-4 whitespace-pre">{line || " "}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
