const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const source = fs.readFileSync(
  path.join(__dirname, "push-token-registration.ts"),
  "utf8",
);

const CLAIM_ID_A = "00000000-0000-4000-8000-000000000001";
const CLAIM_ID_B = "00000000-0000-4000-8000-000000000002";

function pushClaim(claimId) {
  return {
    ok: true,
    id: "00000000-0000-4000-8000-000000000099",
    deviceId: "installation-id",
    claimId,
  };
}

function accessJwt(userId) {
  const encode = (value) =>
    Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
  return `${encode({ typ: "liaoran-access+jwt" })}.${encode({
    aud: "liaoran-api",
    iss: "liaoran",
    sid: `session-${userId}`,
    sub: userId,
  })}.signature`;
}

function deferred() {
  let resolvePromise;
  const promise = new Promise((resolve) => {
    resolvePromise = resolve;
  });
  return { promise, resolve: resolvePromise };
}

function loadPushRegistration({
  stored,
  getAccessToken,
  api = {},
  constants = {},
  notificationRuntime = {},
  timers = {},
  onSetItem,
}) {
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  vm.runInNewContext(
    outputText,
    {
      atob: (value) => Buffer.from(value, "base64").toString("binary"),
      crypto: { randomUUID: () => "installation-id" },
      setTimeout: timers.setTimeout ?? (() => 1),
      clearTimeout: timers.clearTimeout ?? (() => undefined),
      module: mod,
      exports: mod.exports,
      require: (request) => {
        if (request === "@liaoran/shared") {
          return { RegisterPushTokenOutput: { parse: (value) => value } };
        }
        if (request === "expo-constants") return { default: constants };
        if (request === "react-native") return { Platform: { OS: "ios" } };
        if (request === "../api/client") {
          return { api, apiWithoutAuthRefresh: api };
        }
        if (request === "../auth/tokens") return { tokens: { getAccessToken } };
        if (request === "./secure-storage") {
          return {
            getItemAsync: async (key) => stored.get(key) ?? null,
            setItemAsync: async (key, value) => {
              stored.set(key, value);
              onSetItem?.(key, value);
            },
            deleteItemAsync: async (key) => stored.delete(key),
          };
        }
        if (request === "./task-reminder-notifications") {
          return notificationRuntime;
        }
        return require(request);
      },
    },
    { filename: "push-token-registration.ts" },
  );
  return mod.exports;
}

test("mobile push registration gets an Expo token with projectId", () => {
  assert.match(source, /getExpoPushTokenAsync\(\{\s*projectId\s*\}\)/s);
  assert.match(
    source,
    /Constants\?\.expoConfig\?\.extra\?\.eas\?\.projectId/,
  );
  assert.match(source, /Constants\?\.easConfig\?\.projectId/);
});

