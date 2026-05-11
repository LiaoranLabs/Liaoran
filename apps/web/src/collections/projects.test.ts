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
