import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";
import * as control from "../db/control/schema";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import * as sampleInboxService from "../services/sample-inbox";
import * as userService from "../services/user";

export const usersRouter = new Hono<{ Bindings: RouteEnv }>();

usersRouter.get("/me", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const ctrl = drizzle(c.env.liaoran_control, { schema: control });
    // getCurrentUser hardcodes onboardingCompletedAt:null because the
    // control DB doesn't carry GTD prefs — merge the real value from
    // the per-user user_preferences K/V so the onboarding gate has
    // something to read. The two reads hit independent stores (control
    // D1 vs the user's DO), so run them concurrently.
    const [row, onboardingCompletedAt] = await Promise.all([
      userService.getCurrentUser(ctrl, user.id),
      userService.getOnboardingCompletedAt(db, user.id),
    ]);
    if (!row) return c.json({ error: "user not found" }, 404);
    return c.json({ ...row, onboardingCompletedAt });
  }),
);

// List users for member assignment. Per-user-D1 only knows about the
// authed user (humans live in the control DB; bots are agents). Surface
// just the current user so apps/web's assignee-picker has a non-empty
// list without paraphrasing apps/server's full project-scoped merge.
usersRouter.get("/", (c) =>
  withAuthedUserDb(c, async (user) => {
    const ctrl = drizzle(c.env.liaoran_control, { schema: control });
    const row = await userService.getCurrentUser(ctrl, user.id);
    return c.json(row ? [row] : []);
  }),
);

// Mark the current user as having completed the wedge-demo walkthrough.
// Idempotent: re-stamps onboardingCompletedAt on each call.
usersRouter.post("/me/onboarding-complete", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    await userService.markOnboardingComplete(db, user.id);
    return c.json({ ok: true });
  }),
);

// Dev/testing: clear onboardingCompletedAt so the sample CTA reappears.
// Server-side flow ALSO clears the sample inbox so the user gets the
// "before" state back in one call (apps/server defers cleanup to the
// client; cloud bundles it for parity with the seeded onboarding loop).
usersRouter.post("/me/onboarding-reset", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    await userService.resetOnboarding(db, user.id);
    await sampleInboxService.clearSampleInbox(db, c.env.UserData, user.id);
    return c.json({ ok: true });
  }),
);
