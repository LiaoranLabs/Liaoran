const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");
const React = require("react");
const { createRoot } = require("react-dom/client");
const webRequire = createRequire(require.resolve("vitest", { paths: [resolve(__dirname, "../../../web")] }));
const { JSDOM } = webRequire("jsdom");

async function fixture(t, { status = "granted", permission = true, value = false, date = new Date("2035-01-01") } = {}) {
  const dom = new JSDOM("<div id='root'></div>");
  Object.assign(globalThis, {
    window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true,
  });
  const locale = await import(pathToFileURL(resolve(__dirname, "../../../../packages/shared/src/locales/index.ts")));
  const changes = [], alerts = [];
  let requests = 0;
  const mocks = {
    react: React,
    "react/jsx-runtime": require("react/jsx-runtime"),
    "lucide-react-native": { BellRing: () => null },
    "./ui/icon": { Icon: () => null },
    "../lib/i18n": { useI18n: () => ({ t: key => locale.translate("zh-CN", key) }) },
    "../lib/task-alarms": {
      getTaskAlarmStatus: async () => status,
      requestTaskAlarmPermission: async () => { requests++; return typeof permission === "function" ? permission() : permission; },
    },
    "react-native": {
      Text: ({ children }) => React.createElement("span", null, children),
      View: ({ children }) => React.createElement("div", null, children),
      Switch: ({ value, disabled, onValueChange }) => React.createElement("button", {
        role: "switch", "aria-checked": value, disabled, onClick: () => onValueChange(!value),
      }),
      AppState: { addEventListener: () => ({ remove() {} }) },
      Alert: { alert: (...args) => alerts.push(args) }, Linking: { openSettings() {} },
    },
  };
  const module = { exports: {} };
  const compiled = ts.transpileModule(readFileSync(resolve(__dirname, "task-alarm-switch.tsx"), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  vm.runInNewContext(compiled.outputText, {
    exports: module.exports, module, Date,
    require(name) { assert.ok(name in mocks, `Unexpected import: ${name}`); return mocks[name]; },
  });
  const root = createRoot(dom.window.document.getElementById("root"));
  await React.act(async () => { root.render(React.createElement(module.exports.TaskAlarmSwitch, {
    value, date, onChange: next => changes.push(next),
  })); });
  t.after(async () => { await React.act(async () => { root.unmount(); }); dom.window.close(); });
  return { changes, alerts, requests: () => requests,
    button: () => dom.window.document.querySelector("button"),
    click: async () => { await React.act(async () => { dom.window.document.querySelector("button").click(); }); },
    unmount: async () => { await React.act(async () => { root.unmount(); }); },
    text: () => dom.window.document.body.textContent,
    async renderDateSheet(schedule, platform = "ios") {
      let nativePicker, timeInput, scrollLayout, timeLayout, modalProps;
      let closeCount = 0;
      let keyboardDismissals = 0;
      let keyboardVisible = false;
      const keyboardListeners = new Map(), scrollCommands = [];
      const sharedRoot = resolve(__dirname, "../../../../packages/shared/src");
      const [taskSchedule, dates, display] = await Promise.all([
        import(pathToFileURL(resolve(sharedRoot, "task-schedule.ts"))),
        import(pathToFileURL(resolve(sharedRoot, "util/date.ts"))),
        import(pathToFileURL(resolve(sharedRoot, "util/date-display.ts"))),
      ]);
      const sheetMocks = {
        ...mocks,
        "@liaoran/shared": { ...taskSchedule, HOURLY_RECURRENCE: {},
          formatRecurrenceLabel: () => "Daily", isHourlyRecurrence: () => false },
        "@liaoran/shared/util/date": dates,
        "@liaoran/shared/util/date-display": display,
        "@react-native-community/datetimepicker": { default: props => {
          if (props.mode === "time") nativePicker = props;
          return React.createElement("div", { "data-native-picker": props.mode });
        }, __esModule: true },
        "react-native": { ...mocks["react-native"], Platform: { OS: platform },
          Modal: props => {
            modalProps = props;
            return props.visible ? props.children : null;
          },
          KeyboardAvoidingView: ({ children }) => React.createElement("div", null, children),
          Animated: {
            View: ({ children }) => React.createElement("div", null, children),
            Value: class { setValue() {} },
            timing: () => ({ start: callback => callback?.() }),
            spring: () => ({ start() {} }),
          },
          PanResponder: { create: () => ({ panHandlers: {} }) },
          Keyboard: {
            dismiss: () => { keyboardDismissals++; },
            isVisible: () => keyboardVisible,
            addListener: (name, callback) => {
              const callbacks = keyboardListeners.get(name) ?? new Set();
              callbacks.add(callback);
              keyboardListeners.set(name, callbacks);
              return { remove: () => callbacks.delete(callback) };
            },
          },
          StyleSheet: { create: styles => styles },
          View: ({ children, onTouchStart, onLayout }) => {
            if (onLayout) timeLayout = onLayout;
            return React.createElement("div", { onTouchStart }, children);
          },
          ScrollView: React.forwardRef(({ children, onTouchStart, onLayout }, ref) => {
            scrollLayout = onLayout;
            React.useImperativeHandle(ref, () => ({ scrollTo: command => scrollCommands.push(command) }), []);
            return React.createElement("div", { "data-sheet-scroll": true, onTouchStart }, children);
          }),
          Pressable: ({ children, onPress, accessibilityLabel }) => React.createElement("div", {
            role: "button", onClick: onPress, "aria-label": accessibilityLabel,
          }, children),
          TextInput: props => {
            timeInput = props;
            return React.createElement("input", { value: props.value, onChange: event => props.onChangeText(event.target.value) });
          },
        },
        "./task-alarm-switch": module.exports,
        nativewind: { vars: values => values },
        "react-native-safe-area-context": { useSafeAreaInsets: () => ({ bottom: 0 }) },
        "../locales": locale,
        "../lib/utils": { cn: (...values) => values.filter(Boolean).join(" ") },
        "../styles/themes/classes": { TONE_CLASSES: new Proxy({}, { get: () => ({}) }) },
        "../styles/themes/theme-provider": { ThemeConsumer: ({ children }) => children(undefined) },
      };
      const bottomSheetModule = { exports: {} };
      const bottomSheetCode = ts.transpileModule(readFileSync(resolve(__dirname, "bottom-sheet.tsx"), "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
      });
      vm.runInNewContext(bottomSheetCode.outputText, {
        module: bottomSheetModule, exports: bottomSheetModule.exports,
        require(name) { assert.ok(name in sheetMocks, `Unexpected import: ${name}`); return sheetMocks[name]; },
      });
      sheetMocks["./bottom-sheet"] = bottomSheetModule.exports;
      const sheetModule = { exports: {} };
      const sheetCode = ts.transpileModule(readFileSync(resolve(__dirname, "date-sheet.tsx"), "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
      });
      vm.runInNewContext(sheetCode.outputText, {
        module: sheetModule, exports: sheetModule.exports, Date,
        require(name) { assert.ok(name in sheetMocks, `Unexpected import: ${name}`); return sheetMocks[name]; },
      });
      const commits = [];
      function DateSheetHarness() {
        const [open, setOpen] = React.useState(true);
        return React.createElement(sheetModule.exports.DateSheet, {
          open, value: schedule.dueDate, schedule,
          onCommitSchedule: next => commits.push(next),
          onClose() { closeCount++; setOpen(false); },
        });
      }
      await React.act(async () => { root.render(React.createElement(DateSheetHarness)); });
      const confirmRow = () => dom.window.document.querySelector('[aria-label="确认时间"]');
      return {
        commits,
        modal: () => modalProps,
        closeCount: () => closeCount,
        dismissSheet: async () => { await React.act(async () => { modalProps.onRequestClose(); }); },
        nativePicker: () => nativePicker,
        nativeTimeMounted: () => !!dom.window.document.querySelector('[data-native-picker="time"]'),
        scrollCommands,
        keyboardListenerCount: () => [...keyboardListeners.values()].reduce((count, callbacks) => count + callbacks.size, 0),
        keyboardDismissals: () => keyboardDismissals,
        hasTimeConfirm: () => !!confirmRow(),
        hasFooterConfirm: () => [...dom.window.document.querySelectorAll("[role=button]")]
          .some(button => button.textContent === "确认时间"),
        openTime: async () => { await React.act(async () => {
          dom.window.document.querySelector('[aria-label="时间"]').click();
        }); },
        selectNativeTime: async (hours, minutes) => { await React.act(async () => {
          nativePicker.onChange({ type: "set" }, new Date(Date.UTC(2000, 0, 15, hours, minutes)));
        }); },
        layoutTime: async y => { await React.act(async () => {
          timeLayout?.({ nativeEvent: { layout: { y } } });
        }); },
        resizeContent: async () => { await React.act(async () => {
          scrollLayout?.({ nativeEvent: { layout: { height: 320 } } });
        }); },
        showKeyboard: async () => { await React.act(async () => {
          keyboardVisible = true;
          for (const callback of keyboardListeners.get("keyboardDidShow") ?? []) callback();
        }); },
        hideKeyboard: async () => { await React.act(async () => {
          keyboardVisible = false;
          for (const callback of keyboardListeners.get("keyboardDidHide") ?? []) callback();
        }); },
        touchContent: async () => { await React.act(async () => {
          dom.window.document.querySelector("[data-sheet-scroll]").dispatchEvent(new dom.window.Event("touchstart", { bubbles: true }));
        }); },
        typeTime: async value => { await React.act(async () => { timeInput.onChangeText(value); }); },
        confirmTime: async () => { await React.act(async () => { confirmRow().click(); }); },
        toggle: async () => { await React.act(async () => { dom.window.document.querySelector("[role=switch]").click(); }); },
        done: async () => { await React.act(async () => {
          [...dom.window.document.querySelectorAll("[role=button]")].find(button => button.textContent === "完成").click();
        }); },
      };
    },
  };
}

test("the switch enables an alarm only after authorization succeeds", async t => {
  const f = await fixture(t);
  await f.click();
  assert.deepEqual(f.changes, [true]);
  assert.equal(f.requests(), 1);
  assert.match(f.text(), /响铃提醒/);
});

test("denied permission leaves the alarm disabled and explains how to enable it", async t => {
  const f = await fixture(t, { permission: false });
  await f.click();
  assert.deepEqual(f.changes, []);
  assert.match(f.alerts[0][1], /权限/);
});

test("older iOS and older app builds show a reason and prevent enabling alarms", async t => {
  const f = await fixture(t, { status: "unsupported" });
  assert.equal(f.button().disabled, true);
  assert.match(f.text(), /iOS 26/);
  assert.equal(f.requests(), 0);
});

test("an existing setting can be turned off without requesting permissions", async t => {
  const f = await fixture(t, { value: true, status: "denied" });
  await f.click();
  assert.deepEqual(f.changes, [false]);
  assert.equal(f.requests(), 0);
});

test("past dates cannot enable an alarm", async t => {
  const f = await fixture(t, { date: new Date("2020-01-01") });
  await f.click();
  assert.equal(f.requests(), 0);
  assert.deepEqual(f.changes, []);
  assert.match(f.alerts[0][1], /未来/);
});

test("closing the picker during authorization cannot enable a stale draft", async t => {
  let resolve;
  const result = new Promise(done => { resolve = done; });
  const f = await fixture(t, { permission: () => result });
  await f.click();
  assert.equal(f.button().disabled, true);
  await f.unmount();
  await React.act(async () => { resolve(true); });
  assert.deepEqual(f.changes, []);
});

test("a time that passes during the permission prompt cannot be enabled", async t => {
  let resolve;
  const result = new Promise(done => { resolve = done; });
  const date = new Date(Date.now() + 60_000);
  const f = await fixture(t, { date, permission: () => result });
  await f.click();
  t.mock.method(Date, "now", () => date.getTime() + 1);
  await React.act(async () => { resolve(true); });
  assert.deepEqual(f.changes, []);
  assert.match(f.alerts[0][1], /未来/);
});

test("the date picker saves ringing without changing an existing task's instant", async t => {
  const f = await fixture(t);
  const dueDate = new Date("2035-06-02T09:00:00Z");
  const sheet = await f.renderDateSheet({ dueDate, time: "09:00", timezone: "UTC" });
  await sheet.toggle();
  await sheet.done();
  assert.equal(sheet.commits[0].alarmEnabled, true);
  assert.equal(sheet.commits[0].dueDate.getTime(), dueDate.getTime());
  assert.equal(sheet.commits[0].timezone, "UTC");
});

test("the date picker preserves a legacy timed task when enabling ringing", async t => {
  const f = await fixture(t);
  const dueDate = new Date("2035-06-02T09:00:00Z");
  const sheet = await f.renderDateSheet({ dueDate, time: null, timezone: null });
  await sheet.toggle();
  await sheet.done();
  assert.equal(sheet.commits[0].alarmEnabled, true);
  assert.equal(sheet.commits[0].dueDate.getTime(), dueDate.getTime());
  assert.ok(sheet.commits[0].time);
  assert.ok(sheet.commits[0].timezone);
});

test("swiping down the iOS date sheet closes it and commits the current time and alarm draft", async t => {
  const f = await fixture(t);
  const sheet = await f.renderDateSheet({ dueDate: new Date("2035-06-02T09:00:00Z"), time: "09:00", timezone: "UTC" });
  assert.equal(sheet.modal().presentationStyle, "pageSheet");
  assert.equal(sheet.modal().allowSwipeDismissal, true);
  assert.equal(sheet.modal().transparent, false);
  await sheet.openTime();
  await sheet.selectNativeTime(14, 35);
  await sheet.toggle();
  await sheet.dismissSheet();
  assert.equal(sheet.modal().visible, false);
  assert.equal(sheet.closeCount(), 1);
  assert.equal(sheet.commits.length, 1);
  assert.equal(sheet.commits[0].time, "14:35");
  assert.equal(sheet.commits[0].alarmEnabled, true);
  assert.equal(sheet.keyboardListenerCount(), 0);
});

test("dismissing an unchanged date sheet does not rewrite its schedule", async t => {
  const f = await fixture(t);
  const sheet = await f.renderDateSheet({ dueDate: new Date("2035-06-02T09:00:00Z"), time: "09:00", timezone: "UTC" });
  await sheet.dismissSheet();
  assert.equal(sheet.modal().visible, false);
  assert.equal(sheet.closeCount(), 1);
  assert.deepEqual(sheet.commits, []);
});

test("Android keeps the bottom sheet layout and commits its draft when closed", async t => {
  const f = await fixture(t);
  const sheet = await f.renderDateSheet({ dueDate: new Date("2035-06-02T09:00:00Z"), time: "09:00", timezone: "UTC" }, "android");
  assert.equal(sheet.modal().transparent, true);
  assert.equal(sheet.modal().allowSwipeDismissal, false);
  assert.equal(sheet.modal().presentationStyle, undefined);
  await sheet.openTime();
  await sheet.selectNativeTime(8, 25);
  await sheet.dismissSheet();
  assert.equal(sheet.modal().visible, false);
  assert.equal(sheet.commits[0].time, "08:25");
});

test("the time row confirms the selected hour and minute without a footer button", async t => {
  const f = await fixture(t);
  const sheet = await f.renderDateSheet({ dueDate: new Date("2035-06-02T09:00:00Z"), time: "09:00", timezone: "UTC" });
  await sheet.openTime();
  assert.equal(sheet.nativePicker().display, "spinner");
  assert.equal(sheet.hasTimeConfirm(), true);
  assert.equal(sheet.hasFooterConfirm(), false);
  await sheet.selectNativeTime(14, 35);
  await sheet.confirmTime();
  assert.equal(sheet.hasTimeConfirm(), false);
  assert.equal(sheet.keyboardDismissals(), 1);
  assert.equal(sheet.commits.length, 0);
  await sheet.done();
  assert.equal(sheet.commits[0].time, "14:35");
});

test("changing the native time to the end of the day preserves the selected date", async t => {
  const f = await fixture(t);
  const sheet = await f.renderDateSheet({ dueDate: new Date("2035-06-02T09:00:00Z"), time: "09:00", timezone: "UTC" });
  await sheet.openTime();
  await sheet.selectNativeTime(23, 59);
  await sheet.confirmTime();
  await sheet.done();
  assert.equal(sheet.commits[0].time, "23:59");
  const date = sheet.commits[0].dueDate;
  assert.equal(date.getFullYear(), 2035);
  assert.equal(date.getMonth(), 5);
  assert.equal(date.getDate(), 2);
});

test("iOS keyboard editing keeps the native time wheel mounted and visible after the sheet shrinks", async t => {
  const f = await fixture(t);
  const sheet = await f.renderDateSheet({ dueDate: new Date("2035-06-02T09:00:00Z"), time: "09:00", timezone: "UTC" });
  await sheet.openTime();
  await sheet.layoutTime(420);
  await sheet.showKeyboard();
  await sheet.resizeContent();
  assert.equal(sheet.scrollCommands.at(-1).y, 420);
  assert.equal(sheet.scrollCommands.at(-1).animated, false);
  await sheet.touchContent();
  await sheet.selectNativeTime(16, 28);
  assert.equal(sheet.nativeTimeMounted(), true);
  assert.equal(sheet.hasTimeConfirm(), true);
  assert.equal(sheet.keyboardDismissals(), 0);
  await sheet.confirmTime();
  assert.equal(sheet.nativeTimeMounted(), false);
  assert.equal(sheet.keyboardListenerCount(), 0);
  await sheet.done();
  assert.equal(sheet.commits[0].time, "16:28");
});

test("iOS time remains visible when its layout changes after the keyboard appears", async t => {
  const f = await fixture(t);
  const sheet = await f.renderDateSheet({ dueDate: new Date("2035-06-02T09:00:00Z"), time: "09:00", timezone: "UTC" });
  await sheet.openTime();
  await sheet.showKeyboard();
  await sheet.layoutTime(380);
  assert.equal(sheet.scrollCommands.at(-1).y, 380);
  await sheet.hideKeyboard();
  const count = sheet.scrollCommands.length;
  await sheet.resizeContent();
  assert.equal(sheet.scrollCommands.length, count);
  assert.equal(sheet.nativeTimeMounted(), true);
});

test("the native time picker can select midnight and reopen at the confirmed time", async t => {
  const f = await fixture(t);
  const sheet = await f.renderDateSheet({ dueDate: new Date("2035-06-02T09:00:00Z"), time: "09:00", timezone: "UTC" });
  await sheet.openTime();
  await sheet.selectNativeTime(0, 0);
  await sheet.confirmTime();
  await sheet.openTime();
  assert.equal(sheet.nativePicker().value.getUTCHours(), 0);
  assert.equal(sheet.nativePicker().value.getUTCMinutes(), 0);
  await sheet.confirmTime();
  await sheet.done();
  assert.equal(sheet.commits[0].time, "00:00");
});

test("web time confirmation saves typed input even when the input has not blurred", async t => {
  const f = await fixture(t);
  const sheet = await f.renderDateSheet({ dueDate: new Date("2035-06-02T09:00:00Z"), time: "09:00", timezone: "UTC" }, "web");
  await sheet.openTime();
  await sheet.typeTime("17:42");
  await sheet.confirmTime();
  assert.equal(sheet.hasTimeConfirm(), false);
  await sheet.done();
  assert.equal(sheet.commits[0].time, "17:42");
});

test("Android's native confirmation is labelled clearly and keeps the selected time", async t => {
  const f = await fixture(t);
  const sheet = await f.renderDateSheet({ dueDate: new Date("2035-06-02T09:00:00Z"), time: "09:00", timezone: "UTC" }, "android");
  await sheet.openTime();
  assert.equal(sheet.nativePicker().positiveButton.label, "确认时间");
  await sheet.selectNativeTime(8, 25);
  await sheet.done();
  assert.equal(sheet.commits[0].time, "08:25");
});
