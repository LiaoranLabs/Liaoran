const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mod = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(resolve(__dirname, "owner-filter.ts"), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { module: mod, exports: mod.exports, require: (name) => {
  assert.equal(name, "@liaoran/shared");
  return {
    taskOwnerForMember: (id) => `member:${id}`,
    taskOwnerMemberId: (owner) => owner.startsWith("member:") ? owner.slice(7) : null,
  };
} });
const { ownerFilterOptions, ownerFilterPresentation, toggleOwnerFilter } = mod.exports;
const translate = (key) => key;
const people = [{ id: "self", name: "Sam" }, { id: "member:exact", name: "Avery" }];

test("personal owner filters retain only All, Me and Liaoran even if roster data exists", () => {
  const options = ownerFilterOptions(false, people, "self", translate);
  assert.deepEqual(Array.from(options, (option) => option.owner), ["all", "mine", "liaoran"]);
  assert.deepEqual(Array.from(options, (option) => option.group), ["people", "people", "agent"]);
});

test("organization owner filters include Unassigned and active other members without duplicating Me", () => {
  const options = ownerFilterOptions(true, people, "self", translate);
  assert.deepEqual(Array.from(options, (option) => option.owner), ["all", "unassigned", "mine", "member:member:exact", "liaoran"]);
  assert.equal(options[1].icon, "unassigned");
  assert.deepEqual(Array.from(options, (option) => option.group), ["scope", "scope", "people", "people", "agent"]);
  assert.equal(options[3].label, "Avery");
  assert.equal(options[3].icon, "human");
  assert.deepEqual(Array.from(ownerFilterOptions(true, [], "self", translate), (option) => option.owner), ["all", "unassigned", "mine", "liaoran"]);
});

test("selected member filters display the exact member's current name with a human icon", () => {
  const selected = ownerFilterPresentation("member:member:exact", people, translate);
  assert.equal(selected.label, "Avery");
  assert.equal(selected.icon, "human");
  const missing = ownerFilterPresentation("member:removed", people, translate);
  assert.equal(missing.label, "task.owner.membersUnavailable");
  assert.equal(missing.icon, "human");
});

test("Unassigned uses its own localized label while the existing owner labels remain distinct", () => {
  assert.equal(ownerFilterPresentation("unassigned", [], translate).label, "task.owner.unassigned");
  assert.equal(ownerFilterPresentation("unassigned", [], translate).icon, "unassigned");
  assert.equal(ownerFilterPresentation("mine", [], translate).label, "filters.owner.mine");
  assert.equal(ownerFilterPresentation("liaoran", [], translate).icon, "liaoran");
});

test("cached member filters remain selectable while a roster refresh is pending or fails", async () => {
  const { QueryClient } = require("@tanstack/react-query");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const key = ["organization-people", "user-1", "org_a"];
  client.setQueryData(key, people);
  let rejectRefresh;
  const refresh = client.fetchQuery({ queryKey: key, queryFn: () => new Promise((_resolve, reject) => { rejectRefresh = reject; }) });
  assert.equal(client.getQueryState(key).fetchStatus, "fetching");
  const pending = ownerFilterOptions(true, client.getQueryData(key), "self", translate);
  assert.ok(pending.some((option) => option.owner === "member:member:exact"));
  rejectRefresh(new Error("offline"));
  await assert.rejects(refresh, /offline/);
  assert.equal(client.getQueryState(key).status, "error");
  const cached = client.getQueryData(key);
  const member = ownerFilterOptions(true, cached, "self", translate).find((option) => option.owner === "member:member:exact");
  assert.ok(member);
  assert.equal(member.label, "Avery");
  assert.equal(ownerFilterPresentation(member.owner, cached, translate).label, "Avery");
  client.clear();
});

test("owner toggling supports multiple selections and all clears them", () => {
  let owners = toggleOwnerFilter([], "mine");
  owners = toggleOwnerFilter(owners, "member:alice");
  assert.deepEqual(Array.from(owners), ["mine", "member:alice"]);
  owners = toggleOwnerFilter(owners, "mine");
  assert.deepEqual(Array.from(owners), ["member:alice"]);
  assert.deepEqual(Array.from(toggleOwnerFilter(owners, "all")), []);
});