test("mobile push registration posts only token metadata", () => {
  assert.match(
    source,
    /apiWithoutAuthRefresh\.post<unknown>\("\/mobile\/push-tokens"/,
  );
  assert.match(source, /token/);
  assert.match(source, /platform/);
  assert.match(source, /deviceId/);
  assert.match(source, /appVersion/);
  assert.match(source, /LAST_PUSH_TOKEN_KEY/);
  assert.match(source, /claimId: claim\.claimId/);
  assert.match(source, /RegisterPushTokenOutput\.parse/);
  assert.doesNotMatch(source, /description/);
  assert.doesNotMatch(source, /checklist/);
});

test("a delayed A registration cannot post with B's bearer", async () => {
  const stored = new Map();
  const expoLookup = deferred();
  let accessToken = accessJwt("user-A");
  const posts = [];
  const push = loadPushRegistration({
    stored,
    getAccessToken: async () => accessToken,
    api: { post: async (...args) => posts.push(args) },
    constants: {
      expoConfig: { extra: { eas: { projectId: "project-id" } }, version: "1" },
    },
    notificationRuntime: {
      loadNotifications: async () => ({
        getExpoPushTokenAsync: async () => {
          await expoLookup.promise;
          return { data: "expo-token" };
        },
      }),
      configureNotificationRuntime: async () => undefined,
      ensureNotificationPermission: async () => true,
    },
  });

  const registeringA = push.registerRemotePushToken();
  await Promise.resolve();
  await Promise.resolve();
  accessToken = accessJwt("user-B");
  expoLookup.resolve();
  await registeringA;

  assert.deepEqual(posts, []);
  assert.equal(stored.has("liaoran-mobile-last-push-token"), false);
});

test("serialized registration cannot let a completed A request overwrite B's marker", async () => {
  const stored = new Map();
  const firstPostStarted = deferred();
  const finishFirstPost = deferred();
  let accessToken = accessJwt("user-A");
  const postOwners = [];
  const push = loadPushRegistration({
    stored,
    getAccessToken: async () => accessToken,
    api: {
      post: async () => {
        postOwners.push(accessToken);
        if (postOwners.length === 1) {
          firstPostStarted.resolve();
          await finishFirstPost.promise;
        }
        return pushClaim(
          postOwners.length === 1 ? CLAIM_ID_A : CLAIM_ID_B,
        );
      },
    },
    constants: {
      expoConfig: { extra: { eas: { projectId: "project-id" } }, version: "1" },
    },
    notificationRuntime: {
      loadNotifications: async () => ({
        getExpoPushTokenAsync: async () => ({ data: "expo-token" }),
      }),
      configureNotificationRuntime: async () => undefined,
      ensureNotificationPermission: async () => true,
    },
  });

  const registeringA = push.registerRemotePushToken();
  await firstPostStarted.promise;
  accessToken = accessJwt("user-B");
  const registeringB = push.registerRemotePushToken();
  finishFirstPost.resolve();
  await Promise.all([registeringA, registeringB]);

  assert.deepEqual(postOwners, [accessJwt("user-A"), accessJwt("user-B")]);
  assert.deepEqual(
    JSON.parse(stored.get("liaoran-mobile-last-push-token")),
    {
      token: "expo-token",
      userId: "user-B",
      deviceId: "installation-id",
      claimId: CLAIM_ID_B,
    },
  );
});

test("a verified B claims A's persisted installation before permission lookup", async () => {
  const stored = new Map([
    [
      "liaoran-mobile-last-push-token",
      JSON.stringify({
        token: "expo-token-A",
        userId: "user-A",
        deviceId: "installation-id",
        claimId: CLAIM_ID_A,
      }),
    ],
  ]);
  const permissionStarted = deferred();
  const finishPermission = deferred();
  const posts = [];
  const push = loadPushRegistration({
    stored,
    getAccessToken: async () => accessJwt("user-B"),
    api: {
      post: async (...args) => {
        posts.push(args);
        return pushClaim(CLAIM_ID_B);
      },
    },
    constants: {
      expoConfig: { extra: { eas: { projectId: "project-id" } }, version: "1" },
    },
    notificationRuntime: {
      loadNotifications: async () => ({}),
      configureNotificationRuntime: async () => undefined,
      ensureNotificationPermission: async () => {
        permissionStarted.resolve();
        await finishPermission.promise;
        return false;
      },
    },
  });

  const registeringB = push.registerRemotePushToken();
  await permissionStarted.promise;
  assert.equal(posts.length, 1);
  assert.equal(posts[0][0], "/mobile/push-tokens");
  assert.deepEqual(JSON.parse(JSON.stringify(posts[0][1])), {
    token: "expo-token-A",
    platform: "ios",
    deviceId: "installation-id",
    appVersion: "1",
  });
  assert.deepEqual(
    JSON.parse(stored.get("liaoran-mobile-last-push-token")),
    {
      token: "expo-token-A",
      userId: "user-B",
      deviceId: "installation-id",
      claimId: CLAIM_ID_B,
    },
  );
  finishPermission.resolve();
  await registeringB;
});

test("a failed persisted-installation transfer retries until ownership moves", async () => {
  const stored = new Map([
    [
      "liaoran-mobile-last-push-token",
      JSON.stringify({
        token: "expo-token-A",
        userId: "user-A",
        deviceId: "installation-id",
        claimId: CLAIM_ID_A,
      }),
    ],
  ]);
  const scheduled = [];
  const markerWritten = deferred();
  let postCount = 0;
  const push = loadPushRegistration({
    stored,
    getAccessToken: async () => accessJwt("user-B"),
    api: {
      post: async () => {
        postCount += 1;
        if (postCount === 1) throw new Error("temporary transfer failure");
        return pushClaim(CLAIM_ID_B);
      },
    },
    notificationRuntime: {
      loadNotifications: async () => null,
    },
    timers: {
      setTimeout: (callback) => {
        scheduled.push(callback);
        return scheduled.length;
      },
      clearTimeout: () => undefined,
    },
    onSetItem: (key, value) => {
      if (
        key === "liaoran-mobile-last-push-token" &&
        JSON.parse(value).userId === "user-B"
      ) {
        markerWritten.resolve();
      }
    },
  });

  await push.registerRemotePushToken();
  assert.equal(postCount, 1);
  assert.equal(scheduled.length, 1);

  scheduled[0]();
  await markerWritten.promise;
  assert.equal(postCount, 2);
  assert.deepEqual(
    JSON.parse(stored.get("liaoran-mobile-last-push-token")),
    {
      token: "expo-token-A",
      userId: "user-B",
      deviceId: "installation-id",
      claimId: CLAIM_ID_B,
    },
  );
});

test("mobile push registration can revoke the last registered token", () => {
  assert.match(source, /export async function revokeRemotePushToken/);
  assert.match(source, /SecureStore\.getItemAsync\(LAST_PUSH_TOKEN_KEY\)/);
  assert.match(
    source,
    /encodeURIComponent\(registration\.token\)/,
  );
  assert.match(source, /SecureStore\.deleteItemAsync\(LAST_PUSH_TOKEN_KEY\)/);
});

test("failed push revocation retains the local marker for retry", async () => {
  const stored = new Map([
    [
      "liaoran-mobile-last-push-token",
      JSON.stringify({
        token: "expo-token-A",
        userId: "user-A",
        deviceId: "installation-A",
        claimId: CLAIM_ID_A,
      }),
    ],
  ]);
  const push = loadPushRegistration({
    stored,
    getAccessToken: async () => accessJwt("user-A"),
  });

  await assert.rejects(
    push.revokeRemotePushToken({
      delete: async () => {
        throw new Error("network failed");
      },
    }),
    /network failed/,
  );
  assert.deepEqual(
    JSON.parse(stored.get("liaoran-mobile-last-push-token")),
    {
      token: "expo-token-A",
      userId: "user-A",
      deviceId: "installation-A",
      claimId: CLAIM_ID_A,
    },
  );
});

test("a delayed A revocation cannot delete B's newer claim marker", async () => {
  const markerB = {
    token: "expo-token-B",
    userId: "user-B",
    deviceId: "installation-id",
    claimId: CLAIM_ID_B,
  };
  const stored = new Map([
    [
      "liaoran-mobile-last-push-token",
      JSON.stringify({
        token: "expo-token-A",
        userId: "user-A",
        deviceId: "installation-id",
        claimId: CLAIM_ID_A,
      }),
    ],
  ]);
  const deleteStarted = deferred();
  const finishDelete = deferred();
  const push = loadPushRegistration({
    stored,
    getAccessToken: async () => accessJwt("user-A"),
  });

  const revokingA = push.revokeRemotePushToken({
    delete: async () => {
      deleteStarted.resolve();
      await finishDelete.promise;
    },
  });
  await deleteStarted.promise;
  stored.set("liaoran-mobile-last-push-token", JSON.stringify(markerB));
  finishDelete.resolve();
  await revokingA;

  assert.deepEqual(
    JSON.parse(stored.get("liaoran-mobile-last-push-token")),
    markerB,
  );
});

test("registration waits for an in-flight account revocation", async () => {
  const stored = new Map([
    [
      "liaoran-mobile-last-push-token",
      JSON.stringify({
        token: "expo-token-A",
        userId: "user-A",
        deviceId: "installation-id",
        claimId: CLAIM_ID_A,
      }),
    ],
  ]);
  const deleteStarted = deferred();
  const finishDelete = deferred();
  const tokenPrepared = deferred();
  let accessToken = accessJwt("user-A");
  const posts = [];
  const push = loadPushRegistration({
    stored,
    getAccessToken: async () => accessToken,
    api: {
      post: async (...args) => {
        posts.push(args);
        return pushClaim(CLAIM_ID_B);
      },
    },
    constants: {
      expoConfig: { extra: { eas: { projectId: "project-id" } }, version: "1" },
    },
    notificationRuntime: {
      loadNotifications: async () => ({
        getExpoPushTokenAsync: async () => {
          tokenPrepared.resolve();
          return { data: "expo-token-B" };
        },
      }),
      configureNotificationRuntime: async () => undefined,
      ensureNotificationPermission: async () => true,
    },
  });

  const revokingA = push.revokeRemotePushToken({
    delete: async () => {
      deleteStarted.resolve();
      await finishDelete.promise;
    },
  });
  await deleteStarted.promise;
  accessToken = accessJwt("user-B");
  const registeringB = push.registerRemotePushToken();
  await Promise.resolve();
  assert.equal(posts.length, 0);

  finishDelete.resolve();
  await tokenPrepared.promise;
  await Promise.all([revokingA, registeringB]);
  assert.equal(posts.length, 1);
  assert.deepEqual(
    JSON.parse(stored.get("liaoran-mobile-last-push-token")),
    {
      token: "expo-token-B",
      userId: "user-B",
      deviceId: "installation-id",
      claimId: CLAIM_ID_B,
    },
  );
});

test("a persisted A registration must be revoked before a cold B switch", async () => {
  const stored = new Map([
    [
      "liaoran-mobile-last-push-token",
      JSON.stringify({
        token: "expo-token-A",
        userId: "user-A",
        deviceId: "installation-A",
        claimId: CLAIM_ID_A,
      }),
    ],
  ]);
  const calls = [];
  const push = loadPushRegistration({
    stored,
    getAccessToken: async () => accessJwt("user-A"),
  });

  await push.revokePushTokenBeforeAccountSwitch(accessJwt("user-B"), {
    delete: async (path, body) => calls.push([path, body]),
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "/mobile/push-tokens/expo-token-A");
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0][1])), {
    deviceId: "installation-A",
    claimId: CLAIM_ID_A,
  });
  assert.equal(stored.has("liaoran-mobile-last-push-token"), false);
});

test("missing A credentials retain the marker without blocking B", async () => {
  const stored = new Map([
    [
      "liaoran-mobile-last-push-token",
      JSON.stringify({
        token: "expo-token-A",
        userId: "user-A",
        deviceId: "installation-A",
        claimId: CLAIM_ID_A,
      }),
    ],
  ]);
  const push = loadPushRegistration({
    stored,
    getAccessToken: async () => null,
  });

  await push.revokePushTokenBeforeAccountSwitch(accessJwt("user-B"), {
    delete: async () => undefined,
  });
  assert.equal(stored.has("liaoran-mobile-last-push-token"), true);
});
