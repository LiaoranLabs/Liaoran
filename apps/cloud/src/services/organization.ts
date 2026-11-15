import {
  ORGANIZATION_LIMITS,
  ORGANIZATION_LIMIT_ERROR_CODE,
  PRIVACY_POLICY_VERSION,
  type OrganizationCreationAvailability,
  type SpaceRole,
  type SpaceSummary,
} from "@liaoran/shared";
import { formatTranslation, translate, type Locale } from "@liaoran/shared/locales";
import { PostgresStore, type PostgresBinding, type PostgresSql, type SqlRow } from "../db/postgres";
import type { AuthedUser } from "../lib/auth-server";
import { addOneMonth, resolveEntitlementPlan } from "../lib/billing/entitlements";
import { sendEmail } from "../lib/email";
import { escapeHtml } from "../lib/html";
import { DEFAULT_PERSONAS } from "../lib/personas";
import { deriveStableEntityId } from "../lib/stable-entity-id";
import { TenantAccessError } from "../lib/tenant-context";
import { AGREEMENT_PREFERENCE_KEY, assertAiConsent } from "./ai-consent";
import { purgeOrganizationResources } from "./account-deletion";

interface OrganizationRow extends SqlRow {
  id: string;
  name: string;
  ownerUserId: string;
  role: SpaceRole;
  deletionCompletedAt: string | null;
}

interface InvitationRow extends SqlRow {
  id: string;
  organizationId: string;
  organizationName: string;
  email: string;
  role: "editor" | "viewer";
  expiresAt: string;
}

type OrganizationEnv = Pick<Env, "HYPERDRIVE" | "UserData" | "SEND_EMAIL" | "EMAIL_FROM" | "BETTER_AUTH_URL">;

const organizationColumns = `o.id, o.name, o.owner_user_id AS "ownerUserId", CASE WHEN o.owner_user_id = $2 THEN 'owner' ELSE m.role END AS role,
  o.deletion_completed_at AS "deletionCompletedAt"`;
const invitationColumns = `i.id, i.organization_id AS "organizationId", o.name AS "organizationName",
  i.email, i.role, i.expires_at AS "expiresAt"`;

function summary(organization: OrganizationRow): SpaceSummary {
  return { id: organization.id, kind: "organization", name: organization.name, role: organization.role };
}

async function lockOrganization(sql: PostgresSql, organizationId: string): Promise<void> {
  await sql.exec(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, organizationId);
}

async function lockOrganizationOwnership(sql: PostgresSql, userIds: readonly string[]): Promise<void> {
  for (const userId of [...new Set(userIds)].sort())
    await sql.exec(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, `organization-owner:${userId}`);
}

async function organizationCreationAvailability(
  sql: PostgresSql,
  ownerUserId: string,
): Promise<OrganizationCreationAvailability> {
  const [owner] = await sql.exec<{ userId: string; plan: string | null; overrideJson: string | null; ownedCount: number }>(
    `SELECT u.id AS "userId", e.plan, e.override_json AS "overrideJson",
       (SELECT count(*)::integer FROM "user" o
        WHERE o.kind = 'organization' AND o.owner_user_id = u.id
          AND o.deletion_requested_at IS NULL AND o.deleted_at IS NULL) AS "ownedCount"
     FROM "user" u LEFT JOIN user_entitlements e ON e.user_id = u.id
     WHERE u.id = $1 AND u.kind = 'person'
       AND u.deletion_requested_at IS NULL AND u.deleted_at IS NULL`,
    ownerUserId,
  );
  if (!owner) throw new TenantAccessError(401, "account_unavailable", "Account is unavailable");
  const { plan } = resolveEntitlementPlan({ ...owner, plan: owner.plan ?? "free" });
  const limit = ORGANIZATION_LIMITS[plan];
  return {
    allowed: owner.ownedCount < limit,
    plan,
    ownedCount: owner.ownedCount,
    limit,
  };
}

