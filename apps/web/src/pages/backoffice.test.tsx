import type {
  ScheduleEvent,
  BackofficeSchedulesResponse,
} from "@liaoran/shared";
import { translate } from "@liaoran/shared/locales";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  BackofficeSchedules,
  BackofficeSchedulesDetail,
} from "@/components/backoffice/backoffice-schedules";

vi.mock("@/hooks/use-backoffice", () => ({
  useBackofficeSchedules: () => ({
    data: schedules(),
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useBackofficeScheduleAction: () => ({
    isPending: false,
    mutateAsync: vi.fn(),
  }),
}));
vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({
    t: (key: Parameters<typeof translate>[1]) => translate("en", key),
  }),
}));

function event(overrides: Partial<ScheduleEvent>): ScheduleEvent {
  return {
    id: "reminder:task-1",
    category: "task",
    kind: "task_reminder",
    scheduledAt: "2035-06-02T09:00:00.000Z",
    targetId: "task-1",
    title: "Scheduled task",
    callback: null,
    intervalSeconds: null,
    ...overrides,
  };
}

function schedules(): BackofficeSchedulesResponse {
  return {
    observedAt: "2035-06-02T09:00:00.000Z",
    user: {
      alarmAt: "2035-06-02T09:01:00.000Z",
      error: null,
      events: [
        event({}),
        event({
          id: "retry:task-2",
          category: "task",
          kind: "dispatch_retry",
          scheduledAt: "2035-06-02T08:59:00.000Z",
          targetId: "task-2",
          title: "Retry task",
        }),
        event({
          id: "receipt:1",
          category: "delivery",
          kind: "push_receipt",
          targetId: "device-1",
          title: null,
        }),
        event({
          id: "integrity",
          category: "maintenance",
          kind: "reminder_integrity",
          title: null,
          targetId: null,
        }),
      ],
    },
    agentRuns: {
      items: [
        {
          id: "run-1",
          kind: "execution",
          status: "running",
          alarmAt: "2035-06-02T09:02:00.000Z",
          error: null,
          events: [
            event({
              id: "schedule-1",
              category: "runtime",
              kind: "agent_schedule",
              scheduledAt: "2035-06-02T09:03:00.000Z",
              targetId: "run-1",
              title: null,
              callback: "checkProgress",
              intervalSeconds: 60,
            }),
            event({
              id: "gc-1",
              category: "maintenance",
              kind: "agent_schedule",
              targetId: "run-1",
              title: null,
              callback: "garbageCollect",
            }),
          ],
        },
      ],
      nextCursor: "next-page",
      error: null,
    },
  };
}

describe("backoffice scheduling", () => {
  it("shows every schedule category, including delivery retries and integrity checks", () => {
    const html = renderToStaticMarkup(
      <BackofficeSchedulesDetail data={schedules()} />,
    );
    for (const text of [
      "Task reminders &amp; automation",
      "Push delivery",
      "System maintenance",
      "Agent runs",
      "Scheduled task",
      "Automatic run retry (quota limit)",
      "Push receipt check",
      "Reminder integrity check",
      "checkProgress",
      "Every 60s",
      "garbageCollect",
    ]) {
      expect(html).toContain(text);
    }
    for (const text of ["Raw payload", "Migrations", "Wipe data"])
      expect(html).not.toContain(text);
  });

  it("distinguishes observed, actual wake-up and event times, with due and overdue states", () => {
    const html = renderToStaticMarkup(
      <BackofficeSchedulesDetail data={schedules()} />,
    );
    expect(html).toContain("Observed at");
    expect(html).toContain("Next DO wake-up");
    expect(html).toContain("Event scheduled time");
    expect(html).toContain('dateTime="2035-06-02T09:01:00.000Z"');
    expect(html).toContain('dateTime="2035-06-02T09:03:00.000Z"');
    expect(html).toContain("Overdue at observation");
    expect(html).toContain("Due at observation");
    expect(html).toContain("Upcoming");
  });

  it("filters locally by category without hiding scheduler errors", () => {
    const data = schedules();
    data.user.error = "User schedule unavailable";
    const html = renderToStaticMarkup(
      <BackofficeSchedulesDetail data={data} category="delivery" />,
    );
    expect(html).not.toContain("Automatic run retry (quota limit)");
    expect(html).toContain("Push receipt check");
    expect(html).toContain("User schedule unavailable");
    expect(html).not.toContain("Scheduled task");
    expect(html).not.toContain("Reminder integrity check");
    expect(html).not.toContain("checkProgress");
    const tasks = renderToStaticMarkup(
      <BackofficeSchedulesDetail data={data} category="task" />,
    );
    expect(tasks).toContain("Automatic run retry (quota limit)");
    expect(tasks.indexOf("Retry task")).toBeLessThan(
      tasks.indexOf("Scheduled task"),
    );
  });

  it("keeps Agent maintenance visible under maintenance, not runtime", () => {
    const data = schedules();
    const maintenance = renderToStaticMarkup(
      <BackofficeSchedulesDetail data={data} category="maintenance" />,
    );
    expect(maintenance).toContain("Reminder integrity check");
    expect(maintenance).toContain("garbageCollect");
    expect(maintenance).not.toContain("checkProgress");
    const runtime = renderToStaticMarkup(
      <BackofficeSchedulesDetail data={data} category="runtime" />,
    );
    expect(runtime).toContain("checkProgress");
    expect(runtime).not.toContain("garbageCollect");
  });

  it("shows per-run and agent-list errors even when a run has no matching events", () => {
    const data = schedules();
    data.agentRuns.error = "Some agent runs could not be loaded";
    data.agentRuns.items[0]!.error = "Agent unavailable";
    data.agentRuns.items[0]!.events = [];
    const html = renderToStaticMarkup(
      <BackofficeSchedulesDetail data={data} category="maintenance" />,
    );
    expect(html).toContain("Some agent runs could not be loaded");
    expect(html).toContain("Agent unavailable");
    expect(html).toContain("Reminder integrity check");
  });

  it("shows empty states without confusing an absent alarm with a missing response", () => {
    const data = schedules();
    data.user = { alarmAt: null, events: [], error: null };
    data.agentRuns.items = [];
    const html = renderToStaticMarkup(
      <BackofficeSchedulesDetail data={data} />,
    );
    expect(html).toContain("Not scheduled");
    expect(html).toContain("No matching scheduled events.");
    expect(html).toContain("No matching agent runs on this page.");
  });

  it("renders a full ten-run page without the old three-run truncation", () => {
    const data = schedules();
    data.agentRuns.items = Array.from({ length: 10 }, (_, index) => ({
      ...data.agentRuns.items[0]!,
      id: "agent-run-" + index,
      events: [],
    }));
    const html = renderToStaticMarkup(
      <BackofficeSchedulesDetail data={data} />,
    );
    for (let index = 0; index < 10; index++)
      expect(html).toContain("agent-run-" + index);
  });

  it("provides explicit refresh, safe actions, scope and page controls", () => {
    const html = renderToStaticMarkup(<BackofficeSchedules userId="user-1" />);
    for (const text of [
      "Scheduling",
      "Refresh",
      "Process due items",
      "Recalibrate",
      "Active runs",
      "All runs",
      "Page 1",
      "Previous",
      "Next",
    ])
      expect(html).toContain(text);
    expect(html).toContain('id="schedules"');
    expect(html).not.toContain("Cancel schedule");
    expect(html).not.toContain("Run callback");
  });
});
