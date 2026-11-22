import {
  ACCOUNT_DELETION_GRACE_DAYS,
  INTERNAL_AUTH_EMAIL_DOMAIN,
} from "@liaoran/shared";
import { getAgentByName } from "agents";
import { and, eq, getTableName, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { createGlobalDb, getTenantDb } from "../db";
import { PostgresStore, type PostgresSql } from "../db/postgres";
import * as global from "../db/schema/global";
import * as tenant from "../db/schema/tenant";
import { getSandboxRow, listSandboxes } from "../agent/sandbox/registry";
import { backupObjectKeys } from "../agent/sandbox/backups";
import { getUserSandbox } from "../agent/sandbox/provision";
import {
  APPLE_AUTH_ORIGIN,
  resolveAppleClientSecretForAuth,
} from "../lib/auth-server";
import { base64UrlDecodeJson } from "../lib/base64url";
import { sendEmail } from "../lib/email";
import { log } from "../lib/log";
import { envString } from "../lib/billing/config";
import { closeStripeCheckouts } from "../lib/billing/stripe-subscriptions";
import { translate } from "@liaoran/shared/locales";
import { AGREEMENT_PREFERENCE_KEY } from "./ai-consent";
import { processOrganizationDeletion } from "./organization";

const retainedTenantTables = new Set<unknown>([
  tenant.usagePeriods,
  tenant.creditWallets,
  tenant.creditTopups,
  tenant.aiUsageCosts,
  tenant.userPreferences,
]);
const accountContentTables = Object.values(tenant).filter(
  (table) => !retainedTenantTables.has(table),
);

export async function accountDeletionInfo(env: Env, userId: string) {
  const accounts = await createGlobalDb(env.HYPERDRIVE)
    .select({
      refreshToken: global.account.refreshToken,
      accessToken: global.account.accessToken,
    })
    .from(global.account)
    .where(
      and(
        eq(global.account.userId, userId),
        eq(global.account.providerId, "apple"),
      ),
    );
  return {
    appleAuthorizationRequired: accounts.some(
      (row) => !row.refreshToken && !row.accessToken,
    ),
  };
}

function jwtClaims(token: string) {
  return base64UrlDecodeJson(token.split(".")[1]!) as {
    sub?: string;
    aud?: string;
  };
}

async function revokeAppleAuthorization(
  env: Env,
  userId: string,
  code?: string,
): Promise<void> {
  const db = createGlobalDb(env.HYPERDRIVE);
  const accounts = await db
    .select()
    .from(global.account)
    .where(
      and(
        eq(global.account.userId, userId),
        eq(global.account.providerId, "apple"),
      ),
    );
  for (const account of accounts) {
    const clientId =
      code || !account.idToken
        ? env.APPLE_APP_BUNDLE_IDENTIFIER
        : jwtClaims(account.idToken).aud;
    const clientSecret =
      clientId &&
      (clientId === env.APPLE_CLIENT_ID ||
        clientId === env.APPLE_APP_BUNDLE_IDENTIFIER)
        ? await resolveAppleClientSecretForAuth({
            ...env,
            APPLE_CLIENT_ID: clientId,
          })
        : null;
    if (!clientId || !clientSecret || jwtClaims(clientSecret).sub !== clientId)
      throw new HTTPException(503, {
        message: "Apple account deletion is temporarily unavailable",
      });
    let token = account.refreshToken ?? account.accessToken;
    let tokenType = account.refreshToken ? "refresh_token" : "access_token";
    if (code) {
      const response = await fetch(`${APPLE_AUTH_ORIGIN}/auth/token`, {
        method: "POST",
        signal: AbortSignal.timeout(15_000),
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          grant_type: "authorization_code",
        }),
      });
      if (!response.ok)
        throw new HTTPException(400, {
          message: "Please authorize with Apple again to delete your account",
        });
      const tokens = await response.json<{
        refresh_token?: string;
        access_token?: string;
        id_token?: string;
      }>();
      const claims = tokens.id_token ? jwtClaims(tokens.id_token) : null;
      if (claims?.sub !== account.accountId || claims.aud !== clientId)
        throw new HTTPException(403, {
          message: "Use the Apple account linked to Liaoran",
        });
      token = tokens.refresh_token ?? tokens.access_token ?? null;
      tokenType = tokens.refresh_token ? "refresh_token" : "access_token";
      await db
        .update(global.account)
        .set({
          refreshToken: tokens.refresh_token,
          accessToken: tokens.access_token,
          idToken: tokens.id_token,
        })
        .where(eq(global.account.id, account.id));
    }
    if (!token)
      throw new HTTPException(409, {
        message: "Sign in with Apple again before deleting your account",
      });
    const response = await fetch(`${APPLE_AUTH_ORIGIN}/auth/revoke`, {
      method: "POST",
      signal: AbortSignal.timeout(15_000),
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        token,
        token_type_hint: tokenType,
      }),
    });
    if (!response.ok)
      throw new HTTPException(502, {
        message: "Apple authorization could not be revoked. Please try again.",
      });
  }
}