async function assertCanOwnOrganization(sql: PostgresSql, ownerUserId: string): Promise<void> {
  const availability = await organizationCreationAvailability(sql, ownerUserId);
  if (!availability.allowed)
    throw new TenantAccessError(
      409,
      ORGANIZATION_LIMIT_ERROR_CODE,
      `This account's personal ${availability.plan} plan allows ownership of ${availability.limit} ${availability.limit === 1 ? "team" : "teams"}. Reduce owned teams before creating or receiving another.`,
    );
}

async function requireOrganization(
  sql: PostgresSql,
  organizationId: string,
  actorUserId: string,
  options: { owner?: boolean; allowDeleted?: boolean } = {},
): Promise<OrganizationRow> {
  const [organization] = await sql.exec<OrganizationRow>(
    `SELECT ${organizationColumns} FROM "user" o
     LEFT JOIN organization_members m ON m.organization_id = o.id AND m.user_id = $2
     JOIN "user" u ON u.id = $2
     WHERE o.id = $1 AND o.kind = 'organization' AND u.kind = 'person'
       AND u.deletion_requested_at IS NULL AND u.deleted_at IS NULL
       AND ($3::boolean OR (o.deletion_requested_at IS NULL AND o.deleted_at IS NULL))
       AND (m.user_id IS NOT NULL OR ($3::boolean AND o.owner_user_id = $2))
     FOR UPDATE OF o, u`,
    organizationId,
    actorUserId,
    options.allowDeleted ?? false,
  );
  if (!organization)
    throw new TenantAccessError(403, "space_access_denied", "You no longer have access to this team");
  if (options.owner && organization.role !== "owner")
    throw new TenantAccessError(403, "organization_owner_required", "Only the team owner can manage this setting");
  return organization;
}

async function seedMemberAgent(sql: PostgresSql, organizationId: string, user: AuthedUser): Promise<void> {
  await sql.exec(`SELECT set_config('app.tenant_key', $1, true)`, organizationId);
  await sql.exec(
    `INSERT INTO agents (tenant_key, id, name, avatar_url, bot_config, created_at, updated_at)
     SELECT $1, u.id, coalesce(nullif(btrim(u.name), ''), 'User'), NULL, NULL, $3, $3
     FROM "user" u WHERE u.id = $2 AND u.kind = 'person'
       AND u.deletion_requested_at IS NULL AND u.deleted_at IS NULL
     ON CONFLICT (tenant_key, id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at
     WHERE agents.bot_config IS NULL`,
    organizationId,
    user.id,
    new Date().toISOString(),
  );
}

export async function seedOrganizationMemberAgent(
  env: Pick<Env, "HYPERDRIVE">,
  organizationId: string,
  user: AuthedUser,
): Promise<void> {
  const store = new PostgresStore(env.HYPERDRIVE);
  await store.transaction(async () => {
    await lockOrganization(store.sql, organizationId);
    await requireOrganization(store.sql, organizationId, user.id);
    await seedMemberAgent(store.sql, organizationId, user);
  });
}

export async function listSpaces(postgres: PostgresBinding, actor: AuthedUser) {
  const store = new PostgresStore(postgres);
  const [spaces, invitations, organizationCreation] = await Promise.all([
    store.sql.exec<{ id: string; name: string; role: SpaceRole }>(
    `SELECT o.id, o.name, CASE WHEN o.owner_user_id = m.user_id THEN 'owner' ELSE m.role END AS role FROM organization_members m
     JOIN "user" o ON o.id = m.organization_id
     WHERE m.user_id = $1 AND o.kind = 'organization' AND o.deletion_requested_at IS NULL AND o.deleted_at IS NULL ORDER BY lower(o.name), o.id`,
    actor.id,
    ),
    store.sql.exec<InvitationRow>(
    `SELECT ${invitationColumns} FROM organization_invitations i
     JOIN "user" o ON o.id = i.organization_id
     JOIN "user" u ON lower(u.email) = i.email AND u.id = $1
     WHERE o.kind = 'organization' AND o.deletion_requested_at IS NULL AND o.deleted_at IS NULL AND u.kind = 'person' AND i.accepted_at IS NULL AND i.revoked_at IS NULL
       AND i.expires_at > now() ORDER BY i.created_at DESC`,
    actor.id,
    ),
    organizationCreationAvailability(store.sql, actor.id),
  ]);
  return {
    spaces: [
      { id: actor.id, kind: "personal", name: actor.name || actor.email || "Personal", role: "owner" },
      ...spaces.map((space) => ({ ...space, kind: "organization" as const })),
    ] as SpaceSummary[],
    invitations: [...invitations],
    organizationCreation,
  };
}

