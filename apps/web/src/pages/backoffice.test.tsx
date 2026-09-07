import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DoStatusDetail } from "./backoffice";

vi.mock("@/hooks/use-backoffice", () => ({}));
vi.mock("@/lib/i18n", () => ({}));

describe("backoffice DO schedules", () => {
  it("keeps reminders, push receipts, and agent schedules visible", () => {
    const html = renderToStaticMarkup(
      <DoStatusDetail
        status={{
          ok: true,
          reminderAlarm: "2035-06-02T09:00:00.000Z",
          reminders: [
            {
              taskId: "task-1",
              title: "Scheduled task",
              source: "dueDate",
              triggerAt: "2035-06-02T09:00:00.000Z",
            },
          ],
          pushReceipts: [
            {
              receiptId: "receipt-1",
              deviceId: "device-1",
              checkAfterAt: "2035-06-02T09:05:00.000Z",
            },
          ],
          agentAlarms: [
            {
              agentTaskId: "run-1",
              kind: "execution",
              status: "running",
              alarm: "2035-06-02T09:01:00.000Z",
              schedules: [
                {
                  id: "schedule-1",
                  callback: "checkProgress",
                  type: "interval",
                  nextAt: "2035-06-02T09:01:00.000Z",
                  intervalSeconds: 60,
                },
              ],
            },
          ],
        }}
      />,
    );

    for (const text of [
      "Worker alarm (UserData DO)",
      "Scheduled task",
      "push-receipt",
      "Agent-run DO alarms",
      "checkProgress",
      "every 60s",
    ]) {
      expect(html).toContain(text);
    }
    for (const text of ["Storage", "Migrations", "Sync head", "Wipe data"]) {
      expect(html).not.toContain(text);
    }
  });

  it("shows reminder diagnostics failures", () => {
    const html = renderToStaticMarkup(
      <DoStatusDetail
        status={{ ok: true, reminderError: "Reminder state unavailable" }}
      />,
    );
    expect(html).toContain("Reminder state unavailable");
  });
});
