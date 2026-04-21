import type { AgentStepLog } from "@/hooks/use-agents";

export type FeedEntry =
  | { type: "tool"; call: AgentStepLog; result?: AgentStepLog }
  | { type: "log"; entry: AgentStepLog };

function getLogKey(entry: AgentStepLog): string {
  return `${entry.step}:${entry.type}`;
}

function getTypeRank(entry: AgentStepLog): number {
  switch (entry.type) {
    case "tool_call":
      return 0;
    case "thinking":
      return 1;
    case "text":
      return 2;
    case "error":
      return 3;
    case "tool_result":
      return 4;
    default:
      return 5;
  }
}

function mergeLogs(storedLogs: AgentStepLog[], liveLogs: AgentStepLog[]): AgentStepLog[] {
  const merged = new Map<string, AgentStepLog>();

  for (const entry of storedLogs) {
    merged.set(getLogKey(entry), entry);
  }

  for (const entry of liveLogs) {
    merged.set(getLogKey(entry), entry);
  }

  return [...merged.values()].sort((a, b) => {
    const timestampDiff = new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime();
    if (timestampDiff !== 0) return timestampDiff;

    const stepDiff = a.step - b.step;
    if (stepDiff !== 0) return stepDiff;

    return getTypeRank(a) - getTypeRank(b);
  });
}

export function buildFeedEntries(storedLogs: AgentStepLog[] = [], liveLogs: AgentStepLog[] = []): FeedEntry[] {
  const logs = mergeLogs(storedLogs, liveLogs);
  const result: FeedEntry[] = [];
  const toolIndexByStep = new Map<number, number>();

  for (const entry of logs) {
    if (entry.type === "tool_call") {
      toolIndexByStep.set(entry.step, result.length);
      result.push({ type: "tool", call: entry });
    } else if (entry.type === "tool_result") {
      const idx = toolIndexByStep.get(entry.step);
      if (idx !== undefined) {
        const existing = result[idx];
        if (existing.type === "tool") {
          result[idx] = { type: "tool", call: existing.call, result: entry };
        }
        toolIndexByStep.delete(entry.step);
      }
    } else {
      result.push({ type: "log", entry });
    }
  }

  return result;
}
