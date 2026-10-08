const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { dirname, resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");
const React = require("react");
const { createRoot } = require("react-dom/client");
const appQuery = require("@tanstack/react-query");
const webRequire = createRequire(require.resolve("vitest", { paths: [resolve(__dirname, "../../../web")] }));
const { JSDOM } = webRequire("jsdom");

// Metro deduplicates React, but a workspace package can still load a separate
// React Query context. Load the real library with its own module cache.
function separateQueryContext() {
  const entry = require.resolve("@tanstack/react-query");
  const root = dirname(entry);
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const module = { exports: {} };
    cache.set(file, module);
    const localRequire = createRequire(file);
    vm.runInThisContext(`(function(require, module, exports) {${readFileSync(file, "utf8")}\n})`, { filename: file })(
      name => {
        if (name === "react" || name.startsWith("react/")) return require(name);
        const dependency = localRequire.resolve(name);
        return dependency.startsWith(root + "/") ? load(dependency) : localRequire(name);
      }, module, module.exports,
    );
    return module.exports;
  }
  return load(entry);
}

function loadComponent(file, mocks) {
  const module = { exports: {} };
  const compiled = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  vm.runInNewContext(compiled.outputText, {
    module, exports: module.exports,
    require(name) { assert.ok(name in mocks, `Unexpected import: ${name}`); return mocks[name]; },
  }, { filename: file });
  return module.exports;
}

async function fixture(t, source) {
  const dom = new JSDOM("<div id='root'></div>");
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const sharedQuery = separateQueryContext();
  assert.notEqual(sharedQuery.QueryClientContext, appQuery.QueryClientContext);
  const queryClient = new appQuery.QueryClient({ defaultOptions: {
    queries: { staleTime: Infinity, gcTime: Infinity, retry: false },
    mutations: { gcTime: Infinity, retry: false },
  } });
  queryClient.setQueryData(["task-source", "task", "zh-CN"], { source });
  const calls = [], alerts = [];
  const hook = loadComponent(resolve(__dirname, "../../../../packages/shared/src/hooks/use-task-source.ts"), {
    "@tanstack/react-query": sharedQuery,
    "../util/task-source.ts": {
      fetchTaskSource: async () => { throw new Error("Cached source should be used"); },
      syncTaskFromSource: async (_client, _api, taskId) => { calls.push(taskId); },
    },
  });
  const { TaskSourceSyncButton } = loadComponent(resolve(__dirname, "task-source-sync-button.tsx"), {
    "@liaoran/shared/hooks/use-task-source": hook,
    "react/jsx-runtime": require("react/jsx-runtime"),
    "lucide-react-native": { RefreshCw: () => null },
    "../query-client": { queryClient },
    "../api/client": { api: {} },
    "../lib/local-first": { localFirstClient: {} },
    "../lib/i18n": { useI18n: () => ({ locale: "zh-CN", t: key => key }) },
    "../lib/alerts": { confirmDestructive: options => options.onConfirm(), showAlert: message => alerts.push(message) },
    "./ui/icon": { Icon: () => null },
    "react-native": {
      Text: ({ children }) => React.createElement("span", null, children),
      Pressable: ({ children, disabled, onPress }) => React.createElement("button", { disabled, onClick: onPress }, children),
    },
  });
  const root = createRoot(dom.window.document.getElementById("root"));
  t.after(async () => {
    await React.act(async () => root.unmount());
    queryClient.clear();
    dom.window.close();
  });
  await React.act(async () => root.render(React.createElement(appQuery.QueryClientProvider, { client: queryClient },
    React.createElement(TaskSourceSyncButton, { taskId: "task", disabled: false, onBeforeSync: () => calls.push("flush") }),
  )));
  return { queryClient, calls, alerts, button: () => dom.window.document.querySelector("button") };
}

test("source sync uses the app's query and mutation caches even with separate React Query contexts", async t => {
  const f = await fixture(t, { title: "Source", description: null, checklist: null });
  assert.equal(f.button().textContent, "task.source.sync");
  await React.act(async () => { f.button().click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  assert.deepEqual(f.calls, ["flush", "task"]);
  assert.deepEqual(f.alerts, ["task.source.syncSuccess"]);
  assert.equal(f.queryClient.getMutationCache().getAll()[0].state.status, "success");
});

test("an ordinary task without a source renders safely with separate React Query contexts", async t => {
  const f = await fixture(t, null);
  assert.equal(f.button(), null);
});
