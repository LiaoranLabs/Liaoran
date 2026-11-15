const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function deferred() {
  let resolvePromise;
  const promise = new Promise((resolvePromiseValue) => {
    resolvePromise = resolvePromiseValue;
  });
  return { promise, resolve: resolvePromise };
}

function transpile(path) {
  return ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
}

function loadRequestGate() {
  const mod = { exports: {} };
  vm.runInNewContext(
    transpile(resolve(mobileRoot, "src/api/request-gate.ts")),
    {
      AbortController,
      module: mod,
      exports: mod.exports,
      require,
    },
    { filename: "request-gate.ts" },
  );
  return mod.exports;
}

async function flush() {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
}

function loadUseWs({ gate, resolveWsAuthDecision }) {
  const sockets = [];
  const timers = [];
  const reconciles = [];
  const invalidations = [];
  const identityRefreshes = [];
  let cleanup = () => undefined;

  class FakeWebSocket {
    static CONNECTING = 0;
    static OPEN = 1;

    constructor(url) {
      this.url = url;
      this.readyState = FakeWebSocket.CONNECTING;
      this.closeCalls = 0;
      this.onopen = null;
      this.onmessage = null;
      this.onclose = null;
      sockets.push(this);
    }

    close() {
      this.closeCalls += 1;
      this.readyState = 3;
    }
  }

  const mod = { exports: {} };
  vm.runInNewContext(
    transpile(resolve(mobileRoot, "src/lib/use-ws.ts")),
    {
      URL,
      WebSocket: FakeWebSocket,
      clearTimeout: () => undefined,
      setTimeout: (run, delay) => {
        timers.push({ run, delay });
        return timers.length;
      },
      module: mod,
      exports: mod.exports,
      require: (request) => {
        if (request === "react") {
          return {
            useEffect: (effect) => {
              cleanup = effect() ?? (() => undefined);
            },
          };
        }
        if (request === "../api/request-gate") return gate;
        if (request === "../offline/runtime") {
          return {
            offlineRuntime: {
              reconcile: (head) => reconciles.push(head),
              notifyWsConnected: () => undefined,
            },
          };
        }
        if (request === "../query-client") {
          return {
            queryClient: {
              invalidateQueries: ({ queryKey }) => {
                invalidations.push(queryKey);
              },
            },
          };
        }
        if (request === "./env") {
          return { CLOUD_URL: "https://liaoran.test" };
        }
        if (request === "./use-workspace-files") {
          return {
            workspaceFileShareKeyPrefix: ["workspace-file-share"],
            workspaceFileShareKey: (path) => ["workspace-file-share", path],
          };
        }
        if (request === "../stores/space-store")
          return {
            getSpaceSnapshot: () => ({ userId: "user-1" }),
            isCurrentSpace: () => true,
            scopedUrl: (url) => url,
            subscribeSpace: () => () => undefined,
          };
        if (request === "./user-profile-cache") return { refreshUserProfileQueries: async (client, isCurrent) => {
          if (!isCurrent()) return false;
          for (const family of ["me", "profile", "users", "agents", "comments", "spaces", "organization", "organization-people"]) client.invalidateQueries({ queryKey: [family] });
          return true;
        } };
        if (request === "./user-profile") return { refreshUserProfileIdentity: async (userId) => { identityRefreshes.push(userId); } };
        if (request === "./ws-auth") return { resolveWsAuthDecision };
        return require(request);
      },
    },
    { filename: "use-ws.ts" },
  );

  return {
    ...mod.exports,
    cleanup: () => cleanup(),
    invalidations,
    identityRefreshes,
    reconciles,
    sockets,
    timers,
  };
}

test("workspace events refresh mobile share status queries", async () => {
  const gate = loadRequestGate();
  const realtime = loadUseWs({
    gate,
    resolveWsAuthDecision: async () => ({ type: "connect", token: "token-A" }),
  });
  realtime.useWsConnection();
  await flush();

  const socket = realtime.sockets[0];
  socket.onmessage({
    data: JSON.stringify({
      type: "workspace.files-changed",
      path: "/report.txt",
      changeType: "update",
      entryType: "file",
    }),
  });
  assert.deepEqual(JSON.parse(JSON.stringify(realtime.invalidations)), [
    ["workspace-files"],
    ["workspace-file"],
    ["workspace-file-share", "/report.txt"],
  ]);

  realtime.invalidations.length = 0;
  socket.onmessage({
    data: JSON.stringify({
      type: "workspace.file-share-changed",
      path: "/report.txt",
    }),
  });
  assert.deepEqual(JSON.parse(JSON.stringify(realtime.invalidations)), [
    ["workspace-file-share", "/report.txt"],
  ]);
  realtime.cleanup();
});

test("auth pause closes A socket, ignores queued A events, and reconnects B only on resume", async () => {
  const gate = loadRequestGate();
  let token = "token-A";
  const realtime = loadUseWs({
    gate,
    resolveWsAuthDecision: async () => ({ type: "connect", token }),
  });
  realtime.useWsConnection();
  await flush();

  assert.equal(realtime.sockets.length, 1);
  const socketA = realtime.sockets[0];
  const queuedMessage = socketA.onmessage;
  const queuedClose = socketA.onclose;
  const pause = gate.pauseApiRequests();

  assert.equal(socketA.closeCalls, 1);
  assert.equal(socketA.onopen, null);
  assert.equal(socketA.onmessage, null);
  assert.equal(socketA.onclose, null);
  queuedMessage({
    data: JSON.stringify({ type: "sync.changed", head: 7 }),
  });
  queuedClose();
  assert.deepEqual(realtime.reconciles, []);
  assert.deepEqual(realtime.timers, []);

  token = "token-B";
  pause.release();
  await flush();

  assert.equal(realtime.sockets.length, 2);
  assert.match(realtime.sockets[1].url, /token=token-B/);
  realtime.cleanup();
});

test("an auth lookup from the A epoch cannot create a socket after B resumes", async () => {
  const gate = loadRequestGate();
  const releaseA = deferred();
  let authCalls = 0;
  const realtime = loadUseWs({
    gate,
    resolveWsAuthDecision: async () => {
      authCalls += 1;
      if (authCalls === 1) return releaseA.promise;
      return { type: "connect", token: "token-B" };
    },
  });
  realtime.useWsConnection();
  await flush();

  const pause = gate.pauseApiRequests();
  pause.release();
  releaseA.resolve({ type: "connect", token: "token-A" });
  await flush();

  assert.equal(authCalls, 2);
  assert.equal(realtime.sockets.length, 1);
  assert.match(realtime.sockets[0].url, /token=token-B/);
  realtime.cleanup();
});

test("profile websocket events refresh member names and only renew the current actor's identity", async () => {
  const gate = loadRequestGate();
  const realtime = loadUseWs({ gate, resolveWsAuthDecision: async () => ({ type: "connect", token: "token-A" }) });
  realtime.useWsConnection();
  await flush();
  realtime.sockets[0].onmessage({ data: JSON.stringify({ type: "user.updated", userId: "other-member" }) });
  await flush();
  assert.ok(realtime.invalidations.some((key) => key[0] === "organization-people"));
  assert.ok(realtime.invalidations.some((key) => key[0] === "comments"));
  assert.equal(realtime.identityRefreshes.length, 0);
  realtime.sockets[0].onmessage({ data: JSON.stringify({ type: "user.updated", userId: "user-1" }) });
  await flush();
  assert.deepEqual(realtime.identityRefreshes, ["user-1"]);
  realtime.cleanup();
});
