const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const Module = require("node:module");
const { dirname, resolve } = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const filename = resolve(__dirname, "local-task-reminders.ts");

function loadReminderModule({
  runEffects = false,
  localDb: localDbOverride,
  pushRegistration,
  taskReminderNotifications,
} = {}) {
  const reminderCalls = [];
  const effectCleanups = [];
  const source = readFileSync(filename, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: filename,
  }).outputText;

  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(dirname(filename));
  const nativeRequire = loaded.require.bind(loaded);
  loaded.require = (specifier) => {
    if (specifier === "react") {
      return {
        useEffect: (effect) => {
          if (!runEffects) return undefined;
          const cleanup = effect();
          if (typeof cleanup === "function") effectCleanups.push(cleanup);
          return undefined;
        },
      };
    }
    if (specifier === "@liaoran/shared/agent/display-name") {
      return {
        isLiaoranOwned: (assigneeId, agents) =>
          Boolean(
            assigneeId &&
            agents.find((agent) => agent.id === assigneeId)?.botConfig != null,
          ),
      };
    }
    if (specifier === "@liaoran/shared/task-reminders") {
      return {
        TASK_REMINDER_CHANNEL_ID: "task-reminders",
        TASK_REMINDER_KIND: "task-due",
        buildTaskReminderRequests: ({ task, now, isAutomation }) => {
          reminderCalls.push({ taskId: task.id, isAutomation });
          if (
            isAutomation &&
            (task.status === "blocked" || task.status === "someday")
          ) {
            return [];
          }
          const triggerAt = new Date(task.dueDate);
          return triggerAt > now
            ? [
                {
                  taskId: task.id,
                  title: task.title,
                  triggerAt,
                  source: "dueDate",
                },
              ]
            : [];
        },
      };
    }
    if (specifier === "../locales") return { translate: () => "Due" };
    if (specifier === "./locale-preference") {
      return { getStoredLocalePreference: async () => "en" };
    }
    if (specifier === "../offline/runtime") {
      return {
        localDb: localDbOverride ?? {
          listTasks: () => [],
          subscribe: () => () => undefined,
        },
      };
    }
    if (specifier === "./push-token-registration") {
      return (
        pushRegistration ?? {
          hasActivePushRegistration: async () => false,
        }
      );
    }
    if (specifier === "./task-alarms") {
      return { clearTaskAlarmsForAccountChange: async () => undefined };
    }
    if (specifier === "./task-reminder-notifications") {
      return (
        taskReminderNotifications ?? {
          clearScheduledTaskReminders: async () => undefined,
          configureNotificationRuntime: async () => undefined,
          ensureNotificationPermission: async () => false,
          isNativeNotificationsAvailable: () => false,
          loadNotifications: async () => null,
        }
      );
    }
    return nativeRequire(specifier);
  };
  loaded._compile(compiled, filename);
  return {
    ...loaded.exports,
    reminderCalls,
    cleanupEffects: () => {
      for (const cleanup of effectCleanups.splice(0)) cleanup();
    },
  };
}

const dueDate = new Date("2026-08-24T08:00:00.000Z");
const now = new Date("2026-08-23T08:00:00.000Z");

function task(id, status, assigneeId, recurrence = null) {
  return {
    id,
    title: id,
    status,
    assigneeId,
    recurrence,
    dueDate,
  };
}

const agents = [
  { id: "liaoran", botConfig: { persona: "liaoran" } },
  { id: "human-in-directory", botConfig: null },
];

test("local reminders resolve automation through the agent directory", () => {
  const { desiredLocalReminders, reminderCalls } = loadReminderModule();
  const reminders = desiredLocalReminders(
    [
      task("bot-recurring", "next", "liaoran", { frequency: "daily" }),
      task("human-recurring", "next", "human", { frequency: "daily" }),
      task("directory-human-recurring", "next", "human-in-directory", {
        frequency: "daily",
      }),
    ],
    agents,
    now,
  );

  assert.deepEqual(
    reminders.map((reminder) => reminder.taskId),
    ["human-recurring", "directory-human-recurring"],
  );
  assert.deepEqual(reminderCalls, [
    { taskId: "human-recurring", isAutomation: false },
    { taskId: "directory-human-recurring", isAutomation: false },
  ]);
});

test("Someday and blocked pause only automation reminders", () => {
  const { desiredLocalReminders, reminderCalls } = loadReminderModule();
  const reminders = desiredLocalReminders(
    [
      task("bot-someday", "someday", "liaoran"),
      task("bot-blocked", "blocked", "liaoran"),
      task("human-someday", "someday", "human"),
      task("human-blocked", "blocked", "human-in-directory"),
    ],
    agents,
    now,
  );

  assert.deepEqual(
    reminders.map((reminder) => reminder.taskId),
    ["human-someday", "human-blocked"],
  );
  assert.deepEqual(reminderCalls, [
    { taskId: "bot-someday", isAutomation: true },
    { taskId: "bot-blocked", isAutomation: true },
    { taskId: "human-someday", isAutomation: false },
    { taskId: "human-blocked", isAutomation: false },
  ]);
});

test("offline shell supplies the bot-only agent directory", () => {
  const source = readFileSync(
    resolve(__dirname, "../offline/offline-shell.tsx"),
    "utf8",
  );

  assert.match(source, /const \{ data: agents \} = useAgents\(\)/);
  assert.match(source, /useLocalTaskReminderScheduling\(agents\)/);
});

test(
  "account handoff clear waits for an in-flight reminder reconcile",
  { timeout: 5_000 },
  async (t) => {
    // Keep the fixture's due date in the future regardless of the real date.
    t.mock.timers.enable({ apis: ["Date"], now });
    const events = [];
    let releaseSchedule;
    let markScheduleStarted;
    const scheduleStarted = new Promise((resolve) => {
      markScheduleStarted = resolve;
    });
    const scheduleReleased = new Promise((resolve) => {
      releaseSchedule = resolve;
    });
    const notifications = {
      SchedulableTriggerInputTypes: { DATE: "date" },
      getAllScheduledNotificationsAsync: async () => [],
      cancelScheduledNotificationAsync: async () => undefined,
      scheduleNotificationAsync: async () => {
        events.push("schedule.started");
        markScheduleStarted();
        await scheduleReleased;
        events.push("schedule.finished");
        return "scheduled-id";
      },
    };
    const reminderModule = loadReminderModule({
      runEffects: true,
      localDb: {
        listTasks: () => [task("old-account-task", "next", null)],
        subscribe: () => () => undefined,
      },
      taskReminderNotifications: {
        clearScheduledTaskReminders: async () => events.push("clear"),
        configureNotificationRuntime: async () => undefined,
        ensureNotificationPermission: async () => true,
        isNativeNotificationsAvailable: () => true,
        loadNotifications: async () => notifications,
      },
    });
    t.after(() => reminderModule.cleanupEffects());

    reminderModule.useLocalTaskReminderScheduling(agents);
    const syncing = reminderModule.syncLocalTaskReminders();
    await scheduleStarted;
    const clearing = reminderModule.clearLocalTaskRemindersForAccountChange();

    assert.deepEqual(events, ["schedule.started"]);
    releaseSchedule();
    await Promise.all([syncing, clearing]);

    assert.deepEqual(events, [
      "schedule.started",
      "schedule.finished",
      "clear",
    ]);
  },
);