export async function createOrganization(env: OrganizationEnv, actor: AuthedUser, name: string): Promise<SpaceSummary> {
  await assertAiConsent(env.HYPERDRIVE, actor.id);
  const organizationId = `org_${crypto.randomUUID()}`;
  const defaultAgentId = await deriveStableEntityId("default-agent", organizationId, "liaoran");
  const now = new Date();
  const store = new PostgresStore(env.HYPERDRIVE);
  await store.transaction(async () => {
    await lockOrganizationOwnership(store.sql, [actor.id]);
    const [owner] = await store.sql.exec(
      `SELECT id FROM "user" WHERE id = $1 AND kind = 'person' AND deletion_requested_at IS NULL AND deleted_at IS NULL FOR UPDATE`,
      actor.id,
    );
    if (!owner) throw new TenantAccessError(401, "account_unavailable", "Account is unavailable");
    await assertCanOwnOrganization(store.sql, actor.id);
    await lockOrganization(store.sql, organizationId);
    await store.sql.exec(
      `INSERT INTO "user" (id, kind, email, name, owner_user_id, do_id, created_at, updated_at)
       VALUES ($1, 'organization', NULL, $2, $3, $4, $5, $5)`,
      organizationId, name, actor.id, env.UserData.idFromName(organizationId).toString(), now,
    );
    await store.sql.exec(
      `INSERT INTO organization_members (organization_id, user_id, role, created_at) VALUES ($1, $2, 'editor', $3)`,
      organizationId, actor.id, now,
    );
    await store.sql.exec(
      `INSERT INTO user_entitlements (user_id, plan, current_period_start, current_period_end, created_at, updated_at)
       VALUES ($1, 'free', $2, $3, $2, $2)`,
      organizationId, now, addOneMonth(now),
    );
    await seedMemberAgent(store.sql, organizationId, actor);
    const preset = DEFAULT_PERSONAS.liaoran;
    if (preset) {
      await store.sql.exec(
        `INSERT INTO agents (tenant_key, id, name, bot_config, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $5)`,
        organizationId, defaultAgentId, preset.persona,
        JSON.stringify({ persona: "liaoran", systemPrompt: preset.systemPrompt, tools: preset.tools }),
        now.toISOString(),
      );
    }
    await store.sql.exec(
      `INSERT INTO user_preferences (tenant_key, key, value, updated_at) VALUES ($1, $2, $3, $4)`,
      organizationId, AGREEMENT_PREFERENCE_KEY,
      JSON.stringify({ version: PRIVACY_POLICY_VERSION, acceptedAt: now.toISOString(), acceptedBy: actor.id }),
      now.toISOString(),
    );
  });
  return { id: organizationId, kind: "organization", name, role: "owner" };
}

export async function getOrganization(postgres: PostgresBinding, actorUserId: string, organizationId: string) {
  const store = new PostgresStore(postgres);
  return store.transaction(async () => {
    const organization = await requireOrganization(store.sql, organizationId, actorUserId);
    const members = await store.sql.exec(
      `SELECT u.id AS "userId", u.name, u.email, u.image,
         CASE WHEN u.id = o.owner_user_id THEN 'owner' ELSE m.role END AS role
       FROM organization_members m JOIN "user" u ON u.id = m.user_id JOIN "user" o ON o.id = m.organization_id
       WHERE m.organization_id = $1 AND u.kind = 'person' AND u.deletion_requested_at IS NULL AND u.deleted_at IS NULL
       ORDER BY CASE WHEN u.id = o.owner_user_id THEN 0 WHEN m.role = 'editor' THEN 1 ELSE 2 END, lower(u.name), u.id`,
      organizationId,
    );
    const invitations = organization.role === "owner"
      ? await store.sql.exec<InvitationRow>(
          `SELECT ${invitationColumns} FROM organization_invitations i
           JOIN "user" o ON o.id = i.organization_id
           WHERE i.organization_id = $1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL
             AND i.expires_at > now() ORDER BY i.created_at DESC`,
          organizationId,
        )
      : [];
    return { organization: summary(organization), members: [...members], invitations: [...invitations] };
  });
}

