const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");
const { QueryClient } = require("@tanstack/react-query");

function load(filename, dependencies = {}) {
  const mod = { exports: {} };
  const nativeRequire = createRequire(filename);
  vm.runInNewContext(ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { module: mod, exports: mod.exports, require: (name) => name in dependencies ? dependencies[name] : nativeRequire(name) });
  return mod.exports;
}

const shared = load(resolve(__dirname, "../../../../packages/shared/src/profile.ts"));
const cache = load(resolve(__dirname, "user-profile-cache.ts"), { "@liaoran/shared": shared });
const profile = { id: "person-1", name: "张三 Alice 🌱", email: "person@example.com", avatarUrl: null };
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

function deferred() {
  let resolvePromise;
  const promise = new Promise((resolve) => { resolvePromise = resolve; });
  return { promise, resolve: resolvePromise };
}

function seed(qc) {
  qc.setQueryData(["me"], { ...profile, name: "Before", image: "same-image" });
  qc.setQueryData(["users", "me"], { ...profile, name: "Before" });
  qc.setQueryData(["access-token-identity"], { id: profile.id, name: "Before", email: profile.email });
  qc.setQueryData(["agents", { includeHumans: true }], [{ id: profile.id, name: "Before", botConfig: null }, { id: "bot-1", name: "Before", botConfig: {} }]);
  qc.setQueryData(["organization-people", "person-1", "org_a"], [{ id: profile.id, name: "Before", email: profile.email }, { id: "person-2", name: "Someone else" }]);
  qc.setQueryData(["organization", "person-1", "org_a"], { organization: { id: "org_a", name: "Before" }, members: [{ userId: profile.id, name: "Before" }, { userId: "person-2", name: "Someone else" }] });
  qc.setQueryData(["spaces", "person-1"], { spaces: [{ id: profile.id, kind: "personal", name: "Before" }, { id: "org_a", kind: "organization", name: "Before" }] });
  qc.setQueryData(["comments", "task-1"], [{ userId: profile.id, author: { id: profile.id, name: "Before", avatarUrl: "same-avatar" } }]);
}

test("renaming updates only the actual person's profile, author and membership names", () => {
  const qc = client();
  seed(qc);
  assert.equal(cache.applyUserProfileToCaches(qc, profile, profile.id, profile.id), true);
  for (const key of [["me"], ["users", "me"], ["access-token-identity"]]) {
    assert.equal(qc.getQueryData(key).name, profile.name);
    assert.equal(qc.getQueryData(key).email, profile.email);
    assert.equal(qc.getQueryData(key).id, profile.id);
  }
  const agents = qc.getQueryData(["agents", { includeHumans: true }]);
  assert.equal(agents[0].name, profile.name);
  assert.equal(agents[1].name, "Before");
  const members = qc.getQueryData(["organization-people", "person-1", "org_a"]);
  assert.equal(members[0].name, profile.name);
  assert.equal(members[1].name, "Someone else");
  const detail = qc.getQueryData(["organization", "person-1", "org_a"]);
  assert.equal(detail.organization.name, "Before");
  assert.equal(detail.members[0].name, profile.name);
  const spaces = qc.getQueryData(["spaces", "person-1"]).spaces;
  assert.equal(spaces[0].name, profile.name);
  assert.equal(spaces[1].name, "Before");
  const author = qc.getQueryData(["comments", "task-1"])[0].author;
  assert.equal(author.name, profile.name);
  assert.equal(author.avatarUrl, "same-avatar");
  qc.clear();
});

test("profile cache writes reject a changed actor or a different returned identity", () => {
  const qc = client();
  seed(qc);
  assert.equal(cache.applyUserProfileToCaches(qc, profile, profile.id, "person-2"), false);
  assert.equal(cache.applyUserProfileToCaches(qc, { ...profile, id: "person-2" }, profile.id, profile.id), false);
  assert.equal(qc.getQueryData(["me"]).name, "Before");
  qc.clear();
});

test("a profile update cannot inherit another account's cached avatar fields", () => {
  const qc = client();
  qc.setQueryData(["me"], { id: "person-2", name: "Other", image: "private-image" });
  cache.applyUserProfileToCaches(qc, profile, profile.id, profile.id);
  assert.equal(qc.getQueryData(["me"]).image, undefined);
  qc.clear();
});

test("save sends only the trimmed name and keeps the current actor identity", async () => {
  const qc = client();
  await cache.saveUserProfileForActor({ api: { patch: async (path, body) => {
    assert.equal(path, "/users/me");
    assert.deepEqual(Object.keys(body), ["name"]);
    assert.equal(body.name, profile.name);
    return profile;
  } }, client: qc, actorUserId: profile.id, currentActorId: () => profile.id, name: `  ${profile.name}  ` });
  assert.equal(qc.getQueryData(["me"]).name, profile.name);
  qc.clear();
});

