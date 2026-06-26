const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function collection(name, calls) {
  return {
    [`${name}Collection`]: {
      utils: {
        refetch: async () => calls.push(`${name}.refetch`),
      },
    },
  };
}

function loadRefresh({ calls = [] } = {}) {
  const source = readFileSync(
    resolve(mobileRoot, "src/lib/use-task-list-refresh.ts"),
    "utf8",
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  const sandbox = {
    module: mod,
    exports: mod.exports,
    require: (request) => {
      if (request === "react") {
        return {
          useCallback: (fn) => fn,
          useRef: (value) => ({ current: value }),
          useState: (value) => [value, () => undefined],
        };
      }
      if (request === "../collections/tasks") return collection("tasks", calls);
      if (request === "../collections/projects")
        return collection("projects", calls);
      if (request === "../collections/labels") return collection("labels", calls);
      if (request === "../collections/sections")
        return collection("sections", calls);
      if (request === "../query-client") {
        return {
          queryClient: {
            cancelQueries: async ({ queryKey, exact }) =>
              calls.push(`cancel:${queryKey.join(":")}:${String(exact)}`),
          },
        };
      }
      return require(request);
    },
  };

  vm.runInNewContext(outputText, sandbox, {
    filename: "use-task-list-refresh.ts",
  });
  return mod.exports;
}

test("refreshTaskListCollections cancels collection queries before refetching", async () => {
  const calls = [];
  const { refreshTaskListCollections } = loadRefresh({ calls });

  await refreshTaskListCollections();

  const collections = ["tasks", "projects", "labels", "sections"];
  assert.deepEqual(
    calls.filter((call) => call.startsWith("cancel:")),
    collections.map((name) => `cancel:${name}-collection:true`),
  );
  assert.deepEqual(
    calls.filter((call) => call.endsWith(".refetch")),
    collections.map((name) => `${name}.refetch`),
  );
  const firstCancelIndex = calls.findIndex((call) => call.startsWith("cancel:"));
  const firstRefetchIndex = calls.findIndex((call) =>
    call.endsWith(".refetch"),
  );
  assert.ok(firstCancelIndex >= 0, "collection queries are canceled");
  assert.ok(firstCancelIndex < firstRefetchIndex, "cancel happens before refetch");
});
