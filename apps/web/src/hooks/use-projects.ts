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

export function useProject(projectId: string) {
  const live = useLiveQuery(
    (q) =>
      q
        .from({ projects: projectsCollection })
        .where(({ projects }) => eq(projects.id, projectId || "__none__"))
        .findOne(),
    [projectId],
  );

  return {
    data: (projectId ? live.data : undefined) as ProjectWithRole | undefined,
    isLoading: !!projectId && (live.status === "loading" || live.status === "idle"),
    isError: live.status === "error",
  };
}

export function useCreateProject() {
  return {
    mutate: (
      data: {
        name: string;
        description?: string | null;
        provider?: string;
        model?: string;
        personas?: string[];
      },
      options?: {
        onSuccess?: (project: Project & { pmAgentId: string | null }) => void;
        onError?: (err: unknown) => void;
      },
    ) => {
      api
        .post<Project & { pmAgentId: string | null }>("/projects", data)
        .then((result) => {
          // Server returned the canonical row; write into the collection
          // so the live-query views update immediately. role="owner" —
          // the creator is always the owner (the GET /projects join
          // would return the same on the next refetch anyway).
          projectsCollection.utils.writeUpsert({ ...result, role: "owner" });
          options?.onSuccess?.(result);
        })
        .catch((err) => {
          toast.error("Couldn't create project.");
          options?.onError?.(err);
        });
    },
    mutateAsync: async (data: {
      name: string;
      description?: string | null;
      provider?: string;
      model?: string;
      personas?: string[];
    }): Promise<Project & { pmAgentId: string | null }> => {
      let result: Project & { pmAgentId: string | null };
      try {
        result = await api.post<Project & { pmAgentId: string | null }>(
          "/projects",
          data,
        );
      } catch (err) {
        toast.error("Couldn't create project.");
        throw err;
      }
      projectsCollection.utils.writeUpsert({ ...result, role: "owner" });
      return result;
    },
    isPending: false,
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
