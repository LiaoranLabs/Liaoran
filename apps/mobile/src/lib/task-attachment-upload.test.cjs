const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { dirname, resolve } = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const vm = require("node:vm");

function loadSource(path, modules = {}, globals = {}) {
  const { outputText } = ts.transpileModule(readFileSync(path, "utf8"), {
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
    TextEncoder,
    Uint8Array,
    fetch,
    require(id) {
      assert.ok(id in modules, `Unexpected import: ${id}`);
      return modules[id];
    },
    module: mod,
    exports: mod.exports,
    ...globals,
  });
  return mod.exports;
}

const uploadPath = resolve(__dirname, "task-attachment-upload.ts");
const { appendTaskAttachmentFile, createTaskAttachmentFormData } = loadSource(
  uploadPath,
  { "expo-file-system": {} },
);

const expoPath = dirname(require.resolve("expo/package.json"));
const { installFormDataPatch } = loadSource(
  resolve(expoPath, "src/winter/FormData.ts"),
);
const blobUtils = loadSource(resolve(expoPath, "src/utils/blobUtils.ts"));
const { convertFormDataAsync } = loadSource(
  resolve(expoPath, "src/winter/fetch/convertFormData.ts"),
  { "../../utils/blobUtils": blobUtils },
);

async function receivedFiles(form) {
  const { body, boundary } = await convertFormDataAsync(form);
  const received = await new Response(body, {
    headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
  }).formData();
  return received.getAll("files");
}

class NativeFormData {
  constructor() {
    this._parts = [];
  }
}

installFormDataPatch(NativeFormData);

function nativeUploadModule(files) {
  class NativeFile {
    constructor(uri) {
      this.uri = uri;
      this.name = uri.split("/").pop();
      this.type = files[uri]?.type || "";
    }

    async bytes() {
      const file = files[this.uri];
      if (!file) throw new Error("File is not readable");
      return file.bytes;
    }
  }

  return loadSource(
    uploadPath,
    { "expo-file-system": { File: NativeFile } },
    { FormData: NativeFormData },
  );
}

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

for (const uri of [
  "file:///data/user/0/com.liaoran.app/cache/DocumentPicker/random-id.pdf",
  "file:///var/mobile/Containers/Data/Application/cache/random-id.pdf",
  "content://com.android.providers.downloads.documents/document/42",
]) {
  test(`Expo fetch uploads native file bytes from ${uri}`, async () => {
    const bytes = new Uint8Array([0, 1, 128, 255, 42]);
    const upload = nativeUploadModule({ [uri]: { bytes } });
    const form = await upload.createTaskAttachmentFormData(
      [{ uri, name: "report.pdf", mimeType: "application/pdf" }],
      "native",
    );

    const [file] = await receivedFiles(form);
    assert.ok(file instanceof File);
    assert.equal(file.name, "report.pdf");
    assert.equal(file.type, "application/pdf");
    assert.deepEqual(new Uint8Array(await file.arrayBuffer()), bytes);
  });
}

test("native multipart uses file MIME metadata and preserves selection order", async () => {
  const upload = nativeUploadModule({
    "file:///cache/first": { bytes: new Uint8Array([1]), type: "image/png" },
    "file:///cache/second": { bytes: new Uint8Array([2]) },
  });
  const form = await upload.createTaskAttachmentFormData(
    [
      { uri: "file:///cache/first", name: "photo.png" },
      { uri: "file:///cache/second", name: "data.bin" },
    ],
    "native",
  );
  const files = await receivedFiles(form);
  assert.deepEqual(
    files.map((file) => file.name),
    ["photo.png", "data.bin"],
  );
  assert.deepEqual(
    files.map((file) => file.type),
    ["image/png", "application/octet-stream"],
  );
  assert.deepEqual(
    await Promise.all(
      files.map(async (file) => [...new Uint8Array(await file.arrayBuffer())]),
    ),
    [[1], [2]],
  );
});

test("native multipart reports an unreadable file instead of sending a URI descriptor", async () => {
  const upload = nativeUploadModule({});
  const form = await upload.createTaskAttachmentFormData(
    [{ uri: "file:///cache/missing", name: "missing.txt" }],
    "native",
  );
  await assert.rejects(convertFormDataAsync(form), /File is not readable/);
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