export async function updateOrganization(postgres: PostgresBinding, actorUserId: string, organizationId: string, name: string) {
  const store = new PostgresStore(postgres);
  return store.transaction(async () => {
    await lockOrganization(store.sql, organizationId);
    const organization = await requireOrganization(store.sql, organizationId, actorUserId, { owner: true });
    await store.sql.exec(`UPDATE "user" SET name = $2, updated_at = now() WHERE id = $1`, organizationId, name);
    return summary({ ...organization, name });
  });
}

export async function inviteOrganizationMember(
  env: OrganizationEnv,
  actor: AuthedUser,
  organizationId: string,
  input: { email: string; role: "editor" | "viewer"; locale: Locale },
) {
  const email = input.email.trim().toLowerCase();
  const store = new PostgresStore(env.HYPERDRIVE);
  const invitation = await store.transaction(async () => {
    await lockOrganization(store.sql, organizationId);
    await requireOrganization(store.sql, organizationId, actor.id, { owner: true });
    const [existing] = await store.sql.exec(
      `SELECT m.user_id FROM organization_members m JOIN "user" u ON u.id = m.user_id
       WHERE m.organization_id = $1 AND lower(u.email) = $2`,
      organizationId, email,
    );
    if (existing) throw new TenantAccessError(409, "already_organization_member", "This person is already a member");
    await store.sql.exec(
      `UPDATE organization_invitations SET revoked_at = now()
       WHERE organization_id = $1 AND email = $2 AND accepted_at IS NULL AND revoked_at IS NULL`,
      organizationId, email,
    );
    const id = crypto.randomUUID();
    await store.sql.exec(
      `INSERT INTO organization_invitations (id, organization_id, email, role, invited_by, expires_at, created_at)
       VALUES ($1, $2, $3, $4, $5, now() + interval '7 days', now())`,
      id, organizationId, email, input.role, actor.id,
    );
    const [result] = await store.sql.exec<InvitationRow>(
      `SELECT ${invitationColumns} FROM organization_invitations i JOIN "user" o ON o.id = i.organization_id WHERE i.id = $1`,
      id,
    );
    return result!;
  });
  const values = {
    organization: invitation.organizationName,
    inviter: actor.name || actor.email || "Liaoran",
  };
  const link = new URL("/settings/spaces#invitations", env.BETTER_AUTH_URL || "https://liaoran.com");
  const sent = await sendEmail(env, {
    to: email,
    subject: formatTranslation(input.locale, "email.organizationInvite.subject", values),
    html: `<html lang="${input.locale}"><body><p>${escapeHtml(formatTranslation(input.locale, "email.organizationInvite.body", values))}</p><p><a href="${escapeHtml(link.toString())}">${escapeHtml(translate(input.locale, "email.organizationInvite.action"))}</a></p><p>${escapeHtml(translate(input.locale, "email.organizationInvite.expiry"))}</p></body></html>`,
  });
  return { invitation, emailSent: sent };
}

