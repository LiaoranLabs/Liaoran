const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

function loadSpaceTransition(pendingCount, role = "editor", options = {}) {
  const bindings = [];
  let current = { userId: options.userId === undefined ? "user-1" : options.userId, space: options.initialSpace ?? { id: "org_a", kind: "organization", role, name: "A" }, epoch: 1, switching: false };
  const calls = [];
  const personalApi = {
    get: async (path) => {
      assert.equal(path, "/spaces");
      calls.push("load:spaces");
      return options.loadSpaces?.() ?? { spaces: [], invitations: [] };
    },
    post: async (path) => {
      calls.push(`post:${path}`);
      return options.acceptInvitation?.();
    },
  };
  const source = ts.transpileModule(readFileSync(resolve(__dirname, "spaces.ts"), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(source, { module: mod, exports: mod.exports, require: (request) => {
    if (request === "@tanstack/react-query") return {};
    if (request === "expo-router") return { router: { dismissTo: () => calls.push("navigate") } };
    if (request === "../api/client") return {
      pauseApiRequests: () => ({ release: () => {}, waitForDrain: async () => {} }),
      personalApi,
      apiForSpace: (scope) => {
        assert.equal(scope.userId, "user-1");
        assert.equal(scope.space, null);
        return personalApi;
      },
    };
    if (request === "../offline/runtime") return {
      stopOffline: async () => calls.push("stop"),
      bindOfflineUser: async () => {
        calls.push(`bind:${current.space.id}`);
        bindings.push({ userId: current.userId, spaceId: current.space.id, role: current.space.role, epoch: current.epoch, pendingCount });
        await options.onBind?.();
      },
      localDb: {
        getPendingOperationCount: () => pendingCount,
        flush: async () => calls.push("flush"),
        clear: async () => { calls.push("clear"); pendingCount = 0; },
        unload: async () => calls.push("unload"),
      },
    };
    if (request === "../query-client") return { queryClient: { cancelQueries: async () => {}, clear: () => calls.push("clearQueries"), setQueryData: (key) => calls.push(`cache:${key.join(":")}`) } };
    if (request === "../stores/project-store") return { setGlobalProjectIds: () => {} };
    if (request === "../stores/space-store") return {
      getSpaceSnapshot: () => current,
      setSpaceSwitching: (switching) => { current = { ...current, switching }; },
      setSelectedSpace: async (space) => { current = { ...current, space, epoch: current.epoch + 1 }; },
    };
    if (request === "./alerts") return { showAlert: () => {} };
    if (request === "./i18n") return { useI18n: () => ({ t: (key) => key }) };
    if (request === "./local-task-reminders") return { clearLocalTaskRemindersForAccountChange: async () => {} };
    if (request === "./settings-navigation") return { pushSettingsRoute: (href) => calls.push(`settings:${href}`) };
    throw new Error(request);
  } });
  return { ...mod.exports, calls, bindings, snapshot: () => current, setAccount: (userId) => { current = { ...current, userId }; }, advanceEpoch: () => { current = { ...current, epoch: current.epoch + 1 }; } };
}

const personal = { id: "user-1", kind: "personal", name: "", role: "owner" };

test("access removal preserves pending organization operations in their original replica", async () => {
  const runtime = loadSpaceTransition(2);
  await runtime.switchMobileSpace(personal, { clearCurrent: true });
  assert.equal(runtime.calls.includes("clear"), false);
  assert.equal(runtime.calls.includes("stop"), true);
  assert.equal(runtime.calls.includes("unload"), true);
  assert.equal(runtime.snapshot().space.id, "user-1");
  assert.equal(runtime.snapshot().switching, false);
  assert.equal(runtime.calls.includes("bind:user-1"), true);
});

test("access removal clears an empty organization replica before selecting personal space", async () => {
  const runtime = loadSpaceTransition(0);
  await runtime.switchMobileSpace(personal, { clearCurrent: true });
  assert.equal(runtime.calls.includes("clear"), true);
  assert.ok(runtime.calls.indexOf("clear") < runtime.calls.indexOf("unload"));
  assert.equal(runtime.snapshot().space.id, "user-1");
});

for (const role of ["editor", "owner"]) {
  test(`viewer promotion to ${role} advances the epoch and rebinds without losing queued edits`, async () => {
    const runtime = loadSpaceTransition(2, "viewer");
    const previous = runtime.snapshot();
    const promoted = { ...previous.space, role };
    assert.equal(runtime.shouldRebindSpaceRuntime(previous.space, promoted), true);
    await runtime.switchMobileSpace(promoted);
    assert.equal(runtime.snapshot().epoch, previous.epoch + 1);
    assert.equal(runtime.snapshot().space.role, role);
    assert.equal(previous.space.role, "viewer");
    assert.equal(runtime.calls.includes("clear"), false);
    assert.equal(runtime.bindings[0].pendingCount, 2);
    assert.equal(runtime.bindings[0].userId, previous.userId);
    assert.equal(runtime.bindings[0].spaceId, previous.space.id);
  });
}

test("viewer downgrade preserves the original tenant's queued edits while replacing the runtime", async () => {
  const runtime = loadSpaceTransition(3);
  const previous = runtime.snapshot();
  await runtime.switchMobileSpace({ ...previous.space, role: "viewer" }, { clearCurrent: true, rebind: true });
  assert.equal(runtime.snapshot().epoch, previous.epoch + 1);
  assert.equal(runtime.calls.includes("clear"), false);
  assert.equal(runtime.bindings[0].pendingCount, 3);
  assert.equal(runtime.bindings[0].role, "viewer");
  assert.equal(runtime.bindings[0].spaceId, previous.space.id);
});

test("fresh writable metadata can force a same-role paused runtime to restart without clearing its outbox", async () => {
  const runtime = loadSpaceTransition(2);
  const previous = runtime.snapshot();
  assert.equal(runtime.shouldRebindSpaceRuntime(previous.space, previous.space, true), true);
  await runtime.switchMobileSpace(previous.space);
  assert.equal(runtime.bindings.length, 0);
  await runtime.switchMobileSpace(previous.space, { rebind: true });
  assert.equal(runtime.snapshot().epoch, previous.epoch + 1);
  assert.equal(runtime.bindings[0].pendingCount, 2);
  assert.equal(runtime.calls.includes("clear"), false);
});

test("paused viewer, unchanged permissions, personal metadata and other tenants never request writable recovery", () => {
  const runtime = loadSpaceTransition(1, "viewer");
  const viewer = runtime.snapshot().space;
  assert.equal(runtime.shouldRebindSpaceRuntime(viewer, viewer, true), false);
  const editor = { ...viewer, role: "editor" };
  assert.equal(runtime.shouldRebindSpaceRuntime(editor, editor), false);
  assert.equal(runtime.shouldRebindSpaceRuntime(editor, { ...editor, id: "org_b" }, true), false);
  assert.equal(runtime.shouldRebindSpaceRuntime(personal, personal, true), false);
});

test("a team limit upgrade selects personal billing while preserving queued team edits", async () => {
  const runtime = loadSpaceTransition(2, "editor");
  assert.equal(await runtime.openPersonalBilling(personal.id), true);
  assert.equal(runtime.snapshot().space.id, personal.id);
  assert.equal(runtime.snapshot().space.kind, "personal");
  assert.equal(runtime.bindings[0].userId, personal.id);
  assert.equal(runtime.bindings[0].pendingCount, 2);
  assert.equal(runtime.calls.includes("clear"), false);
  assert.equal(runtime.calls.includes("load:spaces"), false);
  assert.ok(runtime.calls.indexOf(`bind:${personal.id}`) < runtime.calls.indexOf("settings:/settings/billing"));
});

test("personal billing opens directly when the personal replica is already selected", async () => {
  const runtime = loadSpaceTransition(2, "owner", { initialSpace: personal });
  assert.equal(await runtime.openPersonalBilling(personal.id), true);
  assert.equal(runtime.calls.includes("stop"), false);
  assert.equal(runtime.calls.includes("load:spaces"), false);
  assert.equal(runtime.calls.includes("settings:/settings/billing"), true);
});

test("a stale team limit callback cannot open billing for a newly signed-in account", async () => {
  const runtime = loadSpaceTransition(1, "owner");
  runtime.setAccount("user-2");
  assert.equal(await runtime.openPersonalBilling(personal.id), false);
  assert.equal(runtime.calls.includes("stop"), false);
  assert.equal(runtime.calls.some((call) => call.startsWith("settings:")), false);
});

test("team upgrade does not navigate after an account change during the runtime rebind", async () => {
  const runtime = loadSpaceTransition(1, "editor", {
    onBind: () => runtime.setAccount("user-2"),
  });
  assert.equal(await runtime.openPersonalBilling(personal.id), false);
  assert.equal(runtime.calls.some((call) => call.startsWith("settings:")), false);
});

test("signed-out accounts cannot open personal billing", async () => {
  const runtime = loadSpaceTransition(0, "owner", { userId: null });
  assert.equal(await runtime.openPersonalBilling(null), false);
  assert.equal(await runtime.openPersonalBilling(personal.id), false);
  assert.equal(runtime.calls.includes("stop"), false);
  assert.equal(runtime.calls.some((call) => call.startsWith("settings:")), false);
});

test("personal billing does not open when an in-flight team switch wins the transition", async () => {
  let finishBind;
  const runtime = loadSpaceTransition(3, "editor", {
    onBind: () => new Promise((resolve) => { finishBind = resolve; }),
  });
  const joined = { id: "org_joined", kind: "organization", name: "Joined", role: "viewer" };
  const switching = runtime.switchMobileSpace(joined);
  const billing = runtime.openPersonalBilling(personal.id);
  await new Promise((resolve) => setImmediate(resolve));
  finishBind();
  await switching;
  assert.equal(await billing, false);
  assert.equal(runtime.snapshot().space.id, joined.id);
  assert.equal(runtime.calls.some((call) => call.startsWith("settings:")), false);
});

const invitation = { id: "invite/1", organizationId: "org_invited", organizationName: "Invited", email: "person@example.com", role: "editor", expiresAt: "2099-01-01T00:00:00Z" };
const acceptedSpace = { id: invitation.organizationId, kind: "organization", name: "Invited", role: "viewer" };

test("invitation acceptance selects only the fresh active membership after the server accepts", async () => {
  const runtime = loadSpaceTransition(2, "editor", {
    loadSpaces: () => ({ spaces: [personal, acceptedSpace], invitations: [] }),
  });
  assert.equal(await runtime.acceptMobileInvitation(invitation, personal.id), true);
  assert.equal(runtime.snapshot().space.id, acceptedSpace.id);
  assert.equal(runtime.snapshot().space.role, "viewer");
  assert.equal(runtime.bindings[0].pendingCount, 2);
  assert.equal(runtime.calls.includes("clear"), false);
  assert.ok(runtime.calls.indexOf("post:/organization-invitations/invite%2F1/accept") < runtime.calls.indexOf("load:spaces"));
  assert.ok(runtime.calls.indexOf("load:spaces") < runtime.calls.indexOf("stop"));
});

test("failed or pending invitation acceptance cannot select an organization", async () => {
  const rejected = loadSpaceTransition(0, "editor", {
    acceptInvitation: () => { throw new Error("Invitation revoked"); },
    loadSpaces: () => ({ spaces: [acceptedSpace], invitations: [] }),
  });
  await assert.rejects(rejected.acceptMobileInvitation(invitation, personal.id), /Invitation revoked/);
  assert.equal(rejected.calls.includes("load:spaces"), false);
  assert.equal(rejected.calls.includes("stop"), false);
  const pending = loadSpaceTransition(0, "editor", {
    loadSpaces: () => ({ spaces: [personal], invitations: [invitation] }),
  });
  assert.equal(await pending.acceptMobileInvitation(invitation, personal.id), false);
  assert.equal(pending.calls.includes("stop"), false);
});

test("a stale invitation callback cannot accept for a different signed-in account", async () => {
  const runtime = loadSpaceTransition(0);
  runtime.setAccount("user-2");
  assert.equal(await runtime.acceptMobileInvitation(invitation, personal.id), false);
  assert.equal(runtime.calls.length, 0);
});

test("an account change during acceptance prevents follow-up requests and space changes", async () => {
  const runtime = loadSpaceTransition(0, "editor", {
    acceptInvitation: () => runtime.setAccount("user-2"),
    loadSpaces: () => ({ spaces: [acceptedSpace], invitations: [] }),
  });
  assert.equal(await runtime.acceptMobileInvitation(invitation, personal.id), false);
  assert.equal(runtime.calls.includes("load:spaces"), false);
  assert.equal(runtime.calls.includes("stop"), false);
});

test("a space change during membership lookup prevents stale cache writes and navigation", async () => {
  const runtime = loadSpaceTransition(0, "editor", {
    loadSpaces: () => {
      runtime.advanceEpoch();
      return { spaces: [acceptedSpace], invitations: [] };
    },
  });
  assert.equal(await runtime.acceptMobileInvitation(invitation, personal.id), false);
  assert.equal(runtime.calls.some((call) => call.startsWith("cache:")), false);
  assert.equal(runtime.calls.includes("stop"), false);
});
