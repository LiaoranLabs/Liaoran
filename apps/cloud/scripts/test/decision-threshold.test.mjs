import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DecisionAnswerSchema,
  readDecisionSkipThreshold,
  shouldSkipRecurringTask,
} from "../../src/lib/decision.ts";

const answer = DecisionAnswerSchema.parse({
  type: "choice",
  choice: "skip",
  confidence: 0.2783,
  probabilities: { run: 0.2601, skip: 0.6678, uncertain: 0.0721 },
});

test("decision threshold defaults to 72% and accepts string or numeric configuration", () => {
  assert.equal(readDecisionSkipThreshold({}), 0.72);
  for (const value of [0, 0.65, 0.6678, 1]) {
    assert.equal(readDecisionSkipThreshold({ AI_DECISION_SKIP_THRESHOLD: value }), value);
    assert.equal(readDecisionSkipThreshold({ AI_DECISION_SKIP_THRESHOLD: ` ${value} ` }), value);
  }
});

test("invalid thresholds are rejected instead of being coerced to zero", () => {
  for (const value of ["", " ", "65%", "bad", "NaN", "Infinity", -0.1, 1.01, 65, NaN, Infinity, null, true, false, [], {}]) {
    assert.throws(
      () => readDecisionSkipThreshold({ AI_DECISION_SKIP_THRESHOLD: value }),
      /AI_DECISION_SKIP_THRESHOLD must be a number between 0 and 1/,
    );
  }
});

test("the sample skips at 65% and the exact boundary, but runs at higher thresholds", () => {
  assert.equal(shouldSkipRecurringTask(answer), false);
  assert.equal(shouldSkipRecurringTask(answer, 0.65), true);
  assert.equal(shouldSkipRecurringTask(answer, 0.6678), true);
  assert.equal(shouldSkipRecurringTask(answer, 0.6679), false);
  assert.equal(shouldSkipRecurringTask(answer, 1), false);
  assert.equal(shouldSkipRecurringTask({ ...answer, confidence: 0 }, 0.65), true);
});

test("lower thresholds still require the model to choose skip", () => {
  for (const choice of ["run", "uncertain"]) {
    const other = DecisionAnswerSchema.parse({
      ...answer,
      choice,
      probabilities: { run: 0.1, skip: 0.1, uncertain: 0.1, [choice]: 0.8 },
    });
    assert.equal(shouldSkipRecurringTask(other, 0), false);
  }
});
