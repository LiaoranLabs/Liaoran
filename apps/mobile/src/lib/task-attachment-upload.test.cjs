const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const vm = require("node:vm");

const source = readFileSync(
  resolve(__dirname, "task-attachment-upload.ts"),
  "utf8",
);
const { outputText } = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
});
const mod = { exports: {} };
vm.runInNewContext(outputText, {
  Blob,
  Error,
  File,
  FormData,
  fetch,
  module: mod,
  exports: mod.exports,
});

const { appendTaskAttachmentFile, createTaskAttachmentFormData } = mod.exports;

test("RNW appends Expo's browser File instead of stringifying a native descriptor", async () => {
  const pickedFile = new File(["real image bytes"], "photo.png", {
    type: "image/png",
  });
  const form = new FormData();

  await appendTaskAttachmentFile(
    form,
    {
      uri: "blob:http://localhost/picked-photo",
      name: "photo.png",
      mimeType: "image/png",
      file: pickedFile,
    },
    "web",
  );

  const part = form.get("files");
  assert.ok(part instanceof File);
  assert.equal(part.name, "photo.png");
  assert.equal(part.type, "image/png");
  assert.equal(await part.text(), "real image bytes");

  const request = new Request("https://liaoran.example/api/upload", {
    method: "POST",
    body: form,
  });
  const wireBody = await request.text();
  assert.match(
    request.headers.get("content-type"),
    /^multipart\/form-data; boundary=/,
  );
  assert.match(wireBody, /name="files"; filename="photo.png"/);
  assert.match(wireBody, /Content-Type: image\/png/);
  assert.match(wireBody, /real image bytes/);
  assert.doesNotMatch(wireBody, /\[object Object\]/);
});

test("RNW turns a legacy blob URI into a named File", async () => {
  let fetchedUri;
  const form = new FormData();

  await appendTaskAttachmentFile(
    form,
    {
      uri: "blob:http://localhost/legacy-photo",
      name: "legacy.jpg",
      mimeType: "image/jpeg",
    },
    "web",
    async (uri) => {
      fetchedUri = String(uri);
      return new Response(new Blob(["legacy bytes"], { type: "image/jpeg" }));
    },
  );

  const part = form.get("files");
  assert.equal(fetchedUri, "blob:http://localhost/legacy-photo");
  assert.ok(part instanceof File);
  assert.equal(part.name, "legacy.jpg");
  assert.equal(part.type, "image/jpeg");
  assert.equal(await part.text(), "legacy bytes");
});

test("native keeps the React Native URI descriptor", async () => {
  let appended;
  const form = {
    append(...args) {
      appended = args;
    },
  };

  await appendTaskAttachmentFile(
    form,
    {
      uri: "file:///cache/report.pdf",
      name: "report.pdf",
      mimeType: "application/pdf",
    },
    "native",
  );

  assert.equal(appended[0], "files");
  assert.equal(appended[1].uri, "file:///cache/report.pdf");
  assert.equal(appended[1].name, "report.pdf");
  assert.equal(appended[1].type, "application/pdf");
});

test("RNW preserves picker order while preparing multiple files", async () => {
  const form = await createTaskAttachmentFormData(
    [
      {
        uri: "blob:http://localhost/first",
        name: "first.txt",
        file: new File(["first"], "first.txt", { type: "text/plain" }),
      },
      {
        uri: "blob:http://localhost/second",
        name: "second.txt",
        file: new File(["second"], "second.txt", { type: "text/plain" }),
      },
    ],
    "web",
  );

  const parts = form.getAll("files");
  assert.deepEqual(
    parts.map((part) => part.name),
    ["first.txt", "second.txt"],
  );
});
