const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const moduleExports = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(resolve(__dirname, "task-owner.ts"), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { module: moduleExports, exports: moduleExports.exports });
const { organizationOwnerChoices, humanOwnerPatch, applyHumanOwner } = moduleExports.exports;

function deferred() {
  let finish;
  const promise = new Promise((resolve) => { finish = resolve; });
  return { promise, finish };
}

test("owner choices use the active roster's names and place the current person first", () => {
  const people = [{ id: "other", name: "Avery" }, { id: "self", name: "Sam" }, { id: "last", name: "Lee" }];
  const result = organizationOwnerChoices(people, "self");
  assert.deepEqual(Array.from(result, (person) => person.id), ["self", "other", "last"]);
  assert.equal(result[0].name, "Sam");
  assert.deepEqual(people.map((person) => person.id), ["other", "self", "last"]);
});

test("assigning a bot-owned task to a person clears only its event trigger", () => {
  const existing = { assigneeId: "bot", trigger: { event: "task.created", enabled: true }, dueDate: "2026-11-15", time: "09:00", timezone: "Asia/Singapore", recurrence: { rule: "daily" }, alarmEnabled: true };
  const patch = humanOwnerPatch("member", true);
  assert.deepEqual(Object.keys(patch).sort(), ["assigneeId", "trigger"]);
  const updated = { ...existing, ...patch };
  assert.equal(updated.assigneeId, "member");
  assert.equal(updated.trigger, null);
  for (const key of ["dueDate", "time", "timezone", "recurrence", "alarmEnabled"]) assert.equal(updated[key], existing[key]);
});

test("human reassignment preserves schedule and explicit unassigned ownership", () => {
  const patch = humanOwnerPatch(null, false);
  assert.equal(patch.assigneeId, null);
  assert.deepEqual(Object.keys(patch), ["assigneeId"]);
});

test("a running agent stops successfully before the human ownership patch is committed", async () => {
  const stop = deferred();
  const calls = [];
  const pending = applyHumanOwner({ assigneeId: "member", wasBotOwned: true, stop: () => { calls.push("stop"); return stop.promise; }, isCurrent: () => true, patch: (value) => calls.push(value) });
  assert.deepEqual(calls, ["stop"]);
  stop.finish();
  assert.equal(await pending, true);
  assert.equal(calls[1].assigneeId, "member");
  assert.equal(calls[1].trigger, null);
});

test("a failed stop leaves the task with its existing owner", async () => {
  let patched = false;
  await assert.rejects(applyHumanOwner({ assigneeId: "member", wasBotOwned: true, stop: async () => { throw new Error("Stop failed"); }, isCurrent: () => true, patch: () => { patched = true; } }), /Stop failed/);
  assert.equal(patched, false);
});

test("switching spaces while a stop is in flight prevents an ownership patch in the new space", async () => {
  const stop = deferred();
  let current = true;
  let patched = false;
  const pending = applyHumanOwner({ assigneeId: "member", wasBotOwned: true, stop: () => stop.promise, isCurrent: () => current, patch: () => { patched = true; } });
  current = false;
  stop.finish();
  assert.equal(await pending, false);
  assert.equal(patched, false);
});
