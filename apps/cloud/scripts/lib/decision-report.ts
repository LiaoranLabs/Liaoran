import {
  DecisionAnswerSchema,
  SKIP_PROBABILITY_THRESHOLD,
  shouldSkipRecurringTask,
} from "../../src/lib/decision.ts";

/** Compare model answers and routing policy separately; failed requests fall back to run. */
export function summarizeExperiments(records: Array<{
  expected?: "run" | "skip";
  request: { input: { questions: Record<string, unknown> } };
  response?: unknown;
  error?: string;
}>, skipThreshold = SKIP_PROBABILITY_THRESHOLD) {
  const rows = new Map<string, {
    question: string; policy: string; total: number; correct: number;
    unnecessaryRuns: number; missedRuns: number; failures: number;
    skipThreshold?: number;
  }>();
  for (const record of records) {
    if (!record.expected) continue;
    for (const [key, question] of Object.entries(record.request.input.questions)) {
      const definition = question as { type?: string; criteria?: Record<string, unknown> };
      if (definition?.type !== "choice" || !definition.criteria?.run || !definition.criteria?.skip)
        continue;
      const answers = (record.response as { answers?: Record<string, unknown> } | undefined)?.answers;
      const answer = DecisionAnswerSchema.safeParse(answers?.[key]);
      const policies = {
        choice: answer.success && answer.data.choice === "skip",
        "skip >= 0.95": answer.success && answer.data.choice === "skip" && answer.data.probabilities.skip >= 0.95,
        "production thresholds": answer.success && shouldSkipRecurringTask(answer.data, skipThreshold),
      };
      for (const [policy, skip] of Object.entries(policies)) {
        const id = `${key}:${policy}`;
        const row = rows.get(id) ?? {
          question: key, policy, total: 0, correct: 0,
          unnecessaryRuns: 0, missedRuns: 0, failures: 0,
          ...(policy === "production thresholds" ? { skipThreshold } : {}),
        };
        row.total++;
        if (record.error || !answer.success) row.failures++;
        const action = skip ? "skip" : "run";
        if (action === record.expected) row.correct++;
        else if (skip) row.missedRuns++;
        else row.unnecessaryRuns++;
        rows.set(id, row);
      }
    }
  }
  return [...rows.values()];
}
