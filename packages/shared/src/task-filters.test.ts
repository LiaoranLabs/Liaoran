import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Task } from "./schemas/index.ts";
import { TaskOwnerFilter, TaskOwnerFilterSelection, TaskOwnerFilterValue, TaskQueryInput } from "./schemas/index.ts";
import { taskDueDate } from "./task-schedule.ts";
import {
  DEFAULT_OPEN_TASK_STATUSES,
  DEFAULT_MOBILE_TASK_FILTERS,
  applyTaskFilterState,
  groupOverdueVsToday,
  isDefaultMobileTaskFilters,
  matchesAllTaskFilters,
  matchesTaskContexts,
  matchesTaskOwner,
  ownerFiltersForSpace,
  taskOwnerForMember,
  taskOwnerMemberId,
  overdueDropDueDate,
  rescheduleDateForTodayBucket,
  type MobileTaskFilterState,
} from "./task-filters.ts";

function task(overrides: Partial<Task> = {}): Task {
  const now = new Date("2026-05-01T00:00:00.000Z");
  return {
    id: "t1",
    title: "Task",
    status: "next",
    kind: "user",
    description: null,
    priority: null,
    energyLevel: null,
    isFocusedToday: false,
    dueDate: null,
    startDate: null,
    reviewAt: null,
    completedAt: null,
    recurrence: null,
    attachments: null,
    checklist: null,
    projectId: null,
    sectionId: null,
    parentTaskId: null,
    assigneeId: null,
    agentLastRunId: null,
    agentLastTouchedAt: null,
    agentReviewedAt: null,
    blockerReason: null,
    blockedBy: null,
    blocks: null,
    orderNums: null,
    createdAt: now,
    updatedAt: now,
    labels: [],
    ...overrides,
  } as Task;
}

function contextLabel(name: string): NonNullable<Task["labels"]>[number] {
  const now = new Date("2026-05-01T00:00:00.000Z");
  return {
    name,
    kind: "context",
    color: null,
    createdAt: now,
    updatedAt: now,
  };
}

function awaitingReview(overrides: Partial<Task> = {}): Task {
  return task({
    agentLastRunId: "run-1",
    agentLastTouchedAt: new Date("2026-05-04T10:00:00.000Z"),
    agentReviewedAt: null,
    ...overrides,
  });
}

function filters(
  overrides: Partial<MobileTaskFilterState>,
): MobileTaskFilterState {
  return {
    ...DEFAULT_MOBILE_TASK_FILTERS,
    ...overrides,
  };
}

describe("matchesAllTaskFilters", () => {
  it("uses selected dates for Today scope and overdue grouping across timezones", () => {
    const dateOnly = task({
      dueDate: taskDueDate("2026-09-24", null, "America/New_York"),
      time: null,
      timezone: "America/New_York",
    });
    const today = new Date(2026, 8, 24, 12);
    assert.deepEqual(
      applyTaskFilterState(
        [dateOnly],
        { dueDateBefore: "endOfToday" },
        filters({}),
        today,
      ),
      [dateOnly],
    );
    assert.deepEqual(groupOverdueVsToday([dateOnly], today), {
      overdue: [],
      today: [dateOnly],
    });
    assert.deepEqual(
      groupOverdueVsToday([dateOnly], new Date(2026, 8, 25, 12)),
      { overdue: [dateOnly], today: [] },
    );
  });
  it("keeps awaiting-review tasks when status filters exclude their status", () => {
    assert.equal(
      matchesAllTaskFilters(
        awaitingReview({ status: "done" }),
        filters({ statuses: ["next"] }),
      ),
      true,
    );
    assert.equal(
      matchesAllTaskFilters(
        task({ status: "done" }),
        filters({ statuses: ["next"] }),
      ),
      false,
    );
  });

  const excludingFilters: Array<[string, Partial<MobileTaskFilterState>]> = [
    ["status", { statuses: ["next"] }],
    ["project", { projectIds: ["p2"] }],
    ["section", { projectIds: ["p1"], sectionIds: ["s2"] }],
    ["priority", { priorities: ["high"] }],
    ["owner", { owner: "liaoran" }],
    ["energy", { energyLevels: ["high"] }],
    ["context", { contexts: ["@office"] }],
    ["label", { labels: ["work"] }],
    ["search", { search: "unrelated" }],
  ];

  for (const [axis, overrides] of excludingFilters) {
    it(`keeps awaiting-review tasks when the ${axis} filter excludes them`, () => {
      const details: Partial<Task> = {
        status: "done",
        projectId: "p1",
        sectionId: "s1",
        priority: "low",
        energyLevel: "low",
      };
      const selected = filters({ statuses: [], ...overrides });
      const options = { agents: [{ id: "liaoran", botConfig: {} }] };

      assert.equal(
        matchesAllTaskFilters(awaitingReview(details), selected, options),
        true,
      );
      assert.equal(
        matchesAllTaskFilters(task(details), selected, options),
        false,
      );
    });
  }

  it("resumes filtering after review and bypasses it again after a new agent change", () => {
    const pending = awaitingReview({ projectId: "p1", status: "done" });
    const selected = filters({
      statuses: ["next"],
      projectIds: ["p2"],
      sectionIds: ["s2"],
      priorities: ["high"],
      owner: "liaoran",
      energyLevels: ["high"],
      contexts: ["@office"],
      labels: ["work"],
      search: "unrelated",
    });

    assert.equal(
      matchesAllTaskFilters(pending, selected),
      true,
    );
    const reviewed = {
      ...pending,
      agentReviewedAt: pending.agentLastTouchedAt,
    };
    assert.equal(
      matchesAllTaskFilters(reviewed, selected),
      false,
    );
    assert.equal(
      matchesAllTaskFilters(
        { ...reviewed, agentLastTouchedAt: new Date("2026-05-05T10:00:00Z") },
        selected,
      ),
      true,
    );
  });

  it("keeps review tasks in the current page scope despite conflicting user filters", () => {
    const inside = awaitingReview({ id: "inside", projectId: "p1" });
    const outside = awaitingReview({ id: "outside", projectId: "p2" });
    const selected = filters({ projectIds: ["p2"], search: "unrelated" });
    const now = new Date("2026-05-04T12:00:00Z");

    assert.deepEqual(
      applyTaskFilterState([inside, outside], { projectId: "p1" }, selected, now),
      [inside],
    );
    assert.deepEqual(
      applyTaskFilterState(
        [{ ...inside, agentReviewedAt: inside.agentLastTouchedAt }, outside],
        { projectId: "p1" },
        selected,
        now,
      ),
      [],
    );
  });

  it("matches contexts from context labels", () => {
    assert.equal(
      matchesTaskContexts(task({ labels: [contextLabel("@home")] }), ["home"]),
      true,
    );
    assert.equal(
      matchesTaskContexts(task({ labels: [contextLabel("@office")] }), [
        "home",
      ]),
      false,
    );
  });
});

