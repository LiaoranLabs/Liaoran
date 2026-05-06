import { zValidator } from "@hono/zod-validator";
import { CreateProjectInput, UpdateProjectInput } from "@liaoran/shared";
import { Hono } from "hono";
import { broadcastToUser } from "../lib/broadcast";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import * as projectService from "../services/project";

export const projectsRouter = new Hono<{ Bindings: RouteEnv }>();

const broadcastProjectChange = async (
  env: RouteEnv,
  userId: string,
  projectId: string,
) => {
  await broadcastToUser(env.UserRoom, userId, {
    type: "project.updated",
    projectId,
  });
};

projectsRouter.get("/", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const includeArchived = c.req.query("includeArchived") === "true";
    const status = c.req.query("status");
    let rows = await projectService.listUserProjects(db, { includeArchived });
    if (status) {
      rows = rows.filter(
        (r: (typeof rows)[number]) => r.status === status,
      );
    }
    return c.json(rows);
  }),
);

projectsRouter.post("/", zValidator("json", CreateProjectInput), (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const input = c.req.valid("json");
    try {
      const { project, pmAgentId } = await projectService.createProject(db, {
        name: input.name,
        description: input.description,
        workspacePath: input.workspacePath,
        status: input.status,
        supportNotes: input.supportNotes,
        isSequential: input.isSequential,
        isFocused: input.isFocused,
      });
      await broadcastProjectChange(c.env, user.id, project.id);
      return c.json(
        { ...project, pmAgentId, role: "admin" as const },
        201,
      );
    } catch (e) {
      if (e instanceof projectService.UserInputError) {
        return c.json({ error: e.message }, 400);
      }
      throw e;
    }
  }),
);

projectsRouter.get("/:projectId", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const project = await projectService.getProject(db, c.req.param("projectId"));
    if (!project) return c.json({ error: "Not found" }, 404);
    return c.json(project);
  }),
);

projectsRouter.patch(
  "/:projectId",
  zValidator("json", UpdateProjectInput),
  (c) =>
    withAuthedUserDb(c, async (user, db) => {
      const projectId = c.req.param("projectId");
      const input = c.req.valid("json");
      if (input.archived !== undefined) {
        if (input.archived) {
          await projectService.archiveProject(db, projectId);
        } else {
          await projectService.unarchiveProject(db, projectId);
        }
        const project = await projectService.getProject(db, projectId);
        if (!project) return c.json({ error: "Not found" }, 404);
        await broadcastProjectChange(c.env, user.id, projectId);
        return c.json(project);
      }
      const updated = await projectService.updateProjectFields(db, projectId, {
        name: input.name,
        description: input.description,
        backgroundUrl: input.backgroundUrl,
        pmAgentId: input.pmAgentId,
        status: input.status,
        supportNotes: input.supportNotes,
        isSequential: input.isSequential,
        isFocused: input.isFocused,
      });
      if (!updated) return c.json({ error: "Not found" }, 404);
      await broadcastProjectChange(c.env, user.id, projectId);
      return c.json({ ...updated, role: "admin" as const });
    }),
);

projectsRouter.delete("/:projectId", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const projectId = c.req.param("projectId");
    await projectService.deleteProject(db, projectId);
    await broadcastProjectChange(c.env, user.id, projectId);
    return c.json({ ok: true });
  }),
);
