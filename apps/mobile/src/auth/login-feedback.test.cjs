const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");
const sharedRoot = resolve(mobileRoot, "../../packages/shared");

function loadLogin({ authModes, queryError = true, startWebLoginFlow } = {}) {
  const states = [];
  const modules = new Map();
  const navigations = [];
  const providersStarted = [];
  let stateIndex = 0;
  let authModesError = queryError
    ? new Error("Sign-in options request failed")
    : null;

  function useState(initial) {
    const index = stateIndex++;
    if (!(index in states)) {
      states[index] = typeof initial === "function" ? initial() : initial;
    }
    return [
      states[index],
      (next) => {
        states[index] = typeof next === "function" ? next(states[index]) : next;
      },
    ];
  }

  const jsx = (type, props) => ({ type, props });
  const useI18n = () => ({ t: (key) => en[key] ?? key });
  const mocks = {
    react: {
      useState,
      useRef: (initial) => useState(() => ({ current: initial }))[0],
      // Startup subscriptions are outside these render/submit regressions.
      useEffect: () => {},
    },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "react-native": {
      Platform: { OS: "android" },
      ActivityIndicator: "ActivityIndicator",
      Pressable: "Pressable",
      Text: "Text",
      View: "View",
      Keyboard: { dismiss: () => {} },
      StyleSheet: { create: (styles) => styles },
    },
    "@tanstack/react-query": {
      useQuery: () => ({
        data: authModes,
        error: authModesError,
        isError: authModesError !== null,
        isLoading: false,
        isRefetching: false,
        refetch: async () => {},
      }),
    },
    "expo-router": { router: { replace: (href) => navigations.push(href) } },
    "expo-apple-authentication": {},
    "react-native-keyboard-controller": {
      KeyboardAwareScrollView: "KeyboardAwareScrollView",
    },
    "react-native-reanimated": {
      default: { View: "Animated.View" },
      __esModule: true,
      useAnimatedStyle: (callback) => callback(),
      useSharedValue: (value) => ({ value }),
      withTiming: (value) => value,
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "../../src/api/client": { api: {} },
    "../../src/auth/apple-native": {},
    "../../src/auth/email-auth-form": { EmailAuthForm: "EmailAuthForm" },
    "../../src/auth/oauth": {
      startWebLoginFlow: (provider) => {
        providersStarted.push(provider);
        return startWebLoginFlow(provider);
      },
    },
    "../../src/auth/route-guard": { POST_LOGIN_ROUTE: "/(tabs)/inbox" },
    "../../src/auth/web-login": {},
    "../../src/auth/social-provider-logo": {
      SocialProviderLogo: "SocialProviderLogo",
    },
    "../../src/lib/app-version": { APP_VERSION: "test" },
    "../../src/lib/i18n": { useI18n },
    "../lib/i18n": { useI18n },
    "../../../../logo.svg": { default: "Logo", __esModule: true },
  };
  const realModules = {
    "@liaoran/shared": resolve(sharedRoot, "src/auth.ts"),
    "@liaoran/shared/util/abort": resolve(sharedRoot, "src/util/abort.ts"),
    "../../src/api/request-gate": resolve(
      mobileRoot,
      "src/api/request-gate.ts",
    ),
    "../../src/auth/auth-error-alert": resolve(
      mobileRoot,
      "src/auth/auth-error-alert.tsx",
    ),
    "../../src/auth/social-providers": resolve(
      mobileRoot,
      "src/auth/social-providers.ts",
    ),
    "../../src/auth/social-provider-button-styles": resolve(
      mobileRoot,
      "src/auth/social-provider-button-styles.ts",
    ),
  };

  function loadModule(filename) {
    if (modules.has(filename)) return modules.get(filename);
    const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    });
    const mod = { exports: {} };
    vm.runInNewContext(
      outputText,
      {
        module: mod,
        exports: mod.exports,
        AbortController,
        require: (request) => {
          if (request in mocks) return mocks[request];
          if (request in realModules) return loadModule(realModules[request]);
          throw new Error(`Unexpected login dependency: ${request}`);
        },
      },
      { filename },
    );
    modules.set(filename, mod.exports);
    return mod.exports;
  }

  const { en } = loadModule(resolve(sharedRoot, "src/locales/en.ts"));
  const { default: Login } = loadModule(
    resolve(mobileRoot, "app/(auth)/login.tsx"),
  );
  return {
    en,
    navigations,
    providersStarted,
    requestGate: loadModule(realModules["../../src/api/request-gate"]),
    setAuthModesResult(result) {
      authModes = result.data;
      authModesError = result.error ?? null;
    },
    render: () => {
      stateIndex = 0;
      return Login();
    },
  };
}

function nodes(tree) {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree || typeof tree !== "object") return [];
  return [tree, ...nodes(tree.props?.children)];
}

function textContent(tree) {
  if (Array.isArray(tree)) return tree.map(textContent).join(" ");
  if (typeof tree === "string") return tree;
  return tree && typeof tree === "object"
    ? textContent(tree.props?.children)
    : "";
}

function pressGoogle(tree) {
  const button = nodes(tree).find(
    (node) =>
      node.props?.provider === "google" &&
      typeof node.props.onPress === "function",
  );
  assert.ok(button, "native Google sign-in remains available");
  button.props.onPress();
}

function findAuthFailure(tree) {
  return nodes(tree).find((node) => node.type?.name === "AuthErrorAlert");
}

