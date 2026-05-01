import type { AgentStepLog } from "@/stores/agent-logs";

export interface ToolRenderer {
  /** Format the command summary shown on the tool call line. */
  formatCommand?: (args: Record<string, unknown>) => string;
  /** Collapse the result by default. */
  foldByDefault?: boolean;
  /** Render a custom result view instead of raw text. */
  renderResult?: (call: AgentStepLog, result?: AgentStepLog) => React.ReactNode | null;
  /** Colorize a single line of output. */
  colorizeLine?: (line: string) => React.ReactNode;
  /** Preserve whitespace alignment (horizontal scroll instead of wrap). */
  preserveFormatting?: boolean;
}
