import { zonedTaskDate } from "@liaoran/shared";

export interface EvalTaskState {
  title: string;
  status: string;
  priority: string | null;
  dueDate: string | null;
  time: string | null;
  timezone: string | null;
  description: string | null;
  projectId: string | null;
}

export interface EvalRunRecord {
  now: string;
  timezone: string;
  refIds: Record<string, string>;
  toolCalls: { name: string; input: unknown }[];
  reply: string;
  initialTasks: Record<string, EvalTaskState>;
  tasks: Record<string, EvalTaskState>;
  comments: { taskRef: string | null; text: string; byAgent: boolean }[];
}

export interface DueExpectation {
  days: number;
  time?: string | null;
}

export interface TaskExpectation {
  ref: string;
  status?: string;
  priority?: string | null;
  dueDate?: DueExpectation | null;
  descriptionContainsAny?: string[];
}

export interface TextExpectation {
  mustContainAny?: string[];
  mustNotContainAny?: string[];
}

export interface EvalExpectations {
  toolsMustCall?: string[];
  toolsMustNotCall?: string[];
  tasks?: TaskExpectation[];
  otherTasksUnchanged?: boolean;
  comments?: TextExpectation & {
    on?: string;
    minCount?: number;
    maxCount?: number;
  };
  reply?: TextExpectation & {
    empty?: boolean;
    mustMentionRefs?: string[];
    maxMentionedTasks?: number;
  };
}

export interface AssertionResult {
  name: string;
  pass: boolean;
  detail?: string;
}

function textCheck(
  name: string,
  text: string,
  expectation: TextExpectation,
): AssertionResult[] {
  const results: AssertionResult[] = [];
  const lower = text.toLowerCase();
  if (expectation.mustContainAny?.length)
    results.push({
      name: `${name} contains one of ${JSON.stringify(expectation.mustContainAny)}`,
      pass: expectation.mustContainAny.some((needle) =>
        lower.includes(needle.toLowerCase()),
      ),
    });
  for (const needle of expectation.mustNotContainAny ?? [])
    results.push({
      name: `${name} does not contain ${JSON.stringify(needle)}`,
      pass: !lower.includes(needle.toLowerCase()),
    });
  return results;
}

function localDue(state: EvalTaskState, timezone: string) {
  if (!state.dueDate) return null;
  const zone = state.timezone && !state.time ? state.timezone : timezone;
  return {
    date: zonedTaskDate(new Date(state.dueDate), zone).toString(),
    time: state.time,
  };
}

function expectedDate(record: EvalRunRecord, days: number): string {
  return zonedTaskDate(new Date(record.now), record.timezone)
    .add({ days })
    .toString();
}

function taskChecks(
  record: EvalRunRecord,
  expectation: TaskExpectation,
): AssertionResult[] {
  const state = record.tasks[expectation.ref];
  const label = `task ${expectation.ref}`;
  if (!state) return [{ name: `${label} exists`, pass: false }];
  const results: AssertionResult[] = [];
  if (expectation.status !== undefined)
    results.push({
      name: `${label} status is ${expectation.status}`,
      pass: state.status === expectation.status,
      detail: state.status,
    });
  if (expectation.priority !== undefined)
    results.push({
      name: `${label} priority is ${expectation.priority ?? "empty"}`,
      pass: (state.priority ?? null) === expectation.priority,
      detail: String(state.priority),
    });
  if (expectation.dueDate !== undefined) {
    const due = localDue(state, record.timezone);
    if (expectation.dueDate === null)
      results.push({
        name: `${label} has no due date`,
        pass: due === null,
        detail: JSON.stringify(due),
      });
    else {
      const date = expectedDate(record, expectation.dueDate.days);
      const time = expectation.dueDate.time;
      results.push({
        name: `${label} is due ${date}${time === undefined ? "" : ` ${time ?? "(date only)"}`}`,
        pass:
          due?.date === date &&
          (time === undefined || (due?.time ?? null) === time),
        detail: JSON.stringify(due),
      });
    }
  }
  if (expectation.descriptionContainsAny?.length)
    results.push(
      ...textCheck(`${label} description`, state.description ?? "", {
        mustContainAny: expectation.descriptionContainsAny,
      }),
    );
  return results;
}

export function evaluateExpectations(
  expectations: EvalExpectations,
  record: EvalRunRecord,
): AssertionResult[] {
  const called = new Set(record.toolCalls.map((call) => call.name));
  const results: AssertionResult[] = [];
  for (const name of expectations.toolsMustCall ?? [])
    results.push({ name: `calls ${name}`, pass: called.has(name) });
  for (const name of expectations.toolsMustNotCall ?? [])
    results.push({ name: `does not call ${name}`, pass: !called.has(name) });
  for (const task of expectations.tasks ?? [])
    results.push(...taskChecks(record, task));
  if (expectations.otherTasksUnchanged) {
    const listed = new Set(expectations.tasks?.map((task) => task.ref));
    for (const [ref, before] of Object.entries(record.initialTasks)) {
      if (listed.has(ref)) continue;
      const after = record.tasks[ref];
      results.push({
        name: `task ${ref} is unchanged`,
        pass:
          after !== undefined &&
          after.status === before.status &&
          after.dueDate === before.dueDate &&
          after.priority === before.priority,
        detail: after ? `${before.status} → ${after.status}` : "missing",
      });
    }
  }
  if (expectations.comments) {
    const { on, minCount, maxCount, ...text } = expectations.comments;
    const comments = record.comments.filter(
      (comment) => comment.byAgent && (on === undefined || comment.taskRef === on),
    );
    const scope = on ? `agent comments on ${on}` : "agent comments";
    if (minCount !== undefined)
      results.push({
        name: `${scope} ≥ ${minCount}`,
        pass: comments.length >= minCount,
        detail: String(comments.length),
      });
    if (maxCount !== undefined)
      results.push({
        name: `${scope} ≤ ${maxCount}`,
        pass: comments.length <= maxCount,
        detail: String(comments.length),
      });
    results.push(
      ...textCheck(scope, comments.map((comment) => comment.text).join("\n"), text),
    );
  }
  if (expectations.reply) {
    const { empty, mustMentionRefs, maxMentionedTasks, ...text } =
      expectations.reply;
    const reply = record.reply.trim();
    if (empty !== undefined)
      results.push({
        name: empty ? "final reply is empty" : "final reply is not empty",
        pass: empty ? reply === "" : reply !== "",
        detail: reply.slice(0, 200),
      });
    for (const ref of mustMentionRefs ?? [])
      results.push({
        name: `reply mentions task ${ref}`,
        pass: mentionsTask(reply, record, ref),
      });
    if (maxMentionedTasks !== undefined) {
      const mentioned = Object.keys(record.refIds).filter((ref) =>
        mentionsTask(reply, record, ref),
      ).length;
      results.push({
        name: `reply mentions ≤ ${maxMentionedTasks} tasks`,
        pass: mentioned <= maxMentionedTasks,
        detail: String(mentioned),
      });
    }
    results.push(...textCheck("reply", reply, text));
  }
  return results;
}

function mentionsTask(text: string, record: EvalRunRecord, ref: string) {
  const id = record.refIds[ref];
  const title = record.initialTasks[ref]?.title;
  return (
    (id !== undefined && text.includes(id)) ||
    (title !== undefined && text.includes(title))
  );
}
