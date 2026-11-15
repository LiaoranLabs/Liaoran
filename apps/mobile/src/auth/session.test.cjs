const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function accessJwt(userId, sessionId, issuedAt = 1) {
  const encode = (value) =>
    Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
  return `${encode({ alg: "HS256", typ: "liaoran-access+jwt" })}.${encode({
    aud: "liaoran-api",
    exp: issuedAt + 600,
    iat: issuedAt,
    iss: "liaoran",
    nbf: issuedAt,
    sid: sessionId,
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

function loadSession({
  calls = [],
  meId = "user-1",
  getMe = async () => ({ id: meId }),
  issuedAccessToken = accessJwt(meId, "access-session"),
  storedUserId = null,
  storedSessionId = "access-session",
  requestAccessTokenForSession = async (sessionToken) => {
    calls.push(`exchange:${sessionToken}`);
    return issuedAccessToken;
  },
  signOutSession = async () => calls.push("signout.remote"),
  revokeRemotePushToken = async () => calls.push("push.revoke"),
  trackApiPauses = false,
  initialOfflineUserId = null,
  initialSessionToken = null,
  setOwnerError = null,
  clearTokenError = null,
} = {}) {
  const source = readFileSync(
    resolve(mobileRoot, "src/auth/session.ts"),
    "utf8",
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const secureStore = new Map(
    storedUserId === null
      ? []
      : [
          [
            "liaoran-offline-last-user",
            JSON.stringify({
              userId: storedUserId,
              sessionId: storedSessionId,
            }),
          ],
        ],
  );
  let currentAccessToken = null;
  let currentSessionToken = initialSessionToken;
  let authGeneration = 0;
  let activeOfflineUserId = initialOfflineUserId;
  let suspendedOfflineUserId = null;
  let activeApiPauses = 0;
  const clearedOfflineUsers = [];
  const api = {
    get: async (path) => {
      const requestToken = currentAccessToken;
      calls.push(`api.get:${path}:${requestToken}`);
      return getMe(requestToken);
    },
  };
  const pauseApiRequests = () => {
    activeApiPauses += 1;
    if (trackApiPauses) calls.push("api.pause");
    const controller = new AbortController();
    let released = false;
    return {
      waitForDrain: async () => undefined,
      run: (request) => request(controller.signal),
      release: () => {
        if (released) return;
        released = true;
        activeApiPauses -= 1;
        if (trackApiPauses) calls.push("api.resume");
      },
    };
  };
  const mod = { exports: {} };
  const sandbox = {
    atob: (value) => Buffer.from(value, "base64").toString("binary"),
    module: mod,
    exports: mod.exports,
    require: (request) => {
      if (request === "../stores/space-store")
        return { clearSpaceAccount: () => undefined };
      if (request === "./jwt") return require("./jwt.ts");
      if (request === "../api/client") {
        return {
          apiForAuthTransition: () => api,
          pauseApiRequests,
          waitForApiRequestsResumed: async () => undefined,
        };
      }
      if (request === "../lib/secure-storage") {
        return {
          getItemAsync: async (key) => secureStore.get(key) ?? null,
          setItemAsync: async (key, value) => {
            if (setOwnerError && key === "liaoran-offline-last-user") {
              throw setOwnerError;
            }
            secureStore.set(key, value);
            calls.push(`store.set:${key}=${value}`);
          },
          deleteItemAsync: async (key) => {
            secureStore.delete(key);
            calls.push(`store.delete:${key}`);
          },
        };
      }
      if (request === "../offline/runtime") {
        return {
          bindOfflineUser: async (userId) => {
            activeOfflineUserId = userId;
            suspendedOfflineUserId = null;
            calls.push(`offline.bind:${userId}`);
          },
          clearOfflineState: async ({ clearSuspendedUserId } = {}) => {
            calls.push("offline.clear");
            if (activeOfflineUserId) {
              clearedOfflineUsers.push(activeOfflineUserId);
              activeOfflineUserId = null;
              suspendedOfflineUserId = null;
              return;
            }
            if (
              suspendedOfflineUserId &&
              clearSuspendedUserId === suspendedOfflineUserId
            ) {
              clearedOfflineUsers.push(suspendedOfflineUserId);
            }
            suspendedOfflineUserId = null;
          },
          suspendOfflineUser: async () => {
            calls.push("offline.suspend");
            if (activeOfflineUserId) {
              const userId = activeOfflineUserId;
              activeOfflineUserId = null;
              suspendedOfflineUserId = userId;
              return { userId, wasActive: true };
            }
            return suspendedOfflineUserId
              ? { userId: suspendedOfflineUserId, wasActive: false }
              : null;
          },
        };
      }
      if (request === "../lib/push-token-registration") {
        return {
          claimStoredPushRegistrationForCurrentAccount: async () =>
            calls.push("push.claim"),
          registerRemotePushToken: async () => calls.push("push.register"),
          revokeRemotePushToken,
          revokePushTokenBeforeAccountSwitch: async (...args) => {
            try {
              await revokeRemotePushToken(...args);
            } catch {
              // Account-switch revocation is best effort; registration moves
              // installation ownership on the server.
            }
          },
        };
      }
      if (request === "../lib/local-task-reminders") {
        return {
          clearLocalTaskRemindersForAccountChange: async () =>
            calls.push("reminders.clearLocal"),
        };
      }
      if (request === "../query-client") {
        return {
          queryClient: {
            clear: () => calls.push("query.clear"),
          },
        };
      }
      if (request === "./tokens") {
        return {
          tokens: {
            setAccessToken: async (token) => {
              currentAccessToken = token;
              calls.push(`access.set:${token}`);
            },
            getAccessToken: async () => currentAccessToken,
            setSessionToken: async (token) => {
              currentSessionToken = token;
              calls.push(`session.set:${token}`);
            },
            getSessionToken: async () => currentSessionToken,
            clearSessionToken: async () => {
              currentSessionToken = null;
              calls.push("session.clear");
            },
            clear: async () => {
              calls.push("tokens.clear");
              currentAccessToken = null;
              currentSessionToken = null;
              if (clearTokenError) throw clearTokenError;
            },
          },
        };
      }
      if (request === "./access-token") {
        return {
          invalidateAccessTokenRefresh: () => undefined,
          prepareAccessTokenInstallation: () => undefined,
          requestAccessTokenForSession,
          signOutSession,
        };
      }
      if (request === "./auth-transition") {
        return {
          beginAuthTransition: () => {
            authGeneration += 1;
            return authGeneration;
          },
          isCurrentAuthTransition: (candidate) => candidate === authGeneration,
        };
      }
      return require(request);
    },
  };

  vm.runInNewContext(outputText, sandbox, { filename: "session.ts" });
  return {
    ...mod.exports,
    secureStore,
    getCurrentAccessToken: () => currentAccessToken,
    getCurrentSessionToken: () => currentSessionToken,
    getClearedOfflineUsers: () => [...clearedOfflineUsers],
    getActiveApiPauses: () => activeApiPauses,
  };
}

test("applySession suspends the old replica before installing either new auth token", async () => {
  const calls = [];
  const token = accessJwt("user-1", "access-session");
  const { applySession } = loadSession({ calls, issuedAccessToken: token });

  await applySession("better-session");

  assert.ok(calls.indexOf("query.clear") < calls.indexOf("offline.suspend"));
  assert.ok(
    calls.indexOf("offline.suspend") <
      calls.indexOf("session.set:better-session"),
  );
  assert.ok(calls.indexOf("offline.suspend") < calls.indexOf("tokens.clear"));
  assert.ok(
    calls.indexOf("offline.suspend") < calls.indexOf("exchange:better-session"),
  );
  assert.ok(
    calls.indexOf("exchange:better-session") < calls.indexOf("push.revoke"),
  );
  assert.ok(calls.indexOf("push.revoke") < calls.indexOf("tokens.clear"));
  assert.ok(
    calls.indexOf("tokens.clear") < calls.indexOf("session.set:better-session"),
  );
  assert.ok(
    calls.indexOf("exchange:better-session") <
      calls.indexOf("session.set:better-session"),
  );
  assert.ok(
    calls.indexOf("offline.suspend") < calls.indexOf(`access.set:${token}`),
  );
});

test("verified runtime boot starts only after the auth request gate reopens", async () => {
  const calls = [];
  const token = accessJwt("user-A", "session-A");
  const { applyAccessToken } = loadSession({
    calls,
    meId: "user-A",
    trackApiPauses: true,
  });

  await applyAccessToken(token);

  const meIndex = calls.findIndex((call) =>
    call.startsWith("api.get:/users/me:"),
  );
  assert.ok(calls.indexOf("api.pause") < calls.indexOf("query.clear"));
  assert.ok(calls.indexOf("query.clear") < calls.indexOf("offline.suspend"));
  assert.ok(meIndex < calls.indexOf("push.claim"));
  assert.ok(calls.indexOf("api.resume") < calls.indexOf("push.claim"));
  assert.ok(calls.indexOf("push.claim") < calls.indexOf("offline.bind:user-A"));
  assert.ok(calls.indexOf("api.resume") < calls.indexOf("offline.bind:user-A"));
});

test("applySession registers remote push only after owner verification and binding", async () => {
  const calls = [];
  const { applySession } = loadSession({ calls });

  await applySession("session-token");

  assert.ok(calls.includes("push.register"));
  assert.ok(
    calls.indexOf("push.register") > calls.indexOf("offline.bind:user-1"),
  );
});

test("applySession delegates initial reconciliation to the bound offline runtime", async () => {
  const calls = [];
  const { applySession } = loadSession({ calls });

  await applySession("session-token");

  assert.ok(calls.includes("offline.bind:user-1"));
  assert.ok(!calls.includes("local.refresh"));
});

test("applySession binds a different account without clearing its preserved replica", async () => {
  const calls = [];
  const { applySession } = loadSession({
    calls,
    meId: "user-B",
    storedUserId: "user-A",
    storedSessionId: "session-A",
  });

  await applySession("session-B");

  assert.ok(calls.includes("offline.bind:user-B"));
  assert.ok(
    !calls.includes("offline.clear"),
    "other account replica is preserved",
  );
  assert.ok(calls.includes("reminders.clearLocal"));
  assert.ok(
    calls.indexOf("reminders.clearLocal") <
      calls.findIndex((call) => call.startsWith("access.set:")),
    "the previous account's titled reminders clear before the new bearer installs",
  );
  assert.ok(
    calls.includes(
      'store.set:liaoran-offline-last-user={"userId":"user-B","sessionId":"access-session"}',
    ),
  );
});

test("applySession rebinds the same account without clearing its offline state", async () => {
  const calls = [];
  const { applySession } = loadSession({
    calls,
    meId: "user-A",
    storedUserId: "user-A",
  });

  await applySession("session-token");

  assert.ok(calls.includes("offline.bind:user-A"));
  assert.ok(!calls.includes("offline.clear"), "queued offline work survives");
  assert.ok(
    !calls.includes("reminders.clearLocal"),
    "same-account authentication preserves its scheduled reminders",
  );
});

test("applySession records the stable verified access-session owner", async () => {
  const calls = [];
  const { applySession } = loadSession({ calls, meId: "user-A" });

  await applySession("session-token");

  assert.ok(calls.includes("offline.bind:user-A"));
  assert.ok(
    calls.includes(
      'store.set:liaoran-offline-last-user={"userId":"user-A","sessionId":"access-session"}',
    ),
  );
});

test("a refreshed access JWT reuses the verified owner during an offline restart", async () => {
  const calls = [];
  let online = true;
  const first = accessJwt("user-A", "stable-session", 1);
  const refreshed = accessJwt("user-A", "stable-session", 2);
  const { applyAccessToken } = loadSession({
    calls,
    getMe: async () => {
      if (!online) throw new Error("offline");
      return { id: "user-A" };
    },
  });

  await applyAccessToken(first);
  online = false;
  await applyAccessToken(refreshed);

  assert.equal(
    calls.filter((call) => call === "offline.bind:user-A").length,
    2,
  );
  assert.ok(
    calls.includes(
      'store.set:liaoran-offline-last-user={"userId":"user-A","sessionId":"stable-session"}',
    ),
  );
});

test("a token from a new unverified access session cannot bind the previous replica", async () => {
  const calls = [];
  const { applyAccessToken } = loadSession({
    calls,
    storedUserId: "user-A",
    storedSessionId: "session-A",
    getMe: async () => {
      throw new Error("offline");
    },
  });
  const tokenB = accessJwt("user-B", "session-B");

  await assert.rejects(applyAccessToken(tokenB), /offline/);

  assert.ok(!calls.some((call) => call.startsWith("offline.bind:")));
  assert.ok(
    calls.indexOf("offline.suspend") < calls.indexOf(`access.set:${tokenB}`),
  );
});

test("applyAccessToken drops a session token that cannot refresh the installed owner", async () => {
  const calls = [];
  const tokenB = accessJwt("user-B", "session-B");
  const { applyAccessToken, getCurrentAccessToken, getCurrentSessionToken } =
    loadSession({
      calls,
      initialSessionToken: "session-A",
      getMe: async () => ({ id: "user-B" }),
    });

  await applyAccessToken(tokenB);

  assert.equal(getCurrentAccessToken(), tokenB);
  assert.equal(getCurrentSessionToken(), null);
  assert.ok(
    calls.indexOf("session.clear") < calls.indexOf(`access.set:${tokenB}`),
  );
  assert.ok(calls.includes("offline.bind:user-B"));
});

test("applyAccessToken retains the session token named by the access JWT sid", async () => {
  const calls = [];
  const tokenA = accessJwt("user-A", "session-A");
  const { applyAccessToken, getCurrentSessionToken } = loadSession({
    calls,
    initialSessionToken: "session-A",
    getMe: async () => ({ id: "user-A" }),
  });

  await applyAccessToken(tokenA);

  assert.equal(getCurrentSessionToken(), "session-A");
  assert.ok(!calls.includes("session.clear"));
  assert.ok(calls.includes("offline.bind:user-A"));
});

test("logout clears a verified account while its refreshed token is being verified", async () => {
  const calls = [];
  const meStarted = deferred();
  const releaseMe = deferred();
  const first = accessJwt("user-A", "session-A", 1);
  const refreshed = accessJwt("user-A", "session-A", 2);
  let requestCount = 0;
  const { applyAccessToken, clearLocalSessionData, getClearedOfflineUsers } =
    loadSession({
      calls,
      getMe: async () => {
        requestCount += 1;
        if (requestCount === 1) return { id: "user-A" };
        meStarted.resolve();
        await releaseMe.promise;
        return { id: "user-A" };
      },
    });

  await applyAccessToken(first);
  const applyingRefresh = applyAccessToken(refreshed);
  await meStarted.promise;
  await clearLocalSessionData();
  releaseMe.resolve();
  await applyingRefresh;

  assert.deepEqual(getClearedOfflineUsers(), ["user-A"]);
});

test("logout after an unverified account switch preserves the previous replica", async () => {
  const calls = [];
  const tokenA = accessJwt("user-A", "session-A");
  const tokenB = accessJwt("user-B", "session-B");
  let online = true;
  const { applyAccessToken, clearLocalSessionData, getClearedOfflineUsers } =
    loadSession({
      calls,
      getMe: async () => {
        if (!online) throw new Error("verification failed");
        return { id: "user-A" };
      },
    });

  await applyAccessToken(tokenA);
  online = false;
  await assert.rejects(applyAccessToken(tokenB), /verification failed/);
  await clearLocalSessionData();

  assert.deepEqual(getClearedOfflineUsers(), []);
  assert.ok(!calls.includes("offline.bind:user-B"));
});

test("a different account can install after best-effort push revocation fails", async () => {
  const calls = [];
  const tokenA = accessJwt("user-A", "session-A");
  const tokenB = accessJwt("user-B", "session-B");
  let failRevocation = false;
  const { applyAccessToken, getCurrentAccessToken } = loadSession({
    calls,
    getMe: async (token) => ({ id: token === tokenA ? "user-A" : "user-B" }),
    revokeRemotePushToken: async () => {
      calls.push("push.revoke");
      if (failRevocation) throw new Error("push revoke failed");
    },
  });

  await applyAccessToken(tokenA);
  failRevocation = true;
  await applyAccessToken(tokenB);

  assert.equal(getCurrentAccessToken(), tokenB);
  assert.ok(calls.includes(`access.set:${tokenB}`));
  assert.ok(calls.includes("offline.bind:user-B"));
  assert.equal(
    calls.filter((call) => call === "reminders.clearLocal").length,
    1,
  );
});

test("a superseded users/me response cannot persist or rebind its account", async () => {
  const calls = [];
  const aStarted = deferred();
  const releaseA = deferred();
  const tokenA = accessJwt("user-A", "session-A");
  const tokenB = accessJwt("user-B", "session-B");
  const { applyAccessToken, secureStore, getCurrentAccessToken } = loadSession({
    calls,
    getMe: async (token) => {
      if (token === tokenA) {
        aStarted.resolve();
        await releaseA.promise;
        return { id: "user-A" };
      }
      return { id: "user-B" };
    },
  });

  const applyingA = applyAccessToken(tokenA);
  await aStarted.promise;
  await applyAccessToken(tokenB);
  releaseA.resolve();
  await applyingA;

  assert.equal(getCurrentAccessToken(), tokenB);
  assert.deepEqual(JSON.parse(secureStore.get("liaoran-offline-last-user")), {
    userId: "user-B",
    sessionId: "session-B",
  });
  assert.ok(!calls.includes("offline.bind:user-A"));
  assert.equal(calls.at(-2), "offline.bind:user-B");
});

test("logout invalidates an in-flight users/me response before clearing state", async () => {
  const calls = [];
  const meStarted = deferred();
  const releaseMe = deferred();
  const token = accessJwt("user-A", "session-A");
  const { applyAccessToken, clearLocalSessionData, secureStore } = loadSession({
    calls,
    getMe: async () => {
      meStarted.resolve();
      await releaseMe.promise;
      return { id: "user-A" };
    },
  });

  const applying = applyAccessToken(token);
  await meStarted.promise;
  await clearLocalSessionData();
  releaseMe.resolve();
  await applying;

  assert.equal(secureStore.has("liaoran-offline-last-user"), false);
  assert.ok(!calls.includes("offline.bind:user-A"));
  assert.ok(calls.includes("offline.clear"));
});

test("owner persistence failure prevents binding an online account", async () => {
  const calls = [];
  const failure = new Error("secure storage unavailable");
  const { applyAccessToken } = loadSession({ calls, setOwnerError: failure });

  await assert.rejects(
    applyAccessToken(accessJwt("user-1", "session-1")),
    failure,
  );

  assert.ok(!calls.includes("offline.bind:user-1"));
});

test("clearLocalSessionData reports token persistence failures after attempting all cleanup", async () => {
  const calls = [];
  const failure = new Error("token delete failed");
  const { clearLocalSessionData } = loadSession({
    calls,
    storedUserId: "user-A",
    clearTokenError: failure,
  });

  await assert.rejects(clearLocalSessionData(), failure);

  assert.ok(calls.includes("tokens.clear"));
  assert.ok(calls.includes("store.delete:liaoran-offline-last-user"));
  assert.ok(calls.includes("offline.clear"));
});

test("local session clear evicts query cache before detaching the replica", async () => {
  const calls = [];
  const { clearLocalSessionData } = loadSession({
    calls,
    initialOfflineUserId: "user-A",
  });

  await clearLocalSessionData();

  assert.ok(calls.indexOf("query.clear") < calls.indexOf("offline.suspend"));
  assert.ok(calls.indexOf("offline.suspend") < calls.indexOf("tokens.clear"));
});

test("sign-out keeps public API paused through local runtime cleanup", async () => {
  const calls = [];
  const { signOutAndClearLocalSession, getActiveApiPauses } = loadSession({
    calls,
    trackApiPauses: true,
  });

  await signOutAndClearLocalSession();

  const remote = calls.indexOf("signout.remote");
  const clear = calls.indexOf("offline.clear");
  assert.ok(calls.indexOf("api.pause") < remote);
  assert.ok(remote < clear);
  assert.ok(!calls.slice(remote, clear).includes("api.resume"));
  assert.equal(getActiveApiPauses(), 0);
  assert.equal(calls.at(-1), "api.resume");
});

test("push revocation failure cannot prevent local sign-out cleanup", async () => {
  const calls = [];
  const { signOutAndClearLocalSession } = loadSession({
    calls,
    revokeRemotePushToken: async () => {
      calls.push("push.revoke");
      throw new Error("offline");
    },
  });

  await signOutAndClearLocalSession();

  assert.ok(calls.includes("signout.remote"));
  assert.ok(calls.includes("tokens.clear"));
  assert.ok(calls.includes("offline.clear"));
});

test("the access-token identity fallback preserves Unicode names after token installation", async () => {
  const parts = accessJwt("user-1", "session-1").split(".");
  const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  payload.name = "张三 Alice 🌱";
  payload.email = "person@example.com";
  parts[1] = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const session = loadSession();
  await session.applyAccessToken(parts.join("."));
  const identity = await session.readAccessTokenIdentity();
  assert.equal(identity.name, payload.name);
  assert.equal(identity.id, "user-1");
});
