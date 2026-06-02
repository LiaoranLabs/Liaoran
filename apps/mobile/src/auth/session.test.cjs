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

function loadSession({ calls = [] } = {}) {
  const source = readFileSync(resolve(mobileRoot, "src/auth/session.ts"), "utf8");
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
      if (request === "../collections/comments") {
        return collection("comments", calls);
      }
      if (request === "../collections/labels") {
        return collection("labels", calls);
      }
      if (request === "../collections/projects") {
        return collection("projects", calls);
      }
      if (request === "../collections/tasks") {
        return collection("tasks", calls);
      }
      if (request === "../lib/push-token-registration") {
        return {
          registerRemotePushToken: async () => calls.push("push.register"),
        };
      }
      if (request === "./tokens") {
        return {
          tokens: {
            setBearer: async (token) => calls.push(`bearer.set:${token}`),
          },
        };
      }
      return require(request);
    },
  };

  vm.runInNewContext(outputText, sandbox, { filename: "session.ts" });
  return mod.exports;
}

test("applySession registers remote push after storing the bearer", async () => {
  const calls = [];
  const { applySession } = loadSession({ calls });

  await applySession("session-token");

  assert.equal(calls[0], "bearer.set:session-token");
  assert.ok(calls.includes("push.register"));
  assert.ok(calls.indexOf("push.register") > calls.indexOf("bearer.set:session-token"));
});
