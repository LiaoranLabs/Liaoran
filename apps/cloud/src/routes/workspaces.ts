import { zValidator } from "@hono/zod-validator";
import {
  CreateProjectWorkspaceInput,
  UpdateProjectWorkspaceInput,
} from "@liaoran/shared";
import { Hono } from "hono";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import * as projectService from "../services/project";
import * as projectWorkspaceService from "../services/project-workspace";

export const workspacesRouter = new Hono<{ Bindings: RouteEnv }>();

// List workspaces for a project.
workspacesRouter.get("/:projectId", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const projectId = c.req.param("projectId");
    const project = await projectService.getProject(db, projectId);
    if (!project) return c.json({ error: "Not found" }, 404);
    const rows = await projectWorkspaceService.listWorkspaces(db, projectId);
    return c.json(rows);
  }),
);

// Add workspace to a project.
workspacesRouter.post(
  "/:projectId",
  zValidator("json", CreateProjectWorkspaceInput),
  (c) =>
    withAuthedUserDb(c, async (_user, db) => {
      const projectId = c.req.param("projectId");
      const project = await projectService.getProject(db, projectId);
      if (!project) return c.json({ error: "Not found" }, 404);
      const input = c.req.valid("json");

      // If this row claims default, drop default off the rest first.
      if (input.isDefault) {
        await projectWorkspaceService.clearDefaultWorkspaces(db, projectId);
      }

      const workspace = await projectWorkspaceService.createWorkspace(db, {
        projectId,
        name: input.name,
        path: input.path,
        isDefault: input.isDefault ? 1 : 0,
      });
      return c.json(workspace, 201);
    }),
);

// Update a workspace.
workspacesRouter.patch(
  "/:projectId/:workspaceId",
  zValidator("json", UpdateProjectWorkspaceInput),
  (c) =>
    withAuthedUserDb(c, async (_user, db) => {
      const projectId = c.req.param("projectId");
      const workspaceId = c.req.param("workspaceId");
      const project = await projectService.getProject(db, projectId);
      if (!project) return c.json({ error: "Not found" }, 404);
      const input = c.req.valid("json");

      if (input.isDefault) {
        await projectWorkspaceService.clearDefaultWorkspaces(db, projectId);
      }

      const updates: Record<string, unknown> = {};
      if (input.name !== undefined) updates.name = input.name;
      if (input.path !== undefined) updates.path = input.path;
      if (input.isDefault !== undefined)
        updates.isDefault = input.isDefault ? 1 : 0;

      const updated = await projectWorkspaceService.updateWorkspace(
        db,
        workspaceId,
        updates,
      );
      if (!updated) return c.json({ error: "Not found" }, 404);
      return c.json(updated);
    }),
);

// Delete a workspace.
workspacesRouter.delete("/:projectId/:workspaceId", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const projectId = c.req.param("projectId");
    const workspaceId = c.req.param("workspaceId");
    const project = await projectService.getProject(db, projectId);
    if (!project) return c.json({ error: "Not found" }, 404);
    await projectWorkspaceService.deleteWorkspace(db, workspaceId);
    return c.json({ ok: true });
  }),
);

// NOTE: apps/server's POST /:projectId/:workspaceId/open-dir is intentionally
// dropped — it shells out to the host file manager, which has no meaning in
// the cloud-first model where `path` is an opaque text identifier.
