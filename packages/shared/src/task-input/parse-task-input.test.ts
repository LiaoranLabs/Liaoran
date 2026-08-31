import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { parseTaskInput } from "./parse-task-input.ts";

// Tiny vitest-style adapter over node:test so the assertions read the
// same way. node:test ships with Node 18+; vitest in this workspace is
// currently broken by pnpm install issues so we use the built-in
// runner to keep the tests CI-able.
const expect = <T>(actual: T) => ({
  toBe: (expected: T) => assert.strictEqual(actual, expected),
  toEqual: (expected: unknown) => assert.deepStrictEqual(actual, expected),
  toBeNull: () => assert.strictEqual(actual, null),
});

function expectLocalDate(
  actual: Date | null | undefined,
  expected: {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute?: number;
  },
) {
  assert.ok(actual, "expected a parsed due date");
  expect(actual.getFullYear()).toBe(expected.year);
  expect(actual.getMonth()).toBe(expected.month - 1);
  expect(actual.getDate()).toBe(expected.day);
  expect(actual.getHours()).toBe(expected.hour);
  expect(actual.getMinutes()).toBe(expected.minute ?? 0);
  // Date-only parses carry the end-of-day sentinel (23:59:59.999).
  const isDateOnlySentinel = expected.hour === 23 && expected.minute === 59;
  expect(actual.getSeconds()).toBe(isDateOnlySentinel ? 59 : 0);
  expect(actual.getMilliseconds()).toBe(isDateOnlySentinel ? 999 : 0);
}

// Stable reference date so chrono's "tomorrow" / "明天" land on a known
// day. 2026-05-19 is a Tuesday.
const REF = new Date("2026-05-19T12:00:00");

function summary(input: string) {
  const out = parseTaskInput(input, { refDate: REF });
  return {
    title: out.title,
    due: out.dueDate,
    priority: out.priority,
    labels: out.labelNames,
    contexts: out.contextNames,
    recurrence: out.recurrence,
    tokens: out.tokens.map((t) => `${t.kind}:${t.display}`),
  };
}

describe("parseTaskInput — semantics", () => {
  it("treats # as label and @ as context", () => {
    const out = parseTaskInput("Buy milk #shopping @errands", { refDate: REF });
    expect(out.labelNames).toEqual(["shopping"]);
    expect(out.contextNames).toEqual(["errands"]);
    expect(out.title).toBe("Buy milk");
  });

  it("collects multiple labels and contexts in order", () => {
    const out = parseTaskInput(
      "Plan trip #vacation @planning #research @reading",
      { refDate: REF },
    );
    expect(out.labelNames).toEqual(["vacation", "research"]);
    expect(out.contextNames).toEqual(["planning", "reading"]);
  });

  it("dedupes repeated names", () => {
    const out = parseTaskInput("x #a #a @b @b", { refDate: REF });
    expect(out.labelNames).toEqual(["a"]);
    expect(out.contextNames).toEqual(["b"]);
  });
});

describe("parseTaskInput — priority", () => {
  for (const [token, expected] of [
    ["p1", "urgent"],
    ["p2", "high"],
    ["p3", "medium"],
    ["p4", "low"],
  ] as const) {
    it(`'${token}' → ${expected}`, () => {
      const out = parseTaskInput(`do task ${token}`, { refDate: REF });
      expect(out.priority).toBe(expected);
      expect(out.title).toBe("do task");
    });
  }

  it("ignores p5+ and embedded p-digits", () => {
    expect(
      parseTaskInput("Foo p9 not-a-priority", { refDate: REF }).priority,
    ).toBeNull();
    expect(parseTaskInput("pong", { refDate: REF }).priority).toBeNull();
    expect(parseTaskInput("step1 stuff", { refDate: REF }).priority).toBeNull();
  });

  it("works at start of input", () => {
    expect(parseTaskInput("p3 do laundry", { refDate: REF }).priority).toBe(
      "medium",
    );
  });
});

describe("parseTaskInput — English dates", () => {
  it("keeps the parsed date phrase in the title", () => {
    const out = summary("Call mom tomorrow 3pm #personal @phone p1");
    expect(out.title).toBe("Call mom tomorrow 3pm");
    expectLocalDate(out.due, { year: 2026, month: 5, day: 20, hour: 15 });
  });

  it("parses 'tomorrow 3pm' with explicit time", () => {
    const out = summary("Call mom tomorrow 3pm");
    expect(out.title).toBe("Call mom tomorrow 3pm");
    expectLocalDate(out.due, { year: 2026, month: 5, day: 20, hour: 15 });
  });

  it("zeros the time when no time was given", () => {
    const out = summary("Plan trip in 3 weeks");
    expect(out.title).toBe("Plan trip in 3 weeks");
    expectLocalDate(out.due, {
      year: 2026,
      month: 6,
      day: 9,
      hour: 23,
      minute: 59,
    });
  });

  it("keeps leading date prepositions in the title", () => {
    expect(summary("Submit expense report by friday").title).toBe(
      "Submit expense report by friday",
    );
    expect(summary("Meet team on monday").title).toBe("Meet team on monday");
  });

  it("returns null when no date phrase is present", () => {
    const out = parseTaskInput("Read book", { refDate: REF });
    expect(out.dueDate).toBeNull();
    expect(out.title).toBe("Read book");
  });
});

