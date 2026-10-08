const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

function load(file, mocks, globals = {}) {
  const compiled = ts.transpileModule(readFileSync(resolve(__dirname, file), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const module = { exports: {} };
  vm.runInNewContext(compiled.outputText, {
    exports: module.exports, module, Date,
    setTimeout: () => 1, clearTimeout: () => {},
    ...globals,
    require(name) { assert.ok(name in mocks, `Unexpected import: ${name}`); return mocks[name]; },
  });
  return module.exports;
}

async function planner() {
  const shared = (file) => import(pathToFileURL(resolve(__dirname, "../../../../packages/shared/src", file)));
  const [schedule, reminders] = await Promise.all([shared("task-schedule.ts"), shared("task-reminders.ts")]);
  return load("task-alarm-plan.ts", {
    "@liaoran/shared/task-schedule": schedule,
    "@liaoran/shared/task-reminders": reminders,
  }).desiredTaskAlarms;
}

function task(patch = {}) {
  return { id: "task", title: "Reminder", status: "next", alarmEnabled: true,
    dueDate: new Date("2035-06-02T09:00:00Z"), time: "09:00", timezone: "UTC", ...patch };
}

test("alarm plan keeps the exact instant, including midnight and overdue ringing occurrences", async () => {
  const plan = await planner();
  for (const dueDate of [new Date("2035-06-02T00:00:00Z"), new Date("2020-06-02T09:00:00Z")]) {
    const [alarm] = plan([task({ dueDate, time: "00:00" })]);
    assert.equal(alarm.triggerAt, dueDate.getTime());
    assert.equal(alarm.id, "task");
  }
});

test("terminal, paused, deleted, untimed, disabled and invalid tasks cancel their alarms", async () => {
  const plan = await planner();
  const patches = [
    ...["done", "archived", "blocked", "someday"].map(status => ({ status })),
    { deletedAt: new Date() }, { purgedAt: new Date() }, { alarmEnabled: false },
    { dueDate: null }, { time: null }, { dueDate: new Date("invalid") },
  ];
  for (const patch of patches) assert.equal(plan([task(patch)]).length, 0, JSON.stringify(patch));
});

test("changing the task time replaces the previous alarm instant without affecting another task", async () => {
  const plan = await planner();
  const other = task({ id: "other" });
  const before = plan([task(), other]);
  const after = plan([task({ dueDate: new Date("2035-06-02T10:00:00Z") }), other]);
  assert.equal(after[0].triggerAt - before[0].triggerAt, 3_600_000);
  assert.deepEqual(after[1], before[1]);
});

async function runtime({ platform = "ios", moduleAvailable = true, notificationPermission = true } = {}) {
  const plan = await planner();
  const calls = [];
  let tasks = [task()];
  let authorized = 0;
  let cleanup, subscriber;
  const timers = new Map();
  let timerId = 0;
  const native = {
    getStatus: async () => "granted",
    requestAuthorization: async () => { authorized++; return true; },
    syncAlarms: async (alarms) => { calls.push(alarms); },
  };
  const loaded = load("task-alarms.ts", {
    expo: { requireOptionalNativeModule: () => moduleAvailable ? native : null },
    react: { useEffect: effect => { cleanup = effect(); } },
    "react-native": { Platform: { OS: platform }, Alert: { alert() {} },
      AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) } },
    "../offline/runtime": { localDb: {
      listTasks: () => tasks,
      subscribe: callback => { subscriber = callback; return () => { subscriber = undefined; }; },
    } },
    "../locales": { translate: (_locale, key) => key },
    "./locale-preference": { getStoredLocalePreference: async () => "en" },
    "./task-alarm-plan": { desiredTaskAlarms: plan },
    "./task-reminder-notifications": {
      loadNotifications: async () => ({}), configureNotificationRuntime: async () => {},
      ensureNotificationPermission: async () => notificationPermission,
    },
  }, {
    setTimeout: callback => { const id = ++timerId; timers.set(id, callback); return id; },
    clearTimeout: id => { timers.delete(id); },
  });
  loaded.useTaskAlarmScheduling();
  return { ...loaded, calls, setTasks: next => { tasks = next; }, authorized: () => authorized,
    notifyChange: () => subscriber?.(), unmount: () => cleanup(), timerCount: () => timers.size,
  };
}

test("alarms schedule independently of remote push and reconcile task completion", async () => {
  const r = await runtime();
  await r.syncTaskAlarms();
  assert.equal(r.calls[0][0].id, "task");
  r.setTasks([task({ status: "done" })]);
  await r.syncTaskAlarms();
  assert.equal(r.calls.at(-1).length, 0);
});

test("account changes clear native alarms and block queued rescheduling", async () => {
  const r = await runtime();
  const sync = r.syncTaskAlarms();
  const clear = r.clearTaskAlarmsForAccountChange();
  await Promise.all([sync, clear]);
  await r.syncTaskAlarms();
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].length, 0);
});

test("Android requests notification permission before enabling native alarms", async () => {
  const r = await runtime({ platform: "android", notificationPermission: false });
  assert.equal(await r.requestTaskAlarmPermission(), false);
  assert.equal(r.authorized(), 0);
});

test("an older native build reports unavailable and does not claim to set an alarm", async () => {
  const r = await runtime({ moduleAvailable: false });
  assert.equal(await r.getTaskAlarmStatus(), "unavailable");
  assert.equal(await r.requestTaskAlarmPermission(), false);
  await r.syncTaskAlarms();
  assert.equal(r.calls.length, 0);
});

test("task updates share one debounce timer and unmount cancels the timer and subscription", async () => {
  const r = await runtime();
  r.notifyChange();
  r.notifyChange();
  assert.equal(r.timerCount(), 1);
  r.unmount();
  assert.equal(r.timerCount(), 0);
  r.notifyChange();
  assert.equal(r.timerCount(), 0);
  await r.syncTaskAlarms();
  assert.equal(r.calls.length, 0);
});

test("an unchanged alarm plan is not resent unless forced", async () => {
  const r = await runtime();
  await r.syncTaskAlarms();
  await r.syncTaskAlarms();
  assert.equal(r.calls.length, 1);
  await r.syncTaskAlarms({ force: true });
  assert.equal(r.calls.length, 2);
  r.setTasks([task({ status: "done" })]);
  await r.syncTaskAlarms();
  assert.equal(r.calls.length, 3);
});