describe("task owner filter", () => {
  const agents = [
    { id: "liaoran", botConfig: {} },
    { id: "legacy-bot", botConfig: {} },
    { id: "human", botConfig: null },
  ];

  it("keeps both human and Liaoran tasks when all is explicitly selected", () => {
    assert.equal(
      matchesTaskOwner(task({ assigneeId: null }), "all", agents),
      true,
    );
    assert.equal(
      matchesTaskOwner(task({ assigneeId: "liaoran" }), "all", agents),
      true,
    );
  });

  it("classifies unassigned, human, and dangling assignees as mine", () => {
    assert.equal(
      matchesTaskOwner(task({ assigneeId: null }), "mine", agents),
      true,
    );
    assert.equal(
      matchesTaskOwner(task({ assigneeId: "human" }), "mine", agents),
      true,
    );
    assert.equal(
      matchesTaskOwner(task({ assigneeId: "missing" }), "mine", agents),
      true,
    );
  });

  it("classifies every known bot assignee as Liaoran-owned", () => {
    assert.equal(
      matchesTaskOwner(task({ assigneeId: "liaoran" }), "liaoran", agents),
      true,
    );
    assert.equal(
      matchesTaskOwner(task({ assigneeId: "legacy-bot" }), "liaoran", agents),
      true,
    );
    assert.equal(
      matchesTaskOwner(task({ assigneeId: "human" }), "liaoran", agents),
      false,
    );
  });

  it("matches only the current member in an organization", () => {
    const own = task({ id: "own", assigneeId: "human" });
    const others = [
      task({ id: "other", assigneeId: "other-member" }),
      task({ id: "unassigned", assigneeId: null }),
      task({ id: "removed", assigneeId: "missing" }),
      task({ id: "automation", assigneeId: "liaoran" }),
    ];
    assert.equal(matchesTaskOwner(own, "mine", agents, "human"), true);
    for (const other of others)
      assert.equal(matchesTaskOwner(other, "mine", agents, "human"), false);
    assert.deepEqual(
      applyTaskFilterState(
        [own, ...others],
        {},
        filters({ owner: "mine" }),
        new Date(),
        { agents, currentUserId: "human" },
      ).map((row) => row.id),
      ["own"],
    );
    assert.equal(matchesTaskOwner(others[0]!, "all", agents, "human"), true);
    assert.equal(matchesTaskOwner(others[3]!, "liaoran", agents, "human"), true);
    assert.equal(matchesTaskOwner(own, "liaoran", undefined, "human"), false);
    assert.equal(matchesTaskOwner(others[0]!, "liaoran", undefined, "human"), false);
  });

  it("does not let a past agent run change human ownership", () => {
    assert.equal(
      matchesTaskOwner(
        task({ assigneeId: null, agentLastRunId: "run-1" }),
        "mine",
        agents,
      ),
      true,
    );
  });

  it("filters a selected member independently from the current person and bot metadata", () => {
    const selected = taskOwnerForMember("other-member");
    const own = task({ id: "own", assigneeId: "human" });
    const other = task({ id: "other", assigneeId: "other-member" });
    const unassigned = task({ id: "unassigned", assigneeId: null });
    const bot = task({ id: "bot", assigneeId: "liaoran" });
    assert.equal(taskOwnerMemberId(selected), "other-member");
    assert.equal(taskOwnerMemberId("mine"), null);
    assert.equal(matchesTaskOwner(other, selected, undefined, "human"), true);
    for (const candidate of [own, unassigned, bot])
      assert.equal(matchesTaskOwner(candidate, selected, agents, "human"), false);
    assert.deepEqual(
      applyTaskFilterState([own, other, unassigned, bot], {}, filters({ owner: selected }), new Date(), { agents, currentUserId: "human" }).map((row) => row.id),
      ["other"],
    );
    assert.equal(matchesTaskOwner(task({ assigneeId: "all" }), taskOwnerForMember("all")), true);
  });

  it("filters unassigned tasks without treating another member as unassigned", () => {
    assert.equal(matchesTaskOwner(task({ assigneeId: null }), "unassigned", agents, "human"), true);
    for (const id of ["human", "other-member", "missing", "liaoran"])
      assert.equal(matchesTaskOwner(task({ assigneeId: id }), "unassigned", agents, "human"), false);
    assert.equal(isDefaultMobileTaskFilters(filters({ owner: "unassigned" })), false);
    assert.equal(isDefaultMobileTaskFilters(filters({ owner: taskOwnerForMember("human") })), false);
  });

  it("round-trips member selections through stored state and task query validation", () => {
    for (const owner of ["all", "mine", "liaoran", "unassigned", taskOwnerForMember("member:opaque-id")]) {
      const restored = TaskOwnerFilter.parse(JSON.parse(JSON.stringify(owner)));
      assert.equal(restored, owner);
      assert.equal(TaskQueryInput.parse({ owner }).owner, owner);
    }
    for (const owner of ["unknown", "member:", `member:${"x".repeat(201)}`, "member:bad\0id", null, 1]) {
      assert.equal(TaskOwnerFilter.safeParse(owner).success, false);
      assert.equal(TaskQueryInput.safeParse({ owner }).success, false);
    }
  });

  it("normalizes legacy and multiple selections for each space", () => {
    assert.deepEqual(ownerFiltersForSpace("mine", false), ["mine"]);
    assert.deepEqual(ownerFiltersForSpace("all", true), []);
    assert.deepEqual(ownerFiltersForSpace(null, true), []);
    assert.deepEqual(ownerFiltersForSpace(["mine", "mine", "unassigned", "member:other", "invalid"], true), ["mine", "unassigned", "member:other"]);
    assert.deepEqual(ownerFiltersForSpace(["mine", "unassigned", "member:other", "liaoran"], false), ["mine", "liaoran"]);
    assert.deepEqual(ownerFiltersForSpace(["mine", "all"], true), []);
  });

  it("matches owner selections with OR semantics through the filter pipeline", () => {
    const tasks = [
      task({ id: "mine", assigneeId: "human" }),
      task({ id: "other", assigneeId: "other" }),
      task({ id: "none", assigneeId: null }),
      task({ id: "bot", assigneeId: "liaoran" }),
    ];
    const options = { agents, currentUserId: "human" };
    const select = (owner: MobileTaskFilterState["owner"]) =>
      applyTaskFilterState(tasks, {}, filters({ owner }), new Date(), options).map((row) => row.id);
    assert.deepEqual(select(["mine", "unassigned", "member:other"]), ["mine", "other", "none"]);
    assert.deepEqual(select(["liaoran", "member:other"]), ["other", "bot"]);
    assert.deepEqual(select([]), ["mine", "other", "none", "bot"]);
    assert.deepEqual(select(["mine", "all"]), ["mine", "other", "none", "bot"]);
    assert.deepEqual(select("mine"), ["mine"]);
    for (const owner of [[], ["all"], ["mine", "all"]] as MobileTaskFilterState["owner"][]) {
      assert.equal(isDefaultMobileTaskFilters(filters({ owner })), true);
    }
    assert.equal(isDefaultMobileTaskFilters(filters({ owner: ["mine", "unassigned"] })), false);
  });

  it("exports and validates legacy and array owner schemas", () => {
    for (const owner of ["mine", [], ["mine", "unassigned", "member:other"], ["all", "mine"]]) {
      assert.deepEqual(TaskOwnerFilterValue.parse(owner), owner);
      assert.deepEqual(TaskQueryInput.parse({ owner }).owner, owner);
    }
    assert.deepEqual(TaskOwnerFilterSelection.parse(["mine", "liaoran"]), ["mine", "liaoran"]);
    for (const owner of [["mine", "invalid"], ["member:"], [null], null, 1]) {
      assert.equal(TaskOwnerFilterValue.safeParse(owner).success, false);
      assert.equal(TaskQueryInput.safeParse({ owner }).success, false);
    }
    assert.equal(TaskOwnerFilterSelection.safeParse("mine").success, false);
  });

  it("treats only all as the default owner mode", () => {
    assert.equal(isDefaultMobileTaskFilters(filters({ owner: "all" })), true);
    assert.equal(isDefaultMobileTaskFilters(filters({ owner: "mine" })), false);
    assert.equal(
      isDefaultMobileTaskFilters(filters({ owner: "liaoran" })),
      false,
    );
  });
});

