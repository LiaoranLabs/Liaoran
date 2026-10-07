const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const sharedRoot = resolve(__dirname, "../../../../packages/shared/src");
const NOW = Date.parse("2026-10-08T04:00:00Z");
const MINUTE_MS = 60_000;

class FixedDate extends Date {
  constructor(...args) {
    super(...(args.length ? args : [NOW]));
  }
  static now() {
    return NOW;
  }
}

function loadHook(file, mocks) {
  const compiled = ts.transpileModule(
    readFileSync(file, "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  );
  const module = { exports: {} };
  vm.runInNewContext(compiled.outputText, {
    module,
    exports: module.exports,
    Date: FixedDate,
    require(specifier) {
      assert.ok(specifier in mocks, `Unexpected import: ${specifier}`);
      return mocks[specifier];
    },
  });
  return module.exports.useNextRunCountdown;
}

async function renderCountdown({ locale = "en", offset = 0, enabled = true, status = "next" } = {}) {
  const [reminders, dateDisplay, locales] = await Promise.all([
    import(pathToFileURL(resolve(sharedRoot, "task-reminders.ts")).href),
    import(pathToFileURL(resolve(sharedRoot, "util/date-display.ts")).href),
    import(pathToFileURL(resolve(sharedRoot, "locales/index.ts")).href),
  ]);
  const sharedCountdown = loadHook(resolve(sharedRoot, "hooks/use-next-run-countdown.ts"), {
    react: React,
    "../task-reminders": reminders,
    "../util/date-display": dateDisplay,
    "../locales/index": locales,
  });
  const useCountdown = loadHook(resolve(__dirname, "use-next-run-countdown.ts"), {
    react: React,
    "react-native": { AppState: {} },
    "@liaoran/shared": { getDueDateTier: () => "today" },
    "@liaoran/shared/hooks/use-next-run-countdown": { useNextRunCountdown: sharedCountdown },
    "../lib/i18n": { useI18n: () => ({ locale }) },
  });
  const task = {
    id: "scheduled-task",
    title: "Recurring task",
    status,
    assigneeId: "liaoran",
    dueDate: new Date(NOW + offset),
    time: "12:00",
    timezone: "Asia/Singapore",
    recurrence: { rule: "interval", intervalMinutes: 60, strategy: "fluid" },
  };
  function Countdown() {
    const result = useCountdown(task, enabled);
    return React.createElement("span", null, result?.text ?? "No scheduled run");
  }
  return renderToStaticMarkup(React.createElement(Countdown));
}

for (const [locale, future, waiting] of [
  ["en", "Next run · in 8 minutes", "Waiting to run"],
  ["zh-CN", "下次处理 · 8分钟后", "等待执行"],
]) {
  test(`mobile shows the next run only for future triggers in ${locale}`, async () => {
    assert.equal(
      await renderCountdown({ locale, offset: 8 * MINUTE_MS }),
      `<span>${future}</span>`,
    );
  });
  for (const offset of [0, -8 * MINUTE_MS]) {
    test(`mobile shows waiting at offset ${offset} in ${locale}`, async () => {
      assert.equal(
        await renderCountdown({ locale, offset }),
        `<span>${waiting}</span>`,
      );
    });
  }
}

for (const status of ["blocked", "someday", "done", "archived"]) {
  test(`mobile hides the countdown for ${status} tasks`, async () => {
    assert.equal(
      await renderCountdown({ status, offset: MINUTE_MS }),
      "<span>No scheduled run</span>",
    );
  });
}

test("mobile hides the countdown while execution is active or disabled", async () => {
  assert.equal(
    await renderCountdown({ enabled: false, offset: MINUTE_MS }),
    "<span>No scheduled run</span>",
  );
});
