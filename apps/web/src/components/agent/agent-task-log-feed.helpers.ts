import type { AgentStepLog } from "@/hooks/use-agents";

function stableValue(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

export function getAgentStepLogKey(entry: AgentStepLog): string {
  return [
    entry.step,
    entry.type,
    entry.toolName ?? "",
    entry.timestamp,
    stableValue(entry.args),
    entry.result ?? "",
    entry.text ?? "",
  ].join("::");
}

export function mergeAgentTaskLogs(storedLogs: AgentStepLog[] = [], liveLogs: AgentStepLog[] = []): AgentStepLog[] {
  if (storedLogs.length === 0) return liveLogs;
  if (liveLogs.length === 0) return storedLogs;

  const merged = new Map<string, AgentStepLog>();
  const orderedKeys: string[] = [];

  for (const entry of [...storedLogs, ...liveLogs]) {
    const key = getAgentStepLogKey(entry);
    if (!merged.has(key)) {
      orderedKeys.push(key);
    }
    merged.set(key, entry);
  }

  return orderedKeys.map((key) => merged.get(key)!).sort((a, b) => {
    if (a.step !== b.step) return a.step - b.step;
    return a.timestamp.localeCompare(b.timestamp);
  });
}