export async function acceptOrganizationInvitation(env: OrganizationEnv, actor: AuthedUser, invitationId: string): Promise<SpaceSummary> {
  const store = new PostgresStore(env.HYPERDRIVE);
  return store.transaction(async () => {
    const [hint] = await store.sql.exec<{ organizationId: string }>(
      `SELECT organization_id AS "organizationId" FROM organization_invitations WHERE id = $1`, invitationId,
    );
    if (!hint) throw new TenantAccessError(404, "invitation_unavailable", "This invitation is no longer available");
    await lockOrganization(store.sql, hint.organizationId);
    const [invitation] = await store.sql.exec<{ organizationId: string; organizationName: string; ownerUserId: string; role: "editor" | "viewer" }>(
      `SELECT i.organization_id AS "organizationId", o.name AS "organizationName", o.owner_user_id AS "ownerUserId", i.role FROM organization_invitations i
       JOIN "user" o ON o.id = i.organization_id JOIN "user" u ON u.id = $2
       WHERE i.id = $1 AND o.kind = 'organization' AND u.kind = 'person' AND lower(u.email) = i.email AND u.email_verified = true
         AND u.deletion_requested_at IS NULL AND u.deleted_at IS NULL AND o.deletion_requested_at IS NULL AND o.deleted_at IS NULL
         AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
       FOR UPDATE OF i, o, u`,
      invitationId, actor.id,
    );
    if (!invitation)
      throw new TenantAccessError(409, "invitation_unavailable", "This invitation expired, was revoked, or belongs to another verified email");
    const [membership] = await store.sql.exec<{ role: SpaceRole }>(
      `INSERT INTO organization_members (organization_id, user_id, role, created_at) VALUES ($1, $2, $3, now())
       ON CONFLICT (organization_id, user_id) DO UPDATE SET role = organization_members.role
       RETURNING role`,
      invitation.organizationId, actor.id, invitation.role,
    );
    await store.sql.exec(`UPDATE organization_invitations SET accepted_at = now() WHERE id = $1`, invitationId);
    await seedMemberAgent(store.sql, invitation.organizationId, actor);
    const role = invitation.ownerUserId === actor.id ? "owner" : membership!.role;
    return { id: invitation.organizationId, kind: "organization" as const, name: invitation.organizationName, role };
  });
}

export async function revokeOrganizationInvitation(postgres: PostgresBinding, actorUserId: string, organizationId: string, invitationId: string): Promise<void> {
  const store = new PostgresStore(postgres);
  await store.transaction(async () => {
    await lockOrganization(store.sql, organizationId);
    await requireOrganization(store.sql, organizationId, actorUserId, { owner: true });
    await store.sql.exec(
      `UPDATE organization_invitations SET revoked_at = now()
       WHERE id = $1 AND organization_id = $2 AND accepted_at IS NULL AND revoked_at IS NULL`,
      invitationId, organizationId,
    );
  });
}

export async function updateOrganizationMemberRole(
  env: Pick<Env, "HYPERDRIVE" | "UserData">,
  actorUserId: string,
  organizationId: string,
  memberUserId: string,
  role: SpaceRole,
): Promise<void> {
  const store = new PostgresStore(env.HYPERDRIVE);
  await store.transaction(async () => {
    await lockOrganizationOwnership(store.sql, [actorUserId, memberUserId]);
    await lockOrganization(store.sql, organizationId);
    const organization = await requireOrganization(store.sql, organizationId, actorUserId, { owner: true });
    const [member] = await store.sql.exec<{ role: SpaceRole }>(
      `SELECT m.role FROM organization_members m JOIN "user" u ON u.id = m.user_id
       WHERE m.organization_id = $1 AND m.user_id = $2 AND u.kind = 'person' AND u.deletion_requested_at IS NULL AND u.deleted_at IS NULL
       FOR UPDATE OF m, u`,
      organizationId, memberUserId,
    );
    if (!member) throw new TenantAccessError(404, "organization_member_missing", "Member not found");
    if (memberUserId === actorUserId) {
      if (role !== "owner") throw new TenantAccessError(409, "organization_owner_transfer_required", "Transfer ownership before changing your role");
      return;
    }
    if (role === "owner") {
      await assertCanOwnOrganization(store.sql, memberUserId);
      await store.sql.exec(`UPDATE organization_members SET role = 'editor' WHERE organization_id = $1 AND user_id = $2`, organizationId, organization.ownerUserId);
      await store.sql.exec(`UPDATE "user" SET owner_user_id = $2, updated_at = now() WHERE id = $1`, organizationId, memberUserId);
    }
    await store.sql.exec(`UPDATE organization_members SET role = $3 WHERE organization_id = $1 AND user_id = $2`, organizationId, memberUserId, role === "owner" ? "editor" : role);
  });
  const stub = env.UserData.get(env.UserData.idFromName(organizationId));
  await Promise.all([memberUserId, ...(role === "owner" ? [actorUserId] : [])].map((id) => stub.disconnectMember(id)));
}

