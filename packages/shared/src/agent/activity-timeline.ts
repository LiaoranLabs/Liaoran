import type { TranslationKey } from "../locales/schema.ts";
import {
  getAgentRunDisplayName,
  type AgentDisplayCandidate,
} from "./display-name.ts";

/**
 * The task activity feed: comments and run lifecycle events interleaved
 * chronologically. Events are derived from agent_tasks timestamps — no
 * extra storage; agent-chat rows are conversations, not runs, and stay
 * hidden. Web and mobile render the same feed from this one builder.
 */

/** Long threads collapse to this recent tail; one tap restores history. */
export const TIMELINE_VISIBLE_TAIL = 10;

export type ActivityTimelineEventKind = "started" | "completed" | "failed";

export const TIMELINE_EVENT_LABEL_KEYS: Record<
  ActivityTimelineEventKind,
  TranslationKey
> = {
  started: "task.detail.timeline.runStarted",
  completed: "task.detail.timeline.runCompleted",
  failed: "task.detail.timeline.runFailed",
};

export interface ActivityRunRow {
  id: string;
  agentId: string;
  agentName?: string | null;
  kind: string;
  status: string;
  startedAt?: string | Date | null;
  completedAt?: string | Date | null;
}

export type ActivityTimelineItem<C> =
  | { type: "comment"; key: string; ts: number; comment: C }
  | {
      type: "event";
      key: string;
      ts: number;
      runId: string;
      icon: ActivityTimelineEventKind;
      label: string;
    };

export function buildActivityTimeline<
  C extends { id: string; createdAt: string | Date },
  R extends ActivityRunRow,
>(options: {
  comments: readonly C[];
  runs: readonly R[];
  agents: readonly (AgentDisplayCandidate & { id: string })[];
  localizedLiaoranName: string;
  formatEventLabel: (labelKey: TranslationKey, name: string) => string;
}): ActivityTimelineItem<C>[] {
  const { comments, runs, agents, localizedLiaoranName, formatEventLabel } =
    options;
  const items: ActivityTimelineItem<C>[] = comments.map((comment) => ({
    type: "comment",
    key: `c:${comment.id}`,
    ts: new Date(comment.createdAt).getTime(),
    comment,
  }));
  const agentsById = new Map(agents.map((agent) => [agent.id, agent]));
  for (const run of runs) {
    if (run.kind === "agent-chat") continue;
    const agent = agentsById.get(run.agentId);
    const name = getAgentRunDisplayName(
      run,
      agent,
      localizedLiaoranName,
      run.kind,
    );
    if (run.startedAt) {
      items.push({
        type: "event",
        key: `e:${run.id}:start:${run.startedAt}`,
        ts: new Date(run.startedAt).getTime(),
        runId: run.id,
        icon: "started",
        label: formatEventLabel(TIMELINE_EVENT_LABEL_KEYS.started, name),
      });
    }
    if (
      run.completedAt &&
      (run.status === "completed" || run.status === "failed")
    ) {
      const icon = run.status === "completed" ? "completed" : "failed";
      items.push({
        type: "event",
        key: `e:${run.id}:end:${run.completedAt}`,
        ts: new Date(run.completedAt).getTime(),
        runId: run.id,
        icon,
        label: formatEventLabel(TIMELINE_EVENT_LABEL_KEYS[icon], name),
      });
    }
  }
  return items.sort((a, b) => a.ts - b.ts);
}

/** The most recently finished execution run, for "last run ✓/✗" lines. */
export function lastFinishedRun<R extends ActivityRunRow>(
  runs: readonly R[],
): R | null {
  let latest: R | null = null;
  let latestTs = -1;
  for (const run of runs) {
    if (run.kind === "agent-chat") continue;
    if (run.status !== "completed" && run.status !== "failed") continue;
    if (!run.completedAt) continue;
    const ts = new Date(run.completedAt).getTime();
    if (ts > latestTs) {
      latest = run;
      latestTs = ts;
    }
  }
  return latest;
}
