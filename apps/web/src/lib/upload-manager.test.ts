import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class FakeXMLHttpRequest {
  static sent: FakeXMLHttpRequest[] = [];

  readonly upload: { onprogress: ((event: ProgressEvent) => void) | null } = {
    onprogress: null,
  };
  method = "";
  url = "";
  status = 200;
  responseText = '{"ok":true}';
  withCredentials = false;
  onabort: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onload: (() => void) | null = null;

  open(method: string, url: string): void {
    this.method = method;
    this.url = url;
  }

  setRequestHeader(): void {}

  send(): void {
    FakeXMLHttpRequest.sent.push(this);
  }

  complete(): void {
    this.onload?.();
  }
}

function uploadItem(method: "PUT" | "POST", name: string) {
  return {
    file: { name, size: 10, type: "text/plain" } as File,
    method,
    kind: method === "PUT" ? ("workspace" as const) : ("sandbox" as const),
    url:
      method === "PUT"
        ? `/api/workspace/file/bytes?path=%2F${name}&conflict=rename`
        : `/api/sandbox/test/upload?path=%2F${name}`,
    name,
  };
}

async function flushUploads(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("upload manager scheduling", () => {
  beforeEach(() => {
    vi.resetModules();
    FakeXMLHttpRequest.sent = [];
    vi.stubGlobal("XMLHttpRequest", FakeXMLHttpRequest);
    vi.stubGlobal("window", { addEventListener: vi.fn() });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("serializes workspace uploads across batches", async () => {
    const { enqueueUploadBatch } = await import("./upload-manager");
    const input = {
      invalidateKeys: [],
      messages: {
        success: () => "done",
        error: (message: string) => message,
      },
      notify: vi.fn(),
    };

    enqueueUploadBatch({
      ...input,
      items: [uploadItem("PUT", "same.txt"), uploadItem("PUT", "same.txt")],
    });
    enqueueUploadBatch({
      ...input,
      items: [uploadItem("PUT", "third.txt")],
    });

    expect(FakeXMLHttpRequest.sent).toHaveLength(1);

    FakeXMLHttpRequest.sent[0]!.complete();
    await flushUploads();
    expect(FakeXMLHttpRequest.sent).toHaveLength(2);

    FakeXMLHttpRequest.sent[1]!.complete();
    await flushUploads();
    expect(FakeXMLHttpRequest.sent).toHaveLength(3);
  });

  it("keeps independent sandbox uploads parallel", async () => {
    const { enqueueUploadBatch } = await import("./upload-manager");

    enqueueUploadBatch({
      items: [
        uploadItem("POST", "one.txt"),
        uploadItem("POST", "two.txt"),
        uploadItem("POST", "three.txt"),
      ],
      invalidateKeys: [],
      messages: {
        success: () => "done",
        error: (message) => message,
      },
      notify: vi.fn(),
    });

    expect(FakeXMLHttpRequest.sent).toHaveLength(3);
  });
});