describe("parseTaskInput — English recurrence", () => {
  for (const [phrase, expected] of [
    ["every day", "daily"],
    ["every weekday", "daily"],
    ["every week", "weekly"],
    ["every monday", "weekly"],
    ["every month", "monthly"],
    ["every year", "yearly"],
    ["every annually", "yearly"],
  ] as const) {
    it(`'${phrase}' → ${expected}`, () => {
      const out = parseTaskInput(`do ${phrase}`, { refDate: REF });
      expect(out.recurrence).toBe(expected);
    });
  }

  it("uses the next matching weekday as the recurrence anchor", () => {
    const out = parseTaskInput("Team standup every monday", { refDate: REF });
    expect(out.recurrence).toBe("weekly");
    expectLocalDate(out.dueDate, {
      year: 2026,
      month: 5,
      day: 25,
      hour: 23,
      minute: 59,
    });
    expect(out.title).toBe("Team standup");
  });

  it("keeps an explicit date instead of the generated recurrence anchor", () => {
    const out = parseTaskInput("Take vitamins every day tomorrow", {
      refDate: REF,
    });
    expect(out.recurrence).toBe("daily");
    expectLocalDate(out.dueDate, {
      year: 2026,
      month: 5,
      day: 20,
      hour: 23,
      minute: 59,
    });
  });
});

describe("parseTaskInput — Chinese", () => {
  it("parses Chinese dates via chrono.zh", () => {
    const out = summary("给妈妈打电话 明天下午三点");
    expect(out.title).toBe("给妈妈打电话 明天下午三点");
    expectLocalDate(out.due, { year: 2026, month: 5, day: 20, hour: 15 });
  });

  for (const [phrase, expected] of [
    ["每天", "daily"],
    ["每日", "daily"],
    ["每工作日", "daily"],
    ["每周", "weekly"],
    ["每星期", "weekly"],
    ["每周一", "weekly"],
    ["每星期五", "weekly"],
    ["每月", "monthly"],
    ["每年", "yearly"],
  ] as const) {
    it(`recurrence '${phrase}' → ${expected}`, () => {
      const out = parseTaskInput(`喝水 ${phrase}`, { refDate: REF });
      expect(out.recurrence).toBe(expected);
      expect(out.title).toBe("喝水");
    });
  }

  it("handles mixed Chinese + English tokens", () => {
    const out = parseTaskInput("买牛奶 明天 #购物 @超市 p1", { refDate: REF });
    expect(out.title).toBe("买牛奶 明天");
    expect(out.labelNames).toEqual(["购物"]);
    expect(out.contextNames).toEqual(["超市"]);
    expect(out.priority).toBe("urgent");
    expectLocalDate(out.dueDate, {
      year: 2026,
      month: 5,
      day: 20,
      hour: 23,
      minute: 59,
    });
  });

  it("supports Chinese label/context names alongside hash/at", () => {
    const out = parseTaskInput("整理 #工作 @电脑", { refDate: REF });
    expect(out.labelNames).toEqual(["工作"]);
    expect(out.contextNames).toEqual(["电脑"]);
    expect(out.title).toBe("整理");
  });

  it("uses the next matching weekday for '每周一'", () => {
    const out = parseTaskInput("团队站会 每周一", { refDate: REF });
    expect(out.recurrence).toBe("weekly");
    expectLocalDate(out.dueDate, {
      year: 2026,
      month: 5,
      day: 25,
      hour: 23,
      minute: 59,
    });
    expect(out.title).toBe("团队站会");
  });

  it("uses today as the due date for recurrence-only Chinese input", () => {
    const out = parseTaskInput("每天吃饭", { refDate: REF });
    expect(out.recurrence).toBe("daily");
    expectLocalDate(out.dueDate, {
      year: 2026,
      month: 5,
      day: 19,
      hour: 23,
      minute: 59,
    });
    expect(out.title).toBe("吃饭");
  });
});