export async function removeOrganizationMember(
  env: Pick<Env, "HYPERDRIVE" | "UserData">,
  actorUserId: string,
  organizationId: string,
  memberUserId: string,
): Promise<void> {
  const store = new PostgresStore(env.HYPERDRIVE);
  await store.transaction(async () => {
    await lockOrganization(store.sql, organizationId);
    const organization = await requireOrganization(store.sql, organizationId, actorUserId, { owner: actorUserId !== memberUserId });
    if (organization.ownerUserId === memberUserId)
      throw new TenantAccessError(409, "organization_owner_transfer_required", "Transfer ownership before leaving the team");
    await store.sql.exec(`DELETE FROM organization_members WHERE organization_id = $1 AND user_id = $2`, organizationId, memberUserId);
  });
  await env.UserData.get(env.UserData.idFromName(organizationId)).disconnectMember(memberUserId);
}

export async function processOrganizationDeletion(env: Env, organizationId: string): Promise<void> {
  const store = new PostgresStore(env.HYPERDRIVE);
  const [claim] = await store.sql.exec<{ processingAt: string }>(
    `UPDATE "user" SET deletion_processing_at = now(), deletion_attempted_at = now()
     WHERE id = $1 AND kind = 'organization' AND deletion_requested_at IS NOT NULL
       AND deletion_completed_at IS NULL
       AND (deletion_processing_at IS NULL OR deletion_processing_at < now() - interval '15 minutes')
     RETURNING deletion_processing_at AS "processingAt"`,
    organizationId,
  );
  if (!claim) return;
  try {
    await env.UserData.get(env.UserData.idFromName(organizationId)).disconnectMember();
    await purgeOrganizationResources(env, organizationId);
    await store.sql.exec(
      `UPDATE "user" SET deleted_at = now(), deletion_completed_at = now(), updated_at = now()
       WHERE id = $1 AND deletion_processing_at = $2::timestamptz`,
      organizationId, claim.processingAt,
    );
  } finally {
    await store.sql.exec(
      `UPDATE "user" SET deletion_processing_at = NULL WHERE id = $1 AND deletion_processing_at = $2::timestamptz`,
      organizationId, claim.processingAt,
    );
  }
}

export async function deleteOrganization(env: Env, actorUserId: string, organizationId: string): Promise<void> {
  const store = new PostgresStore(env.HYPERDRIVE);
  const completed = await store.transaction(async () => {
    await lockOrganization(store.sql, organizationId);
    const organization = await requireOrganization(store.sql, organizationId, actorUserId, { owner: true, allowDeleted: true });
    if (organization.deletionCompletedAt) return true;
    await store.sql.exec(`UPDATE "user" SET deletion_requested_at = coalesce(deletion_requested_at, now()), deletion_purge_after = coalesce(deletion_purge_after, now()), updated_at = now() WHERE id = $1`, organizationId);
    await store.sql.exec(`UPDATE organization_invitations SET revoked_at = now() WHERE organization_id = $1 AND accepted_at IS NULL AND revoked_at IS NULL`, organizationId);
    return false;
  });
  if (!completed) await processOrganizationDeletion(env, organizationId);
}

export async function processOrganizationDeletions(env: Env): Promise<void> {
  const store = new PostgresStore(env.HYPERDRIVE);
  const organizations = await store.sql.exec<{ id: string }>(
    `SELECT id FROM "user" WHERE kind = 'organization' AND deletion_requested_at IS NOT NULL AND deletion_completed_at IS NULL
     AND (deletion_attempted_at IS NULL OR deletion_attempted_at < now() - interval '5 minutes')
     ORDER BY deletion_requested_at LIMIT 10`,
  );
  const failures: unknown[] = [];
  for (const organization of organizations) {
    try {
      await processOrganizationDeletion(env, organization.id);
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length) throw new AggregateError(failures, "Organization cleanup failed");
}
