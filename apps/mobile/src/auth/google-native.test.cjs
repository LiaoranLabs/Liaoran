const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function loadGoogleNative({
  platform = "android",
  googleModule,
  apiPost = async () => ({ token: "session-token" }),
  applySession = async () => {},
} = {}) {
  const source = readFileSync(
    resolve(mobileRoot, "src/auth/google-native.ts"),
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
      if (request === "react-native") return { Platform: { OS: platform } };
      if (request === "../api/client") return { api: { post: apiPost } };
      if (request === "./session") return { applySession };
      if (request === "@react-native-google-signin/google-signin") {
        if (googleModule instanceof Error) throw googleModule;
        return googleModule;
      }
      return require(request);
    },
  };

  vm.runInNewContext(outputText, sandbox, { filename: "google-native.ts" });
  return mod.exports;
}

function createGoogleModule({
  hasPlayServices = async () => true,
  signIn = async () => ({
    type: "success",
    data: { idToken: "google-id-token" },
  }),
} = {}) {
  const calls = {
    configure: [],
    hasPlayServices: [],
    signIn: 0,
  };
  return {
    calls,
    GoogleSignin: {
      configure: (options) => calls.configure.push(options),
      hasPlayServices: async (options) => {
        calls.hasPlayServices.push(options);
        return hasPlayServices(options);
      },
      signIn: async () => {
        calls.signIn += 1;
        return signIn();
      },
    },
    statusCodes: {
      SIGN_IN_CANCELLED: "SIGN_IN_CANCELLED",
    },
  };
}

test("native Google sign-in should be attempted on Android", () => {
  assert.equal(
    loadGoogleNative({ platform: "android" }).shouldAttemptNativeGoogleSignIn(),
    true,
  );
  assert.equal(
    loadGoogleNative({ platform: "ios" }).shouldAttemptNativeGoogleSignIn(),
    false,
  );
  assert.equal(
    loadGoogleNative({ platform: "web" }).shouldAttemptNativeGoogleSignIn(),
    false,
  );
});

test("native Google sign-in exchanges idToken for a Liaoran session", async () => {
  const posts = [];
  const applied = [];
  const googleModule = createGoogleModule();
  const google = loadGoogleNative({
    googleModule,
    apiPost: async (...args) => {
      posts.push(args);
      return { token: "liaoran-session-token" };
    },
    applySession: async (token) => {
      applied.push(token);
    },
  });

  const session = await google.startNativeGoogleSignIn({
    webClientId: "google-web-client-id",
  });

  assert.equal(session.token, "liaoran-session-token");
  assert.deepEqual(JSON.parse(JSON.stringify(googleModule.calls.configure)), [
    { webClientId: "google-web-client-id" },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(googleModule.calls.hasPlayServices)), [
    { showPlayServicesUpdateDialog: false },
  ]);
  assert.equal(googleModule.calls.signIn, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(posts)), [
    [
      "/auth/sign-in/social",
      {
        provider: "google",
        idToken: { token: "google-id-token" },
      },
    ],
  ]);
  assert.deepEqual(applied, ["liaoran-session-token"]);
});

test("native Google sign-in rejects missing public client id", async () => {
  const googleModule = createGoogleModule();
  const google = loadGoogleNative({ googleModule });

  let error;
  try {
    await google.startNativeGoogleSignIn();
  } catch (e) {
    error = e;
  }

  assert.match(error.message, /Google client id is not configured/);
  assert.equal(google.isNativeGoogleSignInUnavailable(error), true);
  assert.equal(googleModule.calls.signIn, 0);
});

test("native Google sign-in rejects missing idToken without applying session", async () => {
  const applied = [];
  const google = loadGoogleNative({
    googleModule: createGoogleModule({
      signIn: async () => ({
        type: "success",
        data: { idToken: null },
      }),
    }),
    applySession: async (token) => {
      applied.push(token);
    },
  });

  await assert.rejects(
    () =>
      google.startNativeGoogleSignIn({
        webClientId: "google-web-client-id",
      }),
    /Google identity token missing/,
  );
  assert.deepEqual(applied, []);
});

test("native Google sign-in treats cancelled responses as cancellation", async () => {
  const applied = [];
  const google = loadGoogleNative({
    googleModule: createGoogleModule({
      signIn: async () => ({ type: "cancelled", data: null }),
    }),
    applySession: async (token) => {
      applied.push(token);
    },
  });

  let error;
  try {
    await google.startNativeGoogleSignIn({
      webClientId: "google-web-client-id",
    });
  } catch (e) {
    error = e;
  }

  assert.equal(google.isNativeGoogleSignInCancel(error), true);
  assert.deepEqual(applied, []);
});

test("missing Play Services classifies as unavailable for fallback", async () => {
  const applied = [];
  const googleModule = createGoogleModule({
    hasPlayServices: async () => false,
  });
  const google = loadGoogleNative({
    googleModule,
    applySession: async (token) => {
      applied.push(token);
    },
  });

  let error;
  try {
    await google.startNativeGoogleSignIn({
      webClientId: "google-web-client-id",
    });
  } catch (e) {
    error = e;
  }

  assert.match(error.message, /Google Play Services unavailable/);
  assert.equal(google.isNativeGoogleSignInUnavailable(error), true);
  assert.equal(google.isNativeGoogleSignInCancel(error), false);
  assert.equal(googleModule.calls.signIn, 0);
  assert.deepEqual(applied, []);
});

test("native Google cancel errors are identifiable", () => {
  const google = loadGoogleNative({
    googleModule: createGoogleModule(),
  });

  assert.equal(
    google.isNativeGoogleSignInCancel({ code: "SIGN_IN_CANCELLED" }),
    true,
  );
  assert.equal(google.isNativeGoogleSignInCancel(new Error("nope")), false);
});

test("throwing Play Services probes classify as unavailable", async () => {
  const google = loadGoogleNative({
    googleModule: createGoogleModule({
      hasPlayServices: async () => {
        throw new Error("play services check failed");
      },
    }),
  });

  let error;
  try {
    await google.startNativeGoogleSignIn({
      webClientId: "google-web-client-id",
    });
  } catch (e) {
    error = e;
  }

  assert.equal(google.isNativeGoogleSignInUnavailable(error), true);
});

test("missing native module classifies as unavailable", async () => {
  const google = loadGoogleNative({
    googleModule: new Error("module is not linked"),
  });

  let error;
  try {
    await google.startNativeGoogleSignIn({
      webClientId: "google-web-client-id",
    });
  } catch (e) {
    error = e;
  }

  assert.match(error.message, /Native Google sign-in module is not available/);
  assert.equal(google.isNativeGoogleSignInUnavailable(error), true);
});

test("SDK PLAY_SERVICES_NOT_AVAILABLE errors classify as unavailable", () => {
  const google = loadGoogleNative({ googleModule: createGoogleModule() });

  assert.equal(
    google.isNativeGoogleSignInUnavailable({
      code: "PLAY_SERVICES_NOT_AVAILABLE",
    }),
    true,
  );
  assert.equal(
    google.isNativeGoogleSignInUnavailable({ code: "SIGN_IN_CANCELLED" }),
    false,
  );
  assert.equal(google.isNativeGoogleSignInUnavailable(new Error("x")), false);
});