describe("parseTaskInput — title strips metadata except dates", () => {
  // The capture screen saves `parsed.title` as `task.title` and stores
  // labels/contexts/priority/recurrence in their own fields. Dates are
  // parsed into `dueDate` but intentionally remain in the title. The
  // task list and detail screens read those fields directly — they
  // never re-parse the title. These cases pin the strip behaviour so
  // a regression here would otherwise only surface as "the user's
  // #label is now visible as plain text in their title".
  const cases: { input: string; expected: string }[] = [
    {
      input: "Call mom tomorrow 3pm #personal @phone p1",
      expected: "Call mom tomorrow 3pm",
    },
    { input: "买牛奶 明天 #购物 @超市 p1", expected: "买牛奶 明天" },
    {
      input: "Plan trip in 3 weeks #vacation @planning @research",
      expected: "Plan trip in 3 weeks",
    },
    { input: "团队站会 每周一 #工作", expected: "团队站会" },
    { input: "  #only-tags  @here  p2  ", expected: "" },
    { input: "Single word", expected: "Single word" },
  ];
  for (const { input, expected } of cases) {
    it(`'${input}' → title '${expected}'`, () => {
      const out = parseTaskInput(input, { refDate: REF });
      expect(out.title).toBe(expected);
      // No raw non-date token text leaks back into the title.
      for (const t of out.tokens) {
        if (t.kind === "date") continue;
        assert.ok(
          !out.title.includes(t.text),
          `title '${out.title}' still contains token text '${t.text}'`,
        );
      }
    });
  }
});

describe("parseTaskInput — +project", () => {
  it("captures the project name and strips only the + from the title", () => {
    const out = parseTaskInput("+Work meeting tomorrow", { refDate: REF });
    expect(out.projectName).toBe("Work");
    // The project name stays in the title — only the marker is stripped.
    expect(out.title).toBe("Work meeting tomorrow");
    expectLocalDate(out.dueDate, {
      year: 2026,
      month: 5,
      day: 20,
      hour: 23,
      minute: 59,
    });
  });

  it("emits a project token whose display is the bare name", () => {
    const out = parseTaskInput("+Inbox triage", { refDate: REF });
    expect(out.tokens.map((t) => `${t.kind}:${t.display}`)).toEqual([
      "project:Inbox",
    ]);
  });

  it("last + wins when the user types multiple", () => {
    const out = parseTaskInput("+First then +Second draft", { refDate: REF });
    expect(out.projectName).toBe("Second");
    expect(out.title).toBe("First then Second draft");
  });

  it("requires a non-name boundary before the +", () => {
    // "1+2" shouldn't trip on the math operator.
    const out = parseTaskInput("Compute 1+2 result", { refDate: REF });
    expect(out.projectName).toBeNull();
    expect(out.title).toBe("Compute 1+2 result");
  });

  it("supports CJK project names", () => {
    const out = parseTaskInput("整理 +工作 @电脑", { refDate: REF });
    expect(out.projectName).toBe("工作");
    expect(out.contextNames).toEqual(["电脑"]);
    expect(out.title).toBe("整理 工作");
  });

  it("works alongside #label, @context, p1, date, and recurrence", () => {
    const out = parseTaskInput(
      "+Work weekly standup every monday #notes @meeting p2",
      { refDate: REF },
    );
    expect(out.projectName).toBe("Work");
    expect(out.labelNames).toEqual(["notes"]);
    expect(out.contextNames).toEqual(["meeting"]);
    expect(out.priority).toBe("high");
    expect(out.recurrence).toBe("weekly");
    expect(out.title).toBe("Work weekly standup");
  });
});