test("an account change while the save is pending leaves the new account's cache untouched", async () => {
  const qc = client();
  const response = deferred();
  let actor = profile.id;
  const saving = cache.saveUserProfileForActor({ api: { patch: () => response.promise }, client: qc, actorUserId: actor, currentActorId: () => actor, name: profile.name });
  actor = "person-2";
  qc.setQueryData(["me"], { id: actor, name: "New account" });
  response.resolve(profile);
  await assert.rejects(saving, /account has changed/);
  assert.equal(qc.getQueryData(["me"]).name, "New account");
  qc.clear();
});

test("a pending JWT identity query cannot overwrite the renamed fallback after save", async () => {
  const qc = client();
  const response = deferred();
  const oldIdentity = qc.fetchQuery({ queryKey: ["access-token-identity"], queryFn: () => response.promise }).catch(() => null);
  await cache.saveUserProfileForActor({ api: { patch: async () => profile }, client: qc, actorUserId: profile.id, currentActorId: () => profile.id, name: profile.name });
  response.resolve({ id: profile.id, name: "Stale JWT", email: profile.email });
  await oldIdentity;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(qc.getQueryData(["access-token-identity"]).name, profile.name);
  qc.clear();
});

test("validation and failed requests preserve the previous profile", async () => {
  const qc = client();
  seed(qc);
  let requests = 0;
  const base = { client: qc, actorUserId: profile.id, currentActorId: () => profile.id };
  await assert.rejects(cache.saveUserProfileForActor({ ...base, api: { patch: async () => { requests++; return profile; } }, name: "bad\nname" }));
  assert.equal(requests, 0);
  await assert.rejects(cache.saveUserProfileForActor({ ...base, api: { patch: async () => { throw new Error("offline"); } }, name: profile.name }), /offline/);
  assert.equal(qc.getQueryData(["me"]).name, "Before");
  qc.clear();
});

test("organization viewers rename their actual profile and refresh JWT only after an older refresh finishes", async () => {
  const qc = client();
  const priorRefresh = deferred();
  const calls = [];
  const snapshot = { userId: profile.id, space: { id: "org_a", kind: "organization", role: "viewer", name: "Team" } };
  const service = load(resolve(__dirname, "user-profile.ts"), {
    "../api/client": { personalApi: { patch: async (path, body) => { calls.push(path); assert.equal(body.name, profile.name); return profile; } } },
    "../auth/access-token": { waitForCurrentAccessTokenRefresh: () => priorRefresh.promise, refreshAccessToken: async () => { calls.push("canonical-token"); return true; } },
    "../query-client": { queryClient: qc },
    "../stores/space-store": { getSpaceSnapshot: () => snapshot, updateSelectedSpace: () => { throw new Error("Organization space must not be renamed"); } },
    "./user-profile-cache": cache,
  });
  await service.updateOwnDisplayName(profile.name, profile.id);
  assert.deepEqual(calls, ["/users/me"]);
  assert.equal(qc.getQueryData(["access-token-identity"]).name, profile.name);
  priorRefresh.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ["/users/me", "canonical-token"]);
  assert.equal(snapshot.space.name, "Team");
  assert.equal(qc.getQueryState(["access-token-identity"]).isInvalidated, true);
  qc.clear();
});

test("remote rename refresh cancels an initial roster response before refetching current names", async () => {
  const { QueryObserver } = require("@tanstack/react-query");
  const qc = client();
  const oldResponse = deferred();
  let requests = 0;
  const key = ["organization-people", profile.id, "org_a"];
  const observer = new QueryObserver(qc, { queryKey: key, queryFn: () => ++requests === 1 ? oldResponse.promise : Promise.resolve([{ id: profile.id, name: profile.name }]) });
  const unsubscribe = observer.subscribe(() => {});
  assert.equal(requests, 1);
  assert.equal(qc.getQueryData(key), undefined);
  assert.equal(await cache.refreshUserProfileQueries(qc, () => true), true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests, 2);
  oldResponse.resolve([{ id: profile.id, name: "Before" }]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(qc.getQueryData(key)[0].name, profile.name);
  unsubscribe();
  qc.clear();
});

test("remote rename refresh does not refetch caches after the actor or space changed", async () => {
  const qc = client();
  let invalidations = 0;
  qc.invalidateQueries = async () => { invalidations++; };
  assert.equal(await cache.refreshUserProfileQueries(qc, () => false, true), false);
  assert.equal(invalidations, 0);
  qc.clear();
});
