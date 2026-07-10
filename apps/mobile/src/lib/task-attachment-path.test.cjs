const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const modulePath = resolve(__dirname, "task-attachment-path.ts");

function loadPathResolver() {
  if (!existsSync(modulePath)) return {};
  const source = readFileSync(modulePath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  vm.runInNewContext(
    outputText,
    { module: mod, exports: mod.exports },
    { filename: "task-attachment-path.ts" },
  );
  return mod.exports;
}

test("attachment workspace paths prefer the canonical URI storage path", () => {
  const { resolveAttachmentWorkspacePath } = loadPathResolver();
  assert.equal(typeof resolveAttachmentWorkspacePath, "function");

  assert.equal(
    resolveAttachmentWorkspacePath({
      projectId: "project-1",
      path: "/uploads/report.pdf",
      source: "manual_upload",
      uri: "/workspace?path=%2Fprojects%2Fproject-1%2Fuploads%2Freport.pdf",
    }),
    "/projects/project-1/uploads/report.pdf",
  );
});

test("noncanonical absolute attachment paths pass through unchanged", () => {
  const { resolveAttachmentWorkspacePath } = loadPathResolver();

  assert.equal(
    resolveAttachmentWorkspacePath({
      path: "/output/report.pdf",
      uri: "/not-a-workspace-link",
    }),
    "/output/report.pdf",
  );
});

test("noncanonical attachment paths are not rewritten from project ids", () => {
  const { resolveAttachmentWorkspacePath } = loadPathResolver();

  assert.equal(
    resolveAttachmentWorkspacePath({
      projectId: "project-1",
      path: "/uploads/report.pdf",
      source: "manual_upload",
      uri: "/projects/project-1?file=%2Fuploads%2Freport.pdf",
    }),
    "/uploads/report.pdf",
  );
});

test("projectless uploads keep their workspace-absolute path", () => {
  const { resolveAttachmentWorkspacePath } = loadPathResolver();

  assert.equal(
    resolveAttachmentWorkspacePath({
      path: "/uploads/tasks/task-1/report.pdf",
      source: "manual_upload",
      uri: "/workspace?path=%2Fuploads%2Ftasks%2Ftask-1%2Freport.pdf",
    }),
    "/uploads/tasks/task-1/report.pdf",
  );
});
