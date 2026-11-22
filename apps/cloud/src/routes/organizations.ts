import { getPreferredLocale, LOCALE_HEADER } from "@liaoran/shared/locales";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { broadcastToUser } from "../lib/broadcast";
import { trustedOriginMiddleware } from "../lib/cors";
import { log } from "../lib/log";
import { withAuthedUser, type RouteEnv } from "../lib/with-auth";
import {
  acceptOrganizationInvitation,
  createOrganization,
  getOrganization,
  inviteOrganizationMember,
  listSpaces,
  processOrganizationDeletion,
  removeOrganizationMember,
  requestOrganizationDeletion,
  revokeOrganizationInvitation,
  updateOrganization,
  updateOrganizationMemberRole,
} from "../services/organization";

const nameInput = z
  .object({ name: z.string().trim().min(1).max(100) })
  .strict();
const invitationInput = z
  .object({
    email: z
      .string()
      .trim()
      .max(320)
      .pipe(z.email())
      .transform((email) => email.toLowerCase()),
    role: z.enum(["editor", "viewer"]).default("editor"),
  })
  .strict();
const roleInput = z
  .object({ role: z.enum(["owner", "editor", "viewer"]) })
  .strict();

export const organizationsRouter = new Hono<{ Bindings: RouteEnv }>();
const organizationBodyLimit = bodyLimit({ maxSize: 8 * 1024 });
for (const path of ["/organizations/*", "/organization-invitations/*"])
  organizationsRouter.use(path, organizationBodyLimit, trustedOriginMiddleware);

organizationsRouter.get("/spaces", (c) =>
  withAuthedUser(c, async (user) =>
    c.json(await listSpaces(c.env.HYPERDRIVE, user)),
  ),
);

organizationsRouter.post("/organizations", (c) =>
  withAuthedUser(c, async (user) => {
    const parsed = nameInput.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json(
        {
          error: "Enter a team name",
          code: "invalid_organization_name",
        },
        400,
      );
    return c.json(
      { organization: await createOrganization(c.env, user, parsed.data.name) },
      201,
    );
  }),
);

organizationsRouter.get("/organizations/:id", (c) =>
  withAuthedUser(c, async (user) =>
    c.json(await getOrganization(c.env.HYPERDRIVE, user.id, c.req.param("id"))),
  ),
);

organizationsRouter.patch("/organizations/:id", (c) =>
  withAuthedUser(c, async (user) => {
    const parsed = nameInput.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json(
        {
          error: "Enter a team name",
          code: "invalid_organization_name",
        },
        400,
      );
    return c.json({
      organization: await updateOrganization(
        c.env.HYPERDRIVE,
        user.id,
        c.req.param("id"),
        parsed.data.name,
      ),
    });
  }),
);

organizationsRouter.post("/organizations/:id/invitations", (c) =>
  withAuthedUser(c, async (user) => {
    const parsed = invitationInput.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success)
      return c.json(
        {
          error: "Enter a valid email and role",
          code: "invalid_organization_invitation",
        },
        400,
      );
    const locale = getPreferredLocale(
      c.req.header(LOCALE_HEADER) || c.req.header("Accept-Language"),
    );
    return c.json(
      await inviteOrganizationMember(c.env, user, c.req.param("id"), {
        ...parsed.data,
        locale,
      }),
      201,
    );
  }),
);

organizationsRouter.post("/organization-invitations/:id/accept", (c) =>
  withAuthedUser(c, async (user) => {
    const organization = await acceptOrganizationInvitation(
      c.env,
      user,
      c.req.param("id"),
    );
    c.executionCtx.waitUntil(
      broadcastToUser(c.env.UserData, organization.id, {
        type: "user.updated",
        userId: user.id,
      }),
    );
    return c.json({ organization });
  }),
);

organizationsRouter.delete(
  "/organizations/:id/invitations/:invitationId",
  (c) =>
    withAuthedUser(c, async (user) => {
      await revokeOrganizationInvitation(
        c.env.HYPERDRIVE,
        user.id,
        c.req.param("id"),
        c.req.param("invitationId"),
      );
      return c.json({ ok: true });
    }),
);

organizationsRouter.patch("/organizations/:id/members/:userId", (c) =>
  withAuthedUser(c, async (user) => {
    const parsed = roleInput.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json(
        {
          error: "Choose a valid member role",
          code: "invalid_organization_role",
        },
        400,
      );
    await updateOrganizationMemberRole(
      c.env,
      user.id,
      c.req.param("id"),
      c.req.param("userId"),
      parsed.data.role,
    );
    return c.json({ ok: true });
  }),
);

organizationsRouter.delete("/organizations/:id/members/:userId", (c) =>
  withAuthedUser(c, async (user) => {
    await removeOrganizationMember(
      c.env,
      user.id,
      c.req.param("id"),
      c.req.param("userId"),
    );
    return c.json({ ok: true });
  }),
);

organizationsRouter.post("/organizations/:id/leave", (c) =>
  withAuthedUser(c, async (user) => {
    await removeOrganizationMember(c.env, user.id, c.req.param("id"), user.id);
    return c.json({ ok: true });
  }),
);

organizationsRouter.delete("/organizations/:id", (c) =>
  withAuthedUser(c, async (user) => {
    const organizationId = c.req.param("id");
    const status = await requestOrganizationDeletion(c.env.HYPERDRIVE, user.id, organizationId);
    if (status === "accepted") {
      c.executionCtx.waitUntil(
        processOrganizationDeletion(c.env, organizationId).catch((error) => {
          log.error("organization-deletion", "cleanup will retry", error, { organizationId });
        }),
      );
    }
    return c.json({ ok: true }, status === "accepted" ? 202 : 200);
  }),
);