describe("Today filtering", () => {
  const now = new Date(2026, 4, 3, 12);
  const dueYesterday = new Date(2026, 4, 2, 10);
  const dueToday = new Date(2026, 4, 3, 10);

  it("lets done tasks due today show without treating done overdue as overdue", () => {
    const tasks = [
      task({ id: "open", status: "next", dueDate: dueToday }),
      task({ id: "done", status: "done", dueDate: dueToday }),
      task({ id: "doneOverdue", status: "done", dueDate: dueYesterday }),
    ];

    const defaultFiltered = applyTaskFilterState(
      tasks,
      { dueDateBefore: "endOfToday" },
      { ...DEFAULT_MOBILE_TASK_FILTERS, statuses: DEFAULT_OPEN_TASK_STATUSES },
      now,
    );
    assert.deepEqual(
      defaultFiltered.map((row) => row.id),
      ["open"],
    );

    const doneFiltered = applyTaskFilterState(
      tasks,
      { dueDateBefore: "endOfToday" },
      { ...DEFAULT_MOBILE_TASK_FILTERS, statuses: ["done"] },
      now,
    );
    assert.deepEqual(
      doneFiltered.map((row) => row.id),
      ["done", "doneOverdue"],
    );

    const { overdue, today } = groupOverdueVsToday(doneFiltered, now);
    assert.deepEqual(
      overdue.map((row) => row.id),
      [],
    );
    assert.deepEqual(
      today.map((row) => row.id),
      ["done"],
    );
  });
});

