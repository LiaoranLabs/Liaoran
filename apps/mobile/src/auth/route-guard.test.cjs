const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const { dirname, resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

// Transpile-and-run a TS module, resolving its relative imports the
// same way (bare imports fall back to node's require).
function loadTsModule(sourcePath) {
  const source = readFileSync(sourcePath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  const sandboxRequire = (id) =>
    id.startsWith(".")
      ? loadTsModule(resolve(dirname(sourcePath), `${id}.ts`))
      : require(id);
  vm.runInNewContext(
    outputText,
    { module: mod, exports: mod.exports, require: sandboxRequire },
    { filename: sourcePath },
  );
  return mod.exports;
}

function loadRouteGuard() {
  const sourcePath = resolve(mobileRoot, "src/auth/route-guard.ts");
  assert.ok(
    existsSync(sourcePath),
    "src/auth/route-guard.ts should define mobile auth route decisions",
  );
  return loadTsModule(sourcePath);
}

test("app tab is read only from tab routes inside the private group", () => {
  const { getAppTab } = loadRouteGuard();

  assert.equal(getAppTab(["(app)", "(tabs)", "settings"]), "settings");
  assert.equal(getAppTab(["(app)", "(tabs)"]), "");
  assert.equal(getAppTab(["(app)", "tasks", "[id]"]), null);
  assert.equal(getAppTab(["(tabs)", "inbox"]), null);
  assert.equal(getAppTab([]), null);
});

test("post-login destination is the inbox tab", () => {
  const { POST_LOGIN_ROUTE } = loadRouteGuard();
  assert.equal(POST_LOGIN_ROUTE, "/(tabs)/inbox");
});

test("mobile web root routes signed-in users to inbox and signed-out users to apex", () => {
  const { decideRootAuthDestination, POST_LOGIN_ROUTE } = loadRouteGuard();

  const signedIn = decideRootAuthDestination({
    accessToken: "token",
    platform: "web",
  });
  const signedOut = decideRootAuthDestination({
    accessToken: null,
    platform: "web",
  });

  assert.equal(signedIn.type, "internal");
  assert.equal(signedIn.href, POST_LOGIN_ROUTE);
  assert.equal(signedOut.type, "external");
  assert.equal(signedOut.href, "https://liaoran.com/login");
});

test("explicit sign-out lands on apex home on web and app login natively", () => {
  const { getPostSignOutDestination } = loadRouteGuard();

  const signOutWeb = getPostSignOutDestination("web");
  assert.equal(signOutWeb.type, "external");
  assert.equal(signOutWeb.href, "https://liaoran.com/");
  const signOutNative = getPostSignOutDestination("ios");
  assert.equal(signOutNative.type, "internal");
  assert.equal(signOutNative.href, "/(auth)/login");
});

test("native root still sends signed-out users to app login", () => {
  const { decideRootAuthDestination } = loadRouteGuard();

  const destination = decideRootAuthDestination({
    accessToken: null,
    platform: "ios",
  });

  assert.equal(destination.type, "internal");
  assert.equal(destination.href, "/(auth)/login");
});
