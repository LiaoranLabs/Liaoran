import { zValidator } from "@hono/zod-validator";
import { CreateSectionInput, UpdateSectionInput } from "@liaoran/shared";
import { Hono } from "hono";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import * as sectionService from "../services/section";

export const sectionsRouter = new Hono<{ Bindings: RouteEnv }>();

sectionsRouter.get("/", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const projectId = c.req.query("projectId");
    const rows = projectId
      ? await sectionService.listSectionsForProject(db, projectId)
      : await sectionService.listAllSectionsForUser(db);
    return c.json(rows);
  }),
);

sectionsRouter.post("/", zValidator("json", CreateSectionInput), (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const input = c.req.valid("json");
    const row = await sectionService.createSection(db, {
      projectId: input.projectId,
      title: input.title,
      description: input.description ?? null,
      orderNum: input.orderNum,
    });
    return c.json(row, 201);
  }),
);

sectionsRouter.get("/:id", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const row = await sectionService.getSection(db, c.req.param("id"));
    if (!row) return c.json({ error: "Not found" }, 404);
    return c.json(row);
  }),
);

sectionsRouter.patch("/:id", zValidator("json", UpdateSectionInput), (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const input = c.req.valid("json");
    const row = await sectionService.updateSection(
      db,
      c.req.param("id"),
      input,
    );
    if (!row) return c.json({ error: "Not found" }, 404);
    return c.json(row);
  }),
);

sectionsRouter.delete("/:id", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    await sectionService.deleteSection(db, c.req.param("id"));
    return c.json({ ok: true });
  }),
);