describe("rescheduleDateForTodayBucket", () => {
  it("re-dates so each bucket's drop reclassifies there, at noon", () => {
    const now = new Date(2026, 4, 1, 15, 30); // May 1, 15:30 local
    const dueOverdue = rescheduleDateForTodayBucket("overdue", now);
    const dueToday = rescheduleDateForTodayBucket("today", now);

    // Noon of the right day — never a boundary that can roll to an adjacent UTC day.
    assert.equal(dueToday.getHours(), 12);
    assert.equal(dueOverdue.getHours(), 12);
    assert.equal(dueToday.getDate(), 1);
    assert.equal(dueOverdue.getDate(), 30); // April 30

    const { overdue, today } = groupOverdueVsToday(
      [
        task({ id: "o", dueDate: dueOverdue }),
        task({ id: "t", dueDate: dueToday }),
      ],
      now,
    );
    assert.deepEqual(
      overdue.map((r) => r.id),
      ["o"],
    );
    assert.deepEqual(
      today.map((r) => r.id),
      ["t"],
    );
  });
});

describe("overdueDropDueDate", () => {
  const now = new Date(2026, 4, 10, 9, 0); // May 10
  const overdue = (id: string, day: number) =>
    task({ id, dueDate: new Date(2026, 4, day, 12, 0) });

  it("lands between the dropped neighbours' due times", () => {
    const ordered = [overdue("a", 3), overdue("m", 99), overdue("b", 7)];
    const due = overdueDropDueDate(ordered, "m", now);
    assert.equal(
      due.getTime(),
      (ordered[0].dueDate!.getTime() + ordered[2].dueDate!.getTime()) / 2,
    );
    assert.ok(due < new Date(2026, 4, 10));
  });

  it("stays before today with no next neighbour or no neighbours", () => {
    assert.ok(
      overdueDropDueDate([overdue("a", 3), overdue("m", 99)], "m", now) <
        new Date(2026, 4, 10),
    );
    assert.ok(
      overdueDropDueDate([overdue("m", 99)], "m", now) < new Date(2026, 4, 10),
    );
  });
});
