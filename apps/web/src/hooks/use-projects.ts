import { useState } from "react";
import type { Project } from "@liaoran/shared";
import { useLiveQuery } from "@tanstack/react-db";
import { eq, not } from "@tanstack/db";
import { toast } from "sonner";
import { api } from "@/api/client";
import { projectsCollection, type ProjectWithRole } from "@/collections/projects";

export function useProjects(includeArchived = false) {
  const live = useLiveQuery(
    (q) => {
      const chain = q.from({ projects: projectsCollection });
      if (includeArchived) return chain;
      return chain.where(({ projects }) => not(eq(projects.status, "archived")));
    },
    [includeArchived],
  );

  return {
    data: live.data as ProjectWithRole[] | undefined,
    isLoading: live.status === "loading" || live.status === "idle",
    isError: live.status === "error",
    isPending: live.status === "loading",
    isSuccess: live.status === "ready",
  };
}

export function useProject(projectId: string | null | undefined) {
  const live = useLiveQuery(
    (q) =>
      q
        .from({ projects: projectsCollection })
        .where(({ projects }) => eq(projects.id, projectId ?? "__none__"))
        .findOne(),
    [projectId],
  );

  return {
    data: (projectId ? live.data : undefined) as ProjectWithRole | undefined,
    isLoading: !!projectId && (live.status === "loading" || live.status === "idle"),
    isError: live.status === "error",
  };
}

interface CreateProjectData {
  name: string;
  description?: string | null;
  provider?: string;
  model?: string;
  personas?: string[];
}

type CreatedProject = Project & { pmAgentId: string | null };

export function useCreateProject() {
  // Real pending state — useCreateProject does a full server round-trip
  // (no optimistic insert because the server allocates the project id),
  // so callers gating submit buttons on isPending need it to flip.
  const [isPending, setIsPending] = useState(false);

  const send = async (data: CreateProjectData): Promise<CreatedProject> => {
    setIsPending(true);
    try {
      const result = await api.post<CreatedProject>("/projects", data);
      // Creator is admin on the project they just created (server's GET
      // /projects join would return the same).
      projectsCollection.utils.writeUpsert({ ...result, role: "admin" });
      return result;
    } finally {
      setIsPending(false);
    }
  };

  return {
    mutate: (
      data: CreateProjectData,
      options?: {
        onSuccess?: (project: CreatedProject) => void;
        onError?: (err: unknown) => void;
      },
    ) => {
      send(data)
        .then((result) => options?.onSuccess?.(result))
        .catch((err) => {
          toast.error("Couldn't create project.");
          options?.onError?.(err);
        });
    },
    mutateAsync: async (data: CreateProjectData): Promise<CreatedProject> => {
      try {
        return await send(data);
      } catch (err) {
        toast.error("Couldn't create project.");
        throw err;
      }
    },
    isPending,
  };
}

export function useUpdateProject() {
  return {
    mutate: (
      vars: {
        projectId: string;
        name?: string;
        description?: string | null;
        backgroundUrl?: string | null;
        pmAgentId?: string | null;
        archived?: boolean;
      },
      options?: { onSuccess?: (project: ProjectWithRole) => void; onError?: (err: unknown) => void },
    ) => {
      const { projectId, ...patch } = vars;
      const tx = projectsCollection.update(projectId, (draft) => {
        Object.assign(draft, patch);
      });
      tx.isPersisted.promise
        .then(() => {
          const updated = projectsCollection.get(projectId);
          if (updated && options?.onSuccess) options.onSuccess(updated);
        })
        .catch((err) => {
          toast.error("Couldn't update project.");
          options?.onError?.(err);
        });
    },
    mutateAsync: async (vars: {
      projectId: string;
      name?: string;
      description?: string | null;
      backgroundUrl?: string | null;
      pmAgentId?: string | null;
      archived?: boolean;
    }) => {
      const { projectId, ...patch } = vars;
      const tx = projectsCollection.update(projectId, (draft) => {
        Object.assign(draft, patch);
      });
      try {
        await tx.isPersisted.promise;
      } catch (err) {
        toast.error("Couldn't update project.");
        throw err;
      }
      return projectsCollection.get(projectId) as ProjectWithRole;
    },
    isPending: false,
  };
}

export function useDeleteProject() {
  return {
    mutate: (
      projectId: string,
      options?: { onSuccess?: () => void; onError?: (err: unknown) => void },
    ) => {
      const tx = projectsCollection.delete(projectId);
      tx.isPersisted.promise
        .then(() => options?.onSuccess?.())
        .catch((err) => {
          toast.error("Couldn't delete project.");
          options?.onError?.(err);
        });
    },
    mutateAsync: async (projectId: string) => {
      const tx = projectsCollection.delete(projectId);
      try {
        await tx.isPersisted.promise;
      } catch (err) {
        toast.error("Couldn't delete project.");
        throw err;
      }
    },
    isPending: false,
  };
}
