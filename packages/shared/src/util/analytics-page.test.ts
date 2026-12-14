import assert from "node:assert/strict";
import test from "node:test";
import { createPageTracker } from "./analytics-page.ts";

test("analytics reports templates without callback parameters or private paths", () => {
  const pages: unknown[] = [];
  const visit = createPageTracker((page) => pages.push(page));

  visit("/auth/callback?code=private");
  visit("/s/private-token");
  visit("/labels/private%20label");
  visit("/projects/private-id/settings?invite=private");
  visit("/workspace/file?path=private#fragment");

  assert.deepEqual(pages, [
    { path: "/labels/:labelName", name: "Label details" },
    { path: "/projects/:projectId/settings", name: "Project settings" },
    { path: "/workspace/file", name: "Workspace file" },
  ]);
});

test("analytics counts distinct visits while ignoring repeated renders and query changes", () => {
  const paths: string[] = [];
  const visit = createPageTracker(({ path }) => paths.push(path));

  visit("/inbox");
  visit("/inbox/");
  visit("/inbox?sort=date");
  visit("/tasks/first");
  visit("/tasks/first");
  visit("/tasks/second");
  visit("/inbox");

  assert.deepEqual(paths, ["/inbox", "/tasks/:id", "/tasks/:id", "/inbox"]);
});