async function assertNoOwnedOrganizations(sql: PostgresSql, userId: string): Promise<void> {
  const owned = await sql.exec(
    `SELECT id FROM "user" WHERE kind = 'organization' AND owner_user_id = $1
     AND deletion_requested_at IS NULL AND deleted_at IS NULL LIMIT 1`,
    userId,
  );
  if (owned.length)
    throw new HTTPException(409, {
      message: "Transfer ownership or delete your teams before deleting your account",
    });
}

export async function requestAccountDeletion(
  env: Env,
  userId: string,
  appleAuthorizationCode?: string,
): Promise<void> {
  await assertNoOwnedOrganizations(new PostgresStore(env.HYPERDRIVE).sql, userId);
  await revokeAppleAuthorization(env, userId, appleAuthorizationCode);
  const store = new PostgresStore(env.HYPERDRIVE);
  await store.transaction(async () => {
    const [person] = await store.sql.exec(
      `SELECT id FROM "user" WHERE id = $1 AND kind = 'person' FOR UPDATE`,
      userId,
    );
    if (!person) throw new HTTPException(404, { message: "Personal account not found" });
    await assertNoOwnedOrganizations(store.sql, userId);
    await store.sql.exec(
      `UPDATE "user" SET deletion_requested_at = now(), deletion_purge_after = now() + make_interval(days => $3), deletion_email = CASE WHEN lower(email) LIKE '%@' || $2 THEN NULL ELSE email END WHERE id = $1 AND kind = 'person' AND deletion_requested_at IS NULL`,
      userId,
      INTERNAL_AUTH_EMAIL_DOMAIN,
      ACCOUNT_DELETION_GRACE_DAYS,
    );
    await store.sql.exec(`DELETE FROM session WHERE user_id = $1`, userId);
    await store.sql.exec(
      `UPDATE push_installations SET revoked_at = now() WHERE owner_user_id = $1`,
      userId,
    );
  });
}

const DELETION_LEASE_FREE = `(deletion_processing_at IS NULL OR deletion_processing_at < now() - interval '15 minutes')`;

export async function expediteAccountDeletion(
  env: Env,
  userId: string,
): Promise<void> {
  const [request] = await new PostgresStore(env.HYPERDRIVE).sql.exec(
    `UPDATE "user" SET deletion_purge_after = LEAST(deletion_purge_after, now())
     WHERE id = $1 AND deletion_requested_at IS NOT NULL AND deleted_at IS NULL
       AND ${DELETION_LEASE_FREE}
     RETURNING id`,
    userId,
  );
  if (!request)
    throw new HTTPException(409, {
      message:
        "Account has no pending deletion or cleanup is already in progress",
    });
}

