const assert = require("node:assert/strict");
const cp = require("node:child_process");
const Module = require("node:module");
const path = require("node:path");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

function withReactNavigationStub(run) {
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "@react-navigation/native") {
      return { validatePathConfig: () => {} };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    return run();
  } finally {
    Module._load = originalLoad;
  }
}

test("settings skills target resolves to the registered skills settings screen", () => {
  withReactNavigationStub(() => {
    const { resolveHref } = require(resolve(
      mobileRoot,
      "node_modules/expo-router/build/link/href.js",
    ));
    const { getRoutes } = require(resolve(
      mobileRoot,
      "node_modules/expo-router/build/getRoutes.js",
    ));
    const { getReactNavigationConfig } = require(resolve(
      mobileRoot,
      "node_modules/expo-router/build/getReactNavigationConfig.js",
    ));
    const { INTERNAL_SLOT_NAME } = require(resolve(
      mobileRoot,
      "node_modules/expo-router/build/constants.js",
    ));
    const { getStateFromPath } = require(resolve(
      mobileRoot,
      "node_modules/expo-router/build/fork/getStateFromPath.js",
    ));
    const href = resolveHref({ pathname: "/settings/skills" });

    const files = cp
      .execFileSync("find", [resolve(mobileRoot, "app"), "-type", "f"])
      .toString()
      .trim()
      .split("\n")
      .filter(Boolean);
    const keys = files.map(
      (file) => `./${path.relative(resolve(mobileRoot, "app"), file)}`,
    );
    const context = () => ({ default: () => null });
    context.keys = () => keys;
    context.resolve = (key) => key;
    context.id = "settings-skills-route-test";

    const routes = getRoutes(context, { platform: "ios", importMode: "sync" });
    const rootConfig = getReactNavigationConfig(routes, true);
    const state = getStateFromPath(
      href,
      {
        screens: {
          [INTERNAL_SLOT_NAME]: {
            path: "",
            ...rootConfig,
          },
        },
      },
      ["(tabs)", "settings"],
    );

    assert.equal(href, "/settings/skills");
    assert.deepEqual(
      state.routes[0].state.routes.map((route) => route.name),
      ["settings/skills"],
    );
    assert.equal(state.routes[0].state.routes[0].path, "/settings/skills");
  });
});
