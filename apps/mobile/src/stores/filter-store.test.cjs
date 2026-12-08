const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

function loadFilters() {
  let snapshot = { userId: "user-1", space: { id: "org_a", kind: "organization" } };
  let projectIds = [];
  const defaults = { owner: [], statuses: ["inbox"], sectionIds: [], priorities: [], energyLevels: [], contexts: [], labels: [], search: "", sortKeys: [], projectIds: [] };
  const mod = { exports: {} };
  vm.runInNewContext(ts.transpileModule(readFileSync(resolve(__dirname, "filter-store.ts"), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { module: mod, exports: mod.exports, require: (name) => {
    if (name === "react") return {};
    if (name === "@liaoran/shared") {
      const TaskOwnerFilter = { safeParse: (owner) => ({ success: typeof owner === "string" && (["all", "mine", "liaoran", "unassigned"].includes(owner) || /^member:.+$/.test(owner)), data: owner }) };
      const ownerFilterForSpace = (owner, organization) => !TaskOwnerFilter.safeParse(owner).success || (!organization && (owner === "unassigned" || owner.startsWith("member:"))) ? "all" : owner;
      return { ownerFiltersForSpace: (value, organization) => { const values = Array.isArray(value) ? value : [value]; if (values.includes("all")) return []; return [...new Set(values.filter((owner) => owner !== "all" && TaskOwnerFilter.safeParse(owner).success && ownerFilterForSpace(owner, organization) === owner))]; } };
    }
    if (name === "../lib/task-filters") return { DEFAULT_TASK_FILTERS: defaults };
    if (name === "./space-store") return { getSpaceSnapshot: () => snapshot, subscribeSpace: () => () => {} };
    if (name === "./project-store") return {
      getGlobalProjectIds: () => projectIds,
      setGlobalProjectIds: (ids) => { projectIds = ids; },
      subscribeGlobalProject: () => () => {},
    };
    throw new Error(name);
  } });
  return { ...mod.exports, select: (space, userId = snapshot.userId) => { snapshot = { userId, space }; } };
}

const organization = (id) => ({ id, kind: "organization" });
const personal = (id) => ({ id, kind: "personal" });

function setOwner(store, key, owner, extra = {}) {
  store.setFilters(key, { ...store.getFilters(key), owner, ...extra });
}

test("specific member filters stay in their organization while other filter axes remain shared", () => {
  const store = loadFilters();
  setOwner(store, "tasks", "member:alice", { search: "quarterly", priorities: ["high"] });
  store.select(organization("org_b"));
  assert.deepEqual(Array.from(store.getFilters("tasks").owner), []);
  assert.equal(store.getFilters("tasks").search, "quarterly");
  assert.equal(store.getFilters("tasks").priorities[0], "high");
  setOwner(store, "tasks", "member:bob");
  store.select(organization("org_a"));
  assert.deepEqual(Array.from(store.getFilters("tasks").owner), ["member:alice"]);
  store.select(organization("org_b"));
  assert.deepEqual(Array.from(store.getFilters("today").owner), ["member:bob"]);
});

test("Unassigned does not leak from an organization into personal filters", () => {
  const store = loadFilters();
  setOwner(store, "tasks", "unassigned", { search: "notes" });
  store.select(personal("user-1"));
  assert.deepEqual(Array.from(store.getFilters("tasks").owner), []);
  assert.equal(store.getFilters("tasks").search, "notes");
  setOwner(store, "tasks", "liaoran");
  store.select(organization("org_a"));
  assert.deepEqual(Array.from(store.getFilters("tasks").owner), ["unassigned"]);
  store.select(personal("user-1"));
  assert.deepEqual(Array.from(store.getFilters("tasks").owner), ["liaoran"]);
});

test("calendar and list owner preferences remain separate within each space", () => {
  const store = loadFilters();
  assert.deepEqual(Array.from(store.getFilters("calendar").owner), ["mine"]);
  setOwner(store, "calendar", "member:alice");
  setOwner(store, "tasks", "member:bob");
  store.select(organization("org_b"));
  assert.deepEqual(Array.from(store.getFilters("calendar").owner), ["mine"]);
  store.select(organization("org_a"));
  assert.deepEqual(Array.from(store.getFilters("calendar").owner), ["member:alice"]);
  assert.deepEqual(Array.from(store.getFilters("tasks").owner), ["member:bob"]);
});

test("owner preferences cannot cross signed-in accounts even for the same organization", () => {
  const store = loadFilters();
  setOwner(store, "tasks", "member:alice");
  store.select(organization("org_a"), "user-2");
  assert.deepEqual(Array.from(store.getFilters("tasks").owner), []);
  store.select(organization("org_a"), "user-1");
  assert.deepEqual(Array.from(store.getFilters("tasks").owner), ["member:alice"]);
});

test("personal filter writes reject organization-only owners without resetting other filters", () => {
  const store = loadFilters();
  store.select(personal("user-1"));
  setOwner(store, "tasks", "member:alice", { labels: ["work"] });
  assert.deepEqual(Array.from(store.getFilters("tasks").owner), []);
  assert.equal(store.getFilters("tasks").labels[0], "work");
  setOwner(store, "calendar", "unassigned");
  assert.deepEqual(Array.from(store.getFilters("calendar").owner), []);
});

 test("multi-owner writes preserve valid unique choices and normalize legacy values", () => {
  const store = loadFilters();
  setOwner(store, "tasks", ["mine", "member:alice", "mine", "invalid"]);
  assert.deepEqual(Array.from(store.getFilters("tasks").owner), ["mine", "member:alice"]);
  setOwner(store, "tasks", "liaoran");
  assert.deepEqual(Array.from(store.getFilters("tasks").owner), ["liaoran"]);
  setOwner(store, "tasks", ["all", "mine"]);
  assert.deepEqual(Array.from(store.getFilters("tasks").owner), []);
  store.select(personal("user-1"));
  setOwner(store, "tasks", ["unassigned", "member:alice", "mine"]);
  assert.deepEqual(Array.from(store.getFilters("tasks").owner), ["mine"]);
});