async function cancelStripeSubscription(
  url: string,
  secret: string,
): Promise<void> {
  const response = await fetch(url, {
    method: "DELETE",
    signal: AbortSignal.timeout(15_000),
    headers: {
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ invoice_now: "false", prorate: "false" }),
  });
  if (response.status === 400) {
    const current = await fetch(url, {
      signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${secret}` },
    });
    if (
      current.ok &&
      (await current.json<{ status?: string }>()).status === "canceled"
    )
      return;
  }
  if (!response.ok && response.status !== 404)
    throw new Error(`Subscription cancellation failed (${response.status})`);
}

const DELETION_CLAIMABLE = `deletion_requested_at IS NOT NULL AND (CASE WHEN deleted_at IS NULL THEN deletion_purge_after <= now() ELSE deletion_email IS NOT NULL AND deletion_notified_at IS NULL AND deleted_at > now() - interval '7 days' END) AND ${DELETION_LEASE_FREE}`;

export async function processAccountDeletion(
  env: Env,
  userId: string,
): Promise<void> {
  const store = new PostgresStore(env.HYPERDRIVE);
  const [account] = await store.sql.exec<{ kind: string }>(
    `SELECT kind FROM "user" WHERE id = $1`,
    userId,
  );
  if (account?.kind === "organization") {
    await processOrganizationDeletion(env, userId);
    return;
  }
  const [request] = await store.sql.exec(
    `UPDATE "user" SET deletion_processing_at = now(), deletion_attempted_at = now() WHERE id = $1 AND kind = 'person' AND ${DELETION_CLAIMABLE} RETURNING deleted_at, deletion_email`,
    userId,
  );
  if (!request) return;
  let notified = false;
  try {
    const notificationEmail = request.deletion_email as string | null;
    if (!request.deleted_at) await purgeAccountData(env, userId);
    if (notificationEmail) {
      const sent = await sendEmail(env, {
        to: notificationEmail,
        subject: `${translate("en", "email.accountDeletion.subject")} / ${translate("zh-CN", "email.accountDeletion.subject")}`,
        html: `<p>${translate("en", "email.accountDeletion.body")}</p><p>${translate("zh-CN", "email.accountDeletion.body")}</p>`,
      });
      if (!sent)
        throw new Error("Deletion confirmation could not be delivered");
      notified = true;
    }
  } finally {
    await store.sql.exec(
      `UPDATE "user" SET deletion_processing_at = NULL, deletion_notified_at = CASE WHEN $2 THEN now() ELSE deletion_notified_at END WHERE id = $1`,
      userId,
      notified,
    );
  }
}

export async function purgeOrganizationResources(env: Env, organizationId: string): Promise<void> {
  await purgeAccountData(env, organizationId, true);
}

async function purgeAccountData(env: Env, userId: string, organization = false): Promise<void> {
  const globalDb = createGlobalDb(env.HYPERDRIVE);
  const db = await getTenantDb(userId, env, { allowDeletedTenant: true });
  const store = new PostgresStore(env.HYPERDRIVE, userId, { allowDeletedTenant: true });
  await env.UserData.getByName(userId).pauseForAccountDeletion(userId);
  const runs = await db
    .select({ id: tenant.agentTasks.id })
    .from(tenant.agentTasks);
  for (const run of runs) {
    const agent = await getAgentByName(env.LiaoranTaskAgent, run.id);
    await agent.purgeForAccountDeletion();
    await store.sql.exec(`DELETE FROM agent_tasks WHERE id = $1`, run.id);
  }
  await (
    await getAgentByName(env.UserWorkspace, userId)
  ).purgeForAccountDeletion(userId);
  for (const sandbox of await listSandboxes(db)) {
    await getUserSandbox(env, sandbox.sandboxKey).purge({
      discardWorkspace: true,
    });
    const current = await getSandboxRow(db, sandbox.sandboxKey);
    const backupKeys = new Set(
      [sandbox.backupJson, current?.backupJson].flatMap((value) => {
        const id = value ? (JSON.parse(value) as { id?: string }).id : null;
        return id ? backupObjectKeys(id) : [];
      }),
    );
    if (backupKeys.size) await env.BACKUP_BUCKET.delete([...backupKeys]);
  }
  await closeStripeCheckouts(env, userId);
  const subscriptions = await globalDb
    .select()
    .from(global.billingSubscriptions)
    .where(eq(global.billingSubscriptions.userId, userId));
  for (const subscription of subscriptions.filter(
    (row) =>
      row.provider === "stripe" &&
      !["canceled", "incomplete_expired"].includes(row.status),
  )) {
    if (!env.STRIPE_SECRET_KEY)
      throw new Error("Stripe cancellation is not configured");
    await cancelStripeSubscription(
      `${envString(env, "STRIPE_API_BASE_URL") ?? "https://api.stripe.com"}/v1/subscriptions/${encodeURIComponent(subscription.providerSubscriptionId)}`,
      env.STRIPE_SECRET_KEY,
    );
    await globalDb
      .update(global.billingSubscriptions)
      .set({ status: "canceled", updatedAt: new Date() })
      .where(eq(global.billingSubscriptions.id, subscription.id));
  }
  await env.UserData.getByName(userId).finishAccountDeletion(userId);
  if (!organization) {
    const memberships = await globalDb
      .select({ organizationId: global.organizationMembers.organizationId })
      .from(global.organizationMembers)
      .where(eq(global.organizationMembers.userId, userId));
    for (const membership of memberships) {
      const organizationDb = await getTenantDb(membership.organizationId, env, { allowDeletedTenant: true });
      await organizationDb.delete(tenant.agents).where(eq(tenant.agents.id, userId));
    }
  }
  await store.transaction(async () => {
    for (const table of accountContentTables)
      await store.sql.exec(
        `DELETE FROM "${getTableName(table)}" WHERE tenant_key = $1`,
        userId,
      );
    await store.sql.exec(
      `DELETE FROM user_preferences WHERE tenant_key = $1 AND key <> $2`,
      userId,
      AGREEMENT_PREFERENCE_KEY,
    );
    if (organization) {
      await store.sql.exec(`DELETE FROM organization_members WHERE organization_id = $1`, userId);
      await store.sql.exec(`DELETE FROM organization_invitations WHERE organization_id = $1`, userId);
      return;
    }
    await store.sql.exec(`DELETE FROM organization_members WHERE user_id = $1`, userId);
    for (const [table, column] of [
      [global.account, "user_id"],
      [global.session, "user_id"],
      [global.pushInstallations, "owner_user_id"],
      [global.contentReports, "user_id"],
    ] as const)
      await store.sql.exec(
        `DELETE FROM "${getTableName(table)}" WHERE ${column} = $1`,
        userId,
      );
    await store.sql.exec(
      `UPDATE "user" SET email = $2, name = '', email_verified = false,
       image = NULL, do_id = NULL, deleted_at = now(), updated_at = now() WHERE id = $1`,
      userId,
      `deleted-${userId}@${INTERNAL_AUTH_EMAIL_DOMAIN}`,
    );
  });
}

export async function processAccountDeletions(env: Env): Promise<void> {
  const requests = await createGlobalDb(env.HYPERDRIVE)
    .select({ userId: global.user.id })
    .from(global.user)
    .where(and(eq(global.user.kind, "person"), sql.raw(DELETION_CLAIMABLE)))
    .orderBy(
      sql`${global.user.deletionAttemptedAt} ASC NULLS FIRST`,
      global.user.deletionRequestedAt,
    )
    .limit(10);
  for (const request of requests) {
    try {
      await processAccountDeletion(env, request.userId);
    } catch (error) {
      log.error("account-deletion", "cleanup will retry", error, {
        userId: request.userId,
      });
    }
  }
}