describe("parseTaskInput — fuzzy project match", () => {
  it("matches a known project name as a whole word, case-insensitive", () => {
    const out = parseTaskInput("Finish work report", {
      refDate: REF,
      knownProjects: ["Work"],
    });
    expect(out.projectName).toBe("Work");
    expect(out.title).toBe("Finish work report");
    expect(out.tokens.map((t) => t.kind)).toEqual(["project"]);
  });

  it("respects word boundaries for ASCII names (no substring match)", () => {
    const out = parseTaskInput("Build the framework", {
      refDate: REF,
      knownProjects: ["work"],
    });
    expect(out.projectName).toBeNull();
  });

  it("longest known name wins when several substrings match", () => {
    const out = parseTaskInput("Update the Work Tools doc", {
      refDate: REF,
      knownProjects: ["Work", "Work Tools"],
    });
    expect(out.projectName).toBe("Work Tools");
  });

  it("matches CJK names as a substring (no word boundary)", () => {
    const out = parseTaskInput("整理家务清单", {
      refDate: REF,
      knownProjects: ["家务"],
    });
    expect(out.projectName).toBe("家务");
    expect(out.title).toBe("整理家务清单");
  });

  it("explicit +marker always wins over a fuzzy candidate", () => {
    const out = parseTaskInput("+Work also mentions Personal", {
      refDate: REF,
      knownProjects: ["Personal", "Work"],
    });
    expect(out.projectName).toBe("Work");
    expect(out.title).toBe("Work also mentions Personal");
  });

  it("returns null projectName when no known name matches", () => {
    const out = parseTaskInput("Random task", {
      refDate: REF,
      knownProjects: ["Work", "Home"],
    });
    expect(out.projectName).toBeNull();
  });

  it("uses the canonical casing of the known name (not the user typed)", () => {
    const out = parseTaskInput("ship the WORK deliverable", {
      refDate: REF,
      knownProjects: ["Work"],
    });
    expect(out.projectName).toBe("Work");
  });

  it("works alongside the other tokens", () => {
    const out = parseTaskInput("ship the Work doc tomorrow #release p1", {
      refDate: REF,
      knownProjects: ["Work"],
    });
    expect(out.projectName).toBe("Work");
    expect(out.priority).toBe("urgent");
    expect(out.labelNames).toEqual(["release"]);
    expectLocalDate(out.dueDate, {
      year: 2026,
      month: 5,
      day: 20,
      hour: 23,
      minute: 59,
    });
    expect(out.title).toBe("ship the Work doc tomorrow");
  });
});

describe("parseTaskInput — new-name detection (capture autocreate)", () => {
  // The capture flow inserts a row for any #label / @context that
  // doesn't already exist before saving the task. The parser doesn't
  // do the insert itself, but it has to expose the names cleanly so
  // the caller can do the lookup + create. These cases pin that
  // contract.
  it("labelNames and contextNames preserve original casing", () => {
    const out = parseTaskInput("x #MixedCase @ALLCAPS", { refDate: REF });
    expect(out.labelNames).toEqual(["MixedCase"]);
    expect(out.contextNames).toEqual(["ALLCAPS"]);
  });

  it("emits CJK names verbatim (no transliteration)", () => {
    const out = parseTaskInput("做饭 #家务 @厨房", { refDate: REF });
    expect(out.labelNames).toEqual(["家务"]);
    expect(out.contextNames).toEqual(["厨房"]);
  });

  it("hash and at without a name aren't tokens (no empty-string labels)", () => {
    const out = parseTaskInput("Email # @ done", { refDate: REF });
    expect(out.labelNames).toEqual([]);
    expect(out.contextNames).toEqual([]);
    expect(out.title).toBe("Email # @ done");
  });
});

describe("parseTaskInput — combined cases", () => {
  it("handles the full canonical Todoist-style input", () => {
    const out = summary("Call mom tomorrow 3pm #personal @phone p1");
    expect(out.title).toBe("Call mom tomorrow 3pm");
    expectLocalDate(out.due, { year: 2026, month: 5, day: 20, hour: 15 });
    expect(out.priority).toBe("urgent");
    expect(out.labels).toEqual(["personal"]);
    expect(out.contexts).toEqual(["phone"]);
    expect(out.tokens).toEqual([
      "date:2026-05-20 15:00",
      "label:personal",
      "context:phone",
      "priority:Urgent",
    ]);
  });

  it("emits tokens in positional order", () => {
    const out = parseTaskInput("p2 #a x @b friday", { refDate: REF });
    expect(out.tokens.map((t) => t.kind)).toEqual([
      "priority",
      "label",
      "context",
      "date",
    ]);
  });

  it("returns empty results for an empty input", () => {
    const out = parseTaskInput("", { refDate: REF });
    expect(out.title).toBe("");
    expect(out.tokens).toEqual([]);
    expect(out.dueDate).toBeNull();
  });
});

describe("parseTaskInput — past dates never auto-attach", () => {
  it("drops an explicit past reference and keeps it in the title", () => {
    const out = parseTaskInput("write minutes yesterday", { refDate: REF });
    expect(out.dueDate).toBeNull();
    expect(out.tokens).toEqual([]);
    expect(out.title).toBe("write minutes yesterday");
  });

  it("drops a Chinese past reference", () => {
    const out = parseTaskInput("补记 昨天", { refDate: REF });
    expect(out.dueDate).toBeNull();
    expect(out.title).toBe("补记 昨天");
  });

  it("keeps 'today' valid for the rest of the day (end-of-day sentinel)", () => {
    const out = parseTaskInput("pay rent today", { refDate: REF });
    expectLocalDate(out.dueDate, {
      year: 2026,
      month: 5,
      day: 19,
      hour: 23,
      minute: 59,
    });
  });
});
