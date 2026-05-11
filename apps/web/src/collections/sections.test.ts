import type { Section } from "@liaoran/shared";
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
import { createSectionsCollection } from "./sections";

function section(over: Partial<Section> = {}): Section {
  const now = new Date();
  return {
    id: "s1",
    projectId: "p1",
    title: "Backlog",
    description: null,
    orderNum: 0,
    isCollapsed: false,
    createdAt: now,
    updatedAt: now,
    ...over,
  } as Section;
}

describe("sectionsCollection", () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
  });

  it("loads all sections via GET /sections on first read", async () => {
    const mockSections = [
      section({ id: "a", projectId: "p1" }),
      section({ id: "b", projectId: "p2" }),
    ];
    vi.mocked(api.get).mockResolvedValue(mockSections);

    const qc = new QueryClient();
    const collection = createSectionsCollection(qc);
    await collection.utils.refetch();

    expect(api.get).toHaveBeenCalledWith("/sections");
    expect(collection.toArray).toHaveLength(2);
    expect(collection.toArray.map((s) => s.id).sort()).toEqual(["a", "b"]);
  });

  it("uses section.id as the collection key", async () => {
    vi.mocked(api.get).mockResolvedValue([section({ id: "abc" })]);
    const qc = new QueryClient();
    const collection = createSectionsCollection(qc);
    await collection.utils.refetch();

    expect(collection.get("abc")).toEqual(expect.objectContaining({ id: "abc" }));
  });
});

describe("sectionsCollection onUpdate handler", () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.patch).mockReset();
  });

  it("calls api.patch('/sections/:id', changes) when update() is called", async () => {
    const initial = section({ id: "s1", title: "old" });
    vi.mocked(api.get).mockResolvedValue([initial]);
    vi.mocked(api.patch).mockImplementation(async (_url, body) => ({
      ...initial,
      ...(body as Partial<Section>),
    }));

    const qc = new QueryClient();
    const collection = createSectionsCollection(qc);
    await collection.utils.refetch();

    const tx = collection.update("s1", (draft) => {
      draft.title = "new";
    });
    await tx.isPersisted.promise;

    expect(api.patch).toHaveBeenCalledWith(
      "/sections/s1",
      expect.objectContaining({ title: "new" }),
    );
  });
});

describe("sectionsCollection onDelete handler", () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.delete).mockReset();
  });

  it("calls api.delete('/sections/:id') when delete() is called", async () => {
    const initial = section({ id: "s1" });
    vi.mocked(api.get).mockResolvedValue([initial]);
    vi.mocked(api.delete).mockResolvedValue(undefined);

    const qc = new QueryClient();
    const collection = createSectionsCollection(qc);
    await collection.utils.refetch();

    const tx = collection.delete("s1");
    await tx.isPersisted.promise;

    expect(api.delete).toHaveBeenCalledWith("/sections/s1");
  });
});
