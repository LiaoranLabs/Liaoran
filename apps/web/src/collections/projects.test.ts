import type { Project } from "@liaoran/shared";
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
import { createProjectsCollection } from "./projects";

type ProjectWithRole = Project & { role: string };

function project(over: Partial<ProjectWithRole> = {}): ProjectWithRole {
  const now = new Date();
  return {
    id: "p1",
    name: "x",
    description: null,
    status: "active",
    supportNotes: null,
    isSequential: null,
    isFocused: null,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    role: "owner",
    ...over,
  } as ProjectWithRole;
}

describe("projectsCollection", () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
  });

  it("loads all projects (including archived) via GET /projects on first read", async () => {
    const mockProjects = [project({ id: "a" }), project({ id: "b", status: "archived" })];
    vi.mocked(api.get).mockResolvedValue(mockProjects);

    const qc = new QueryClient();
    const collection = createProjectsCollection(qc);
    await collection.utils.refetch();

    expect(api.get).toHaveBeenCalledWith(
      expect.stringContaining("/projects"),
    );
    const url = vi.mocked(api.get).mock.calls[0][0] as string;
    expect(url).toContain("includeArchived=true");

    expect(collection.toArray).toHaveLength(2);
    expect(collection.toArray.map((p) => p.id).sort()).toEqual(["a", "b"]);
  });

  it("uses project.id as the collection key", async () => {
    vi.mocked(api.get).mockResolvedValue([project({ id: "abc" })]);
    const qc = new QueryClient();
    const collection = createProjectsCollection(qc);
    await collection.utils.refetch();

    expect(collection.get("abc")).toEqual(expect.objectContaining({ id: "abc" }));
  });
});

describe("projectsCollection onUpdate handler", () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.patch).mockReset();
  });

  it("calls api.patch('/projects/:id', changes) when update() is called", async () => {
    const initial = project({ id: "p1", name: "old" });
    vi.mocked(api.get).mockResolvedValue([initial]);
    vi.mocked(api.patch).mockImplementation(async (_url, body) => ({
      ...initial,
      ...(body as Partial<ProjectWithRole>),
    }));

    const qc = new QueryClient();
    const collection = createProjectsCollection(qc);
    await collection.utils.refetch();

    const tx = collection.update("p1", (draft) => {
      draft.name = "new";
    });
    await tx.isPersisted.promise;

    expect(api.patch).toHaveBeenCalledWith(
      "/projects/p1",
      expect.objectContaining({ name: "new" }),
    );
  });
});

describe("projectsCollection onDelete handler", () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.delete).mockReset();
  });

  it("calls api.delete('/projects/:id') when delete() is called", async () => {
    const initial = project({ id: "p1" });
    vi.mocked(api.get).mockResolvedValue([initial]);
    vi.mocked(api.delete).mockResolvedValue(undefined);

    const qc = new QueryClient();
    const collection = createProjectsCollection(qc);
    await collection.utils.refetch();

    const tx = collection.delete("p1");
    await tx.isPersisted.promise;

    expect(api.delete).toHaveBeenCalledWith("/projects/p1");
  });
});
