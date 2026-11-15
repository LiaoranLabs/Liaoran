import { SPACE_HEADER, SPACE_PERMISSION_DENIED_ERROR_CODE, type SpaceKind, type SpaceRole } from "@liaoran/shared/organizations";
import { HTTPException } from "hono/http-exception";
import { PostgresStore, type PostgresBinding } from "../db/postgres";
import type { AuthEnv, AuthedUser } from "./auth-server";
import { getAvailableAccount } from "./account-state";

export const ACTOR_USER_ID_HEADER = "x-liaoran-actor-user-id";

export interface TenantContext {
  actorUserId: string;
  tenantId: string;
  kind: SpaceKind;
  role: SpaceRole;
  name: string;
}

export class TenantAccessError extends HTTPException {
  constructor(
    status: 400 | 401 | 403 | 404 | 409,
    readonly code: string,
    message: string,
  ) {
    super(status, { message });
  }

  override getResponse(): Response {
    return Response.json({ error: this.message, code: this.code }, { status: this.status });
  }
}

export function requestedTenantId(request: Request): string | null {
  const header = request.headers.get(SPACE_HEADER)?.trim();
  const url = new URL(request.url);
  const query = ["GET", "HEAD"].includes(request.method)
    ? url.searchParams.get("spaceId")?.trim()
    : null;
  if (header && query && header !== query)
    throw new TenantAccessError(400, "space_mismatch", "Conflicting account or team identifiers");
  const id = header || query || null;
  if (id && (id.length > 200 || id.includes("\0")))
    throw new TenantAccessError(400, "invalid_space", "Invalid account or team identifier");
  return id;
}

export async function getTenantContextById(
  postgres: PostgresBinding,
  actorUserId: string,
  tenantId: string,
): Promise<TenantContext> {
  if (actorUserId === tenantId) {
    const actor = await getAvailableAccount(postgres, actorUserId);
    if (!actor)
      throw new TenantAccessError(401, "account_unavailable", "Account is unavailable");
    return {
      actorUserId,
      tenantId,
      kind: "personal",
      role: "owner",
      name: actor.name,
    };
  }
  const store = new PostgresStore(postgres);
  const [organization] = await store.sql.exec<{ name: string; role: SpaceRole }>(
    `SELECT o.name, CASE WHEN o.owner_user_id = $1 THEN 'owner' ELSE m.role END AS role
     FROM "user" o
     JOIN organization_members m ON m.organization_id = o.id AND m.user_id = $1
     JOIN "user" u ON u.id = m.user_id
     WHERE o.id = $2 AND o.kind = 'organization' AND o.deletion_requested_at IS NULL AND o.deleted_at IS NULL
       AND u.kind = 'person'
       AND u.deletion_requested_at IS NULL AND u.deleted_at IS NULL`,
    actorUserId,
    tenantId,
  );
  if (!organization)
    throw new TenantAccessError(403, "space_access_denied", "You no longer have access to this team");
  return {
    actorUserId,
    tenantId,
    kind: "organization",
    role: organization.role,
    name: organization.name,
  };
}

export async function resolveTenantContext(
  env: AuthEnv,
  request: Request,
  user: AuthedUser,
): Promise<TenantContext> {
  return tenantContextForUser(env.HYPERDRIVE, user, requestedTenantId(request) ?? user.id);
}

export function tenantContextForUser(
  postgres: PostgresBinding,
  user: AuthedUser,
  tenantId: string,
): Promise<TenantContext> {
  if (tenantId === user.id)
    return Promise.resolve({ actorUserId: user.id, tenantId, kind: "personal", role: "owner", name: user.name ?? "" });
  return getTenantContextById(postgres, user.id, tenantId);
}

export function requireSpaceRole(
  context: TenantContext,
  roles: readonly SpaceRole[],
): void {
  if (!roles.includes(context.role))
    throw new TenantAccessError(403, SPACE_PERMISSION_DENIED_ERROR_CODE, "Your role does not allow this action");
}

export function assertTenantOwner(context: TenantContext): void {
  requireSpaceRole(context, ["owner"]);
}

export function assertTenantWritable(context: TenantContext): void {
  requireSpaceRole(context, ["owner", "editor"]);
}

export function assertTenantRequestAllowed(
  context: TenantContext,
  request: Request,
): void {
  if (!["GET", "HEAD", "OPTIONS"].includes(request.method))
    assertTenantWritable(context);
}
