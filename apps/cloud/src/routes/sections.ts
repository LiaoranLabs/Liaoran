import { zValidator } from "@hono/zod-validator";
import {
  CreateSectionInput,
  type Section,
  UpdateSectionInput,
} from "@liaoran/shared";
import { Hono } from "hono";
import { submitUserOp } from "../lib/user-oplog";
import {
  type RouteEnv,
  withAuthedUser,
  withAuthedUserDb,
} from "../lib/with-auth";
import * as sectionService from "../services/section";
import {
  buildArchiveSectionOp,
  buildCreateSectionOp,
  buildUnarchiveSectionOp,
  buildUpdateSectionOp,
} from "./section-oplog";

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

sectionsRouter.post("/", zValidator("json", CreateSectionInput), (c) => {
  return withAuthedUser(c, async (user) => {
    const input = c.req.valid("json");
    const now = new Date().toISOString();
    const result = await submitUserOp<Section>(
      c.env.UserOpLog,
      user.id,
      await buildCreateSectionOp({
        sectionId: crypto.randomUUID(),
        input,
        now,
      }),
    );
    return c.json(result.result, 201);
  });
});

sectionsRouter.get("/:id", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const row = await sectionService.getSection(db, c.req.param("id"));
    if (!row) return c.json({ error: "Not found" }, 404);
    return c.json(row);
  }),
);

sectionsRouter.patch("/:id", zValidator("json", UpdateSectionInput), (c) => {
  return withAuthedUser(c, async (user) => {
    const now = new Date().toISOString();
    const result = await submitUserOp<Section>(
      c.env.UserOpLog,
      user.id,
      await buildUpdateSectionOp({
        sectionId: c.req.param("id"),
        input: c.req.valid("json"),
        now,
      }),
    );
    if (!result.result) return c.json({ error: "Not found" }, 404);
    return c.json(result.result);
  });
});

sectionsRouter.post("/:id/archive", (c) => {
  return withAuthedUser(c, async (user) => {
    const now = new Date().toISOString();
    await submitUserOp<Section>(
      c.env.UserOpLog,
      user.id,
      await buildArchiveSectionOp({
        sectionId: c.req.param("id"),
        now,
      }),
    );
    return c.json({ ok: true });
  });
});

sectionsRouter.post("/:id/unarchive", (c) => {
  return withAuthedUser(c, async (user) => {
    const now = new Date().toISOString();
    const result = await submitUserOp<Section>(
      c.env.UserOpLog,
      user.id,
      await buildUnarchiveSectionOp({
        sectionId: c.req.param("id"),
        now,
      }),
    );
    if (!result.result) return c.json({ error: "Not found" }, 404);
    return c.json(result.result);
  });
});
