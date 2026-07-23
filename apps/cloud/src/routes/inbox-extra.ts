import { Hono } from "hono";
import { withAuthedUserDb } from "../lib/with-auth";
import * as sampleInboxService from "../services/sample-inbox";

export const inboxExtraRouter = new Hono<{ Bindings: Env }>();

// ── Onboarding sample inbox (W2) ─────────────────────────
// Opt-in seed for the wedge-demo walkthrough. Clearable in one click
// once the user has seen the loop. Idempotent on both ends.

inboxExtraRouter.post("/sample/seed", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const result = await sampleInboxService.seedSampleInbox(
      db,
      c.env.UserData,
      user.id,
    );
    return c.json(result, 201);
  }),
);

inboxExtraRouter.post("/sample/clear", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const result = await sampleInboxService.clearSampleInbox(
      db,
      c.env.UserData,
      user.id,
    );
    return c.json(result);
  }),
);

inboxExtraRouter.get("/sample/exists", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    return c.json({ exists: await sampleInboxService.hasSampleTasks(db) });
  }),
);
