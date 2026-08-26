import { formatLocalTime } from "../util/date.ts";



export interface AgentStepLog {
  step: number;
  type: "text" | "tool_call" | "tool_result" | "error";
  toolName?: string;
  args?: Record<string, unknown>;
  result?: string;
  text?: string;
  timestamp: string;
}


export interface WorkspaceBinding {
  projectId: string | null;
  projectName: string | null;
}

export function formatStepTimestamp(timestamp: string): string {
  const d = new Date(timestamp);
  return formatLocalTime(d, { seconds: true });
}