test("sign-in options loading failure is not presented as a failed sign-in", () => {
  const login = loadLogin();
  const tree = login.render();

  assert.ok(
    textContent(tree).includes(login.en["login.error.authModesUnavailable"]),
  );
  assert.ok(
    !textContent(tree).includes(login.en["login.error.oauthFailed.body"]),
  );
  assert.equal(findAuthFailure(tree), undefined);
});

test("a background options error does not hide usable cached sign-in options", () => {
  const login = loadLogin({
    authModes: { emailAuth: true, socialProviders: ["google"] },
  });
  const tree = login.render();

  assert.ok(
    !textContent(tree).includes(login.en["login.error.authModesUnavailable"]),
  );
  assert.ok(
    !textContent(tree).includes(login.en["login.error.oauthFailed.body"]),
  );
  assert.ok(nodes(tree).some((node) => node.type === "EmailAuthForm"));
  assert.equal(findAuthFailure(tree), undefined);
});

test("pending Google sign-in hides an earlier options error until navigation", async () => {
  let completeSignIn;
  const completion = new Promise((resolvePromise) => {
    completeSignIn = resolvePromise;
  });
  const login = loadLogin({ startWebLoginFlow: () => completion });
  const initial = login.render();
  assert.ok(
    textContent(initial).includes(login.en["login.error.authModesUnavailable"]),
  );
  pressGoogle(initial);

  const pending = login.render();
  assert.deepEqual(login.providersStarted, ["google"]);
  assert.ok(
    nodes(pending).some((node) => node.props?.testID === "login-submit-loading"),
  );
  assert.ok(
    !textContent(pending).includes(login.en["login.error.authModesUnavailable"]),
  );
  assert.equal(findAuthFailure(pending), undefined);
  assert.deepEqual(login.navigations, []);

  completeSignIn({ kind: "success", token: "session-token" });
  await new Promise(setImmediate);
  assert.deepEqual(login.navigations, ["/(tabs)/inbox"]);
  assert.ok(
    !textContent(login.render()).includes(
      login.en["login.error.authModesUnavailable"],
    ),
  );
});

for (const localSignInPending of [true, false]) {
  const scenario = localSignInPending
    ? "while Google sign-in is pending"
    : "without local sign-in state (email sign-in or a remounted page)";

  test(`session transition cancellation is not an error ${scenario}`, async () => {
    let completeSignIn;
    const completion = new Promise((resolvePromise) => {
      completeSignIn = resolvePromise;
    });
    const login = loadLogin({
      queryError: false,
      authModes: { emailAuth: true, socialProviders: ["google"] },
      startWebLoginFlow: () => completion,
    });
    if (localSignInPending) pressGoogle(login.render());

    const pause = login.requestGate.pauseApiRequests();
    try {
      await assert.rejects(
        login.requestGate.runApiRequest(() => {
          assert.fail("ordinary requests must not run during sign-in");
        }),
        (error) => {
          login.setAuthModesResult({ data: undefined, error });
          return error instanceof login.requestGate.ApiRequestsPausedError;
        },
      );

      const pending = login.render();
      assert.ok(
        !textContent(pending).includes(
          login.en["login.error.authModesUnavailable"],
        ),
      );
      assert.ok(
        !textContent(pending).includes(login.en["login.error.oauthFailed.body"]),
      );
      assert.equal(findAuthFailure(pending), undefined);
      assert.deepEqual(login.navigations, []);
    } finally {
      pause.release();
    }

    // The query can retain the cancellation after ordinary requests resume.
    assert.ok(
      !textContent(login.render()).includes(
        login.en["login.error.authModesUnavailable"],
      ),
    );
    if (localSignInPending) {
      completeSignIn({ kind: "success", token: "session-token" });
      await new Promise(setImmediate);
      assert.deepEqual(login.navigations, ["/(tabs)/inbox"]);
      assert.equal(findAuthFailure(login.render()), undefined);
    }
  });
}

test("an in-flight options request cancelled by sign-in stays silent", async () => {
  const login = loadLogin({ queryError: false });
  const request = login.requestGate
    .runApiRequest(
      (signal) =>
        new Promise((resolveRequest, reject) => {
          signal.addEventListener("abort", () => {
            reject(new DOMException("The operation was aborted", "AbortError"));
          });
        }),
    )
    .catch((error) => {
      login.setAuthModesResult({ error });
    });
  const pause = login.requestGate.pauseApiRequests();
  try {
    await request;
    const tree = login.render();
    assert.ok(
      !textContent(tree).includes(login.en["login.error.authModesUnavailable"]),
    );
    assert.equal(findAuthFailure(tree), undefined);
  } finally {
    pause.release();
  }
});

test("a real Google sign-in failure still renders the generic auth error", async () => {
  const login = loadLogin({
    queryError: false,
    authModes: { emailAuth: false, socialProviders: ["google"] },
    startWebLoginFlow: async () => {
      throw new Error("Provider unavailable");
    },
  });
  pressGoogle(login.render());
  await new Promise(setImmediate);

  const tree = login.render();
  const failure = findAuthFailure(tree);
  assert.ok(failure);
  assert.equal(failure.props.failure, "oauth_failed");
  assert.equal(failure.props.provider, "google");
  // Render the real alert too, covering its user-visible generic message.
  assert.ok(
    textContent(failure.type(failure.props)).includes(
      login.en["login.error.oauthFailed.body"],
    ),
  );
  assert.ok(
    !nodes(tree).some((node) => node.props?.testID === "login-submit-loading"),
  );
  assert.deepEqual(login.navigations, []);
});
