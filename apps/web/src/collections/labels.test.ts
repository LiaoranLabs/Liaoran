import type { Label } from "@liaoran/shared";
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/api/client", () => ({
  api: {
    get: vi.fn().mockResolvedValue([]),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

import { api } from "@/api/client";
import { createLabelsCollection } from "./labels";

function label(over: Partial<Label> = {}): Label {
  const now = new Date();
  return {
    name: "urgent",
    projectId: null,
    kind: "label",
    color: "red",
    orderNum: 0,
    createdAt: now,
    updatedAt: now,
    ...over,
  } as Label;
}

describe("labelsCollection", () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
  });

  it("loads labels of both kinds via parallel GET /labels requests", async () => {
    vi.mocked(api.get).mockImplementation(async (url: string) => {
      if (url.includes("kind=label")) return [label({ name: "urgent", kind: "label" })];
      if (url.includes("kind=context")) return [label({ name: "@home", kind: "context" })];
      return [];
    });

    const qc = new QueryClient();
    const collection = createLabelsCollection(qc);
    await collection.utils.refetch();

    const urls = vi.mocked(api.get).mock.calls.map((c) => c[0] as string);
    expect(urls.some((u) => u.includes("kind=label"))).toBe(true);
    expect(urls.some((u) => u.includes("kind=context"))).toBe(true);

    expect(collection.toArray).toHaveLength(2);
    expect(collection.toArray.map((l) => l.name).sort()).toEqual(["@home", "urgent"]);
  });

  it("uses label.name as the collection key", async () => {
    vi.mocked(api.get).mockResolvedValue([label({ name: "key-test" })]);
    const qc = new QueryClient();
    const collection = createLabelsCollection(qc);
    await collection.utils.refetch();

    expect(collection.get("key-test")).toEqual(
      expect.objectContaining({ name: "key-test" }),
    );
  });
});

describe("labelsCollection onInsert handler", () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.post).mockReset();
  });

  it("calls api.post('/labels', body) when insert() is called", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    vi.mocked(api.post).mockImplementation(async (_url, body) =>
      label({ ...(body as Partial<Label>) }),
    );

    const qc = new QueryClient();
    const collection = createLabelsCollection(qc);
    await collection.utils.refetch();

    const tx = collection.insert(
      label({ name: "new-label", color: "blue", projectId: null, kind: "label" }),
    );
    await tx.isPersisted.promise;

    expect(api.post).toHaveBeenCalledWith(
      "/labels",
      expect.objectContaining({ name: "new-label", color: "blue" }),
    );
  });
});

describe("labelsCollection onDelete handler", () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.delete).mockReset();
  });

  it("calls api.delete('/labels/:name') when delete() is called", async () => {
    const initial = label({ name: "doomed" });
    vi.mocked(api.get).mockResolvedValue([initial]);
    vi.mocked(api.delete).mockResolvedValue(undefined);

    const qc = new QueryClient();
    const collection = createLabelsCollection(qc);
    await collection.utils.refetch();

    const tx = collection.delete("doomed");
    await tx.isPersisted.promise;

    expect(api.delete).toHaveBeenCalledWith("/labels/doomed");
  });
});
