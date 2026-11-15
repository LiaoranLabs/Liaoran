const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");
const { createHttpClient } = require(
  resolve(mobileRoot, "../../packages/shared/src/http/client.ts"),
);
const reactNativeRequire = createRequire(require.resolve("react-native/package.json"));
const { AbortController: NativeAbortController } = reactNativeRequire(
  "abort-controller/dist/abort-controller",
);

function testBothRuntimes(name, run) {
  for (const [runtime, Controller] of [
    ["Node", AbortController],
    ["React Native", NativeAbortController],
  ]) {
    test(`${name} [${runtime}]`, () => run(Controller));
  }
}

function cancellationError(controller) {
  return controller.signal.reason ?? { name: "AbortError" };
}

function deferred() {
  let resolvePromise;
  const promise = new Promise((resolve) => {
    resolvePromise = resolve;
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

function loadRequestGate(AbortController) {
  const mod = { exports: {} };
  vm.runInNewContext(
    transpile(resolve(mobileRoot, "src/api/request-gate.ts")),
    {
      AbortController,
      ReadableStream,
      module: mod,
      exports: mod.exports,
      require,
    },
    { filename: "request-gate.ts" },
  );
  return mod.exports;
}

function loadClient({
  AbortController,
  getAccessToken,
  fetch,
  refreshAccessToken = async () => false,
  space = null,
}) {
  let selected = { userId: "user-1", space, epoch: 0, switching: false };
  const gate = loadRequestGate(AbortController);
  const mod = { exports: {} };
  const sandbox = {
    AbortController,
    Intl,
    fetch,
    module: mod,
    exports: mod.exports,
    require: (request) => {
      if (request === "@liaoran/shared/http") {
        return { createHttpClient };
      }
      if (request === "../auth/access-token") {
        return { refreshAccessToken };
      }
      if (request === "../auth/tokens") {
        return { tokens: { getAccessToken } };
      }
      if (request === "../lib/env") {
        return { CLOUD_URL: "https://liaoran.test" };
      }
      if (request === "../lib/locale-preference") {
        return { getStoredLocalePreference: async () => "en" };
      }
      if (request === "../stores/space-store") return {
        getSpaceSnapshot: () => selected,
        getSpaceHeaders: (scope) => scope.space?.kind === "organization"
          ? { "X-Liaoran-Space": scope.space.id } : {},
      };
      if (request === "./request-gate") return gate;
      return require(request);
    },
  };
  vm.runInNewContext(
    transpile(resolve(mobileRoot, "src/api/client.ts")),
    sandbox,
    { filename: "client.ts" },
  );
  return {
    ...mod.exports,
    setAccount: (userId) => { selected = { ...selected, userId }; },
    setSpace: (space) => { selected = { ...selected, space, epoch: selected.epoch + 1 }; },
  };
}

testBothRuntimes("sign-in verifies the new owner's identity through the real HTTP client", async (AbortController) => {
  const calls = [];
  let refreshCalls = 0;
  const client = loadClient({
    AbortController,
    getAccessToken: async () => "token-B",
    refreshAccessToken: async () => {
      refreshCalls += 1;
      return false;
    },
    fetch: async (url, init) => {
      calls.push([url, init.method, new Headers(init.headers).get("Authorization")]);
      return new Response(JSON.stringify({ id: "user-B" }), {
        headers: { "Content-Type": "application/json" },
      });
    },
  });
  const pause = client.pauseApiRequests();
  await pause.waitForDrain();
  const identity = await client.apiForAuthTransition(pause).get("/users/me");
  assert.deepEqual(identity, { id: "user-B" });
  assert.deepEqual(calls, [
    ["https://liaoran.test/api/users/me", "GET", "Bearer token-B"],
  ]);
  assert.equal(refreshCalls, 0);
  await pause.waitForDrain();
  pause.release();
});

testBothRuntimes("already cancelled JSON and stream requests never read credentials or fetch", async (AbortController) => {
  const client = loadClient({
    AbortController,
    getAccessToken: async () => assert.fail("Cancelled request read credentials"),
    fetch: async () => assert.fail("Cancelled request reached the network"),
  });
  const controller = new AbortController();
  controller.abort();
  for (const method of ["get", "getStream"]) {
    await assert.rejects(client.api[method]("/users/me", controller.signal), {
      name: "AbortError",
    });
  }
  const pause = client.pauseApiRequests();
  await pause.waitForDrain();
  pause.release();
});

testBothRuntimes("auth pause drains a request delayed inside the token interceptor before switching owners", async (AbortController) => {
  const tokenReadStarted = deferred();
  const releaseTokenRead = deferred();
  const networkCalls = [];
  let storedToken = "token-A";
  const client = loadClient({
    AbortController,
    getAccessToken: async () => {
      tokenReadStarted.resolve();
      await releaseTokenRead.promise;
      return storedToken;
    },
    fetch: async (url, init) => {
      if (init.signal.aborted) throw init.signal.reason;
      networkCalls.push({ url, authorization: new Headers(init.headers).get("Authorization") });
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    },
  });

  const oldRequest = client.api.get("/sync/pull");
  await tokenReadStarted.promise;
  const pause = client.pauseApiRequests();
  let drained = false;
  const draining = pause.waitForDrain().then(() => {
    drained = true;
  });
  await Promise.resolve();
  assert.equal(drained, false);

  // The transition cannot publish B until the old interceptor has returned.
  releaseTokenRead.resolve();
  await assert.rejects(oldRequest, /authentication transition/);
  await draining;
  storedToken = "token-B";

  assert.equal(drained, true);
  assert.deepEqual(networkCalls, []);
  pause.release();
});

testBothRuntimes("auth-transition verification never refreshes through a residual session", async (AbortController) => {
  let refreshCalls = 0;
  const client = loadClient({
    AbortController,
    getAccessToken: async () => "token-B",
    refreshAccessToken: async () => {
      refreshCalls += 1;
      return true;
    },
    fetch: async () => ({
      ok: false,
      status: 401,
      json: async () => ({}),
    }),
  });
  const pause = client.pauseApiRequests();

  await assert.rejects(
    client.apiForAuthTransition(pause).get("/users/me"),
    /HTTP 401/,
  );

  assert.equal(refreshCalls, 0);
  pause.release();
});

testBothRuntimes("caller stop cancels JSON mutations waiting for token refresh before a new owner can receive a retry", async (AbortController) => {
  const started = deferred();
  const release = deferred();
  let token = "token-A";
  let refreshSignal;
  const calls = [];
  const client = loadClient({
    AbortController,
    getAccessToken: async () => token,
    refreshAccessToken: async (signal) => {
      refreshSignal = signal;
      started.resolve();
      await release.promise;
      return true;
    },
    fetch: async (_url, init) => {
      calls.push(new Headers(init.headers).get("Authorization"));
      return { ok: false, status: 401 };
    },
  });
  const controller = new AbortController();
  const request = client.api.post(
    "/sync/mutate",
    { privateData: "owner A" },
    controller.signal,
  );
  await started.promise;
  controller.abort(new Error("sync stopped"));
  token = "token-B";
  release.resolve();
  await assert.rejects(request, cancellationError(controller));
  assert.equal(refreshSignal.aborted, true);
  assert.deepEqual(calls, ["Bearer token-A"]);
});

testBothRuntimes("all JSON methods honor caller cancellation while their token interceptor is delayed", async (AbortController) => {
  for (const method of ["get", "getText", "post", "patch", "put", "delete"]) {
    const started = deferred();
    const release = deferred();
    let fetched = false;
    const client = loadClient({
      AbortController,
      getAccessToken: async () => {
        started.resolve();
        await release.promise;
        return "new-owner";
      },
      fetch: async () => {
        fetched = true;
        return { json: async () => ({}) };
      },
    });
    const controller = new AbortController();
    const request =
      method === "get" || method === "getText"
        ? client.api[method]("/data", controller.signal)
        : client.api[method]("/data", {}, controller.signal);
    await started.promise;
    controller.abort(new Error("sync stopped"));
    release.resolve();
    await assert.rejects(request, cancellationError(controller));
    assert.equal(fetched, false, method);
  }
});

testBothRuntimes("auth pause aborts an unread native stream and drains its cancellation", async (AbortController) => {
  const cancelled = deferred();
  const releaseCancellation = deferred();
  const calls = [];
  let requestSignal;
  // A native response may expose streaming .body even when RN's global
  // Response constructor cannot accept a ReadableStream. No constructor is
  // provided in the gate's VM, so reconstruction would fail this regression.
  const nativeResponse = {
    ok: true,
    status: 200,
    headers: new Headers({ "Content-Type": "application/x-ndjson" }),
    body: new ReadableStream(
      {
        cancel(reason) {
          cancelled.resolve(reason);
          return releaseCancellation.promise;
        },
      },
      { highWaterMark: 0 },
    ),
  };
  const client = loadClient({
    AbortController,
    getAccessToken: async () => "token-A",
    fetch: async (url, init) => {
      requestSignal = init.signal;
      calls.push([
        url,
        new Headers(init.headers).get("Authorization"),
        init.headers["x-liaoran-locale"],
      ]);
      return nativeResponse;
    },
  });
  const response = await client.api.getStream("/sync/bootstrap");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "application/x-ndjson");
  assert.deepEqual(calls, [
    ["https://liaoran.test/api/sync/bootstrap", "Bearer token-A", "en"],
  ]);

  const pause = client.pauseApiRequests();
  let drained = false;
  const drain = pause.waitForDrain().then(() => {
    drained = true;
  });
  assert.equal(requestSignal.aborted, true);
  assert.equal((await cancelled.promise).name, "ApiRequestsPausedError");
  await assert.rejects(
    response.body.getReader().read(),
    /authentication transition/,
  );
  await Promise.resolve();
  assert.equal(drained, false);
  releaseCancellation.resolve();
  await drain;
  assert.equal(drained, true);
  pause.release();
});

testBothRuntimes("caller cancellation is combined with the authentication request signal", async (AbortController) => {
  const cancelled = deferred();
  let requestSignal;
  const client = loadClient({
    AbortController,
    getAccessToken: async () => "token-A",
    fetch: async (_url, init) => {
      requestSignal = init.signal;
      return new Response(
        new ReadableStream(
          {
            cancel(reason) {
              cancelled.resolve(reason);
            },
          },
          { highWaterMark: 0 },
        ),
      );
    },
  });
  const controller = new AbortController();
  const response = await client.api.getStream(
    "/sync/bootstrap",
    controller.signal,
  );
  const reader = response.body.getReader();
  const pending = reader.read();
  controller.abort(new Error("sync stopped"));
  await assert.rejects(pending, cancellationError(controller));
  assert.equal(requestSignal.aborted, true);
  const reason = await cancelled.promise;
  if (controller.signal.reason) assert.equal(reason, controller.signal.reason);
  else assert.equal(reason.name, "AbortError");
  const pause = client.pauseApiRequests();
  await pause.waitForDrain();
  pause.release();
});

testBothRuntimes("streaming still waits for a delayed token interceptor before the account gate drains", async (AbortController) => {
  const started = deferred();
  const release = deferred();
  let fetched = false;
  const client = loadClient({
    AbortController,
    getAccessToken: async () => {
      started.resolve();
      await release.promise;
      return "old";
    },
    fetch: async () => {
      fetched = true;
      return new Response();
    },
  });
  const request = client.api.getStream("/sync/bootstrap");
  await started.promise;
  const pause = client.pauseApiRequests();
  let drained = false;
  const drain = pause.waitForDrain().then(() => {
    drained = true;
  });
  await Promise.resolve();
  assert.equal(drained, false);
  release.resolve();
  await assert.rejects(request, /authentication transition/);
  await drain;
  assert.equal(fetched, false);
  pause.release();
});

testBothRuntimes("consuming or cancelling the stream releases its request lease", async (AbortController) => {
  const client = loadClient({
    AbortController,
    getAccessToken: async () => "token",
    fetch: async () => new Response("row\n"),
  });
  const response = await client.api.getStream("/sync/bootstrap");
  assert.equal(await response.text(), "row\n");
  await assert.rejects(response.body.getReader().read(), /already consumed/);
  const streamed = await client.api.getStream("/sync/bootstrap");
  const reader = streamed.body.getReader();
  assert.equal(new TextDecoder().decode((await reader.read()).value), "row\n");
  assert.equal((await reader.read()).done, true);
  const cancelled = await client.api.getStream("/sync/bootstrap");
  await cancelled.body.cancel();
  const pause = client.pauseApiRequests();
  await pause.waitForDrain();
  pause.release();
});

testBothRuntimes("streaming auth-transition verification never refreshes through a residual session", async (AbortController) => {
  let refreshCalls = 0;
  const client = loadClient({
    AbortController,
    getAccessToken: async () => "token-B",
    refreshAccessToken: async () => {
      refreshCalls += 1;
      return true;
    },
    fetch: async () => ({ ok: false, status: 401, json: async () => ({}) }),
  });
  const pause = client.pauseApiRequests();
  await assert.rejects(
    client.apiForAuthTransition(pause).getStream("/sync/bootstrap"),
    /HTTP 401/,
  );
  assert.equal(refreshCalls, 0);
  await pause.waitForDrain();
  pause.release();
});

testBothRuntimes(
  "space clients retain their target while credentials are loading",
  async (AbortController) => {
    const ready = deferred();
    const sent = [];
    const organization = {
      id: "org_a",
      kind: "organization",
      name: "A",
      role: "editor",
    };
    const client = loadClient({
      AbortController,
      space: organization,
      getAccessToken: async () => {
        await ready.promise;
        return "token-A";
      },
      fetch: async (_url, init) => {
        sent.push(new Headers(init.headers).get("X-Liaoran-Space"));
        return Response.json({ ok: true });
      },
    });
    const pending = client.api.post("/tasks", { title: "A" });
    client.setSpace({ ...organization, id: "org_b", name: "B" });
    ready.resolve();
    await pending;
    await client.personalApi.get("/spaces");
    assert.deepEqual(sent, ["org_a", null]);
  },
);

testBothRuntimes(
  "bound replica clients cannot change organization with the selected space",
  async (AbortController) => {
    const sent = [];
    const organization = {
      id: "org_a",
      kind: "organization",
      name: "A",
      role: "editor",
    };
    const client = loadClient({
      AbortController,
      getAccessToken: async () => "token-A",
      fetch: async (_url, init) => {
        sent.push(new Headers(init.headers).get("X-Liaoran-Space"));
        return Response.json({ ok: true });
      },
    });
    const replica = client.apiForSpace({
      userId: "user-1",
      space: organization,
      epoch: 1,
      switching: false,
    });
    client.setSpace({ ...organization, id: "org_b" });
    await replica.post("/sync/mutate", { transactions: [] });
    assert.deepEqual(sent, ["org_a"]);
  },
);


testBothRuntimes("a bound space client refuses credentials from a different signed-in account", async (AbortController) => {
  let fetched = false;
  const client = loadClient({ AbortController, getAccessToken: async () => "token-B", fetch: async () => { fetched = true; return Response.json({ ok: true }); } });
  const replica = client.apiForSpace({ userId: "user-1", space: { id: "org_a", kind: "organization", name: "A", role: "editor" }, epoch: 1, switching: false });
  client.setAccount("user-2");
  await assert.rejects(replica.post("/sync/mutate", {}), /account has changed/);
  assert.equal(fetched, false);
});
