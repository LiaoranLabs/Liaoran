import { base64UrlEncodeBytes } from "../lib/base64url";
import { importHmacSha256Key } from "../lib/hmac-key";
import { timingSafeEqual } from "../lib/timing-safe-equal";

export const SHARE_LOCATOR_PATTERN = /^[0-9a-f]{64}$/i;
export const SHARE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const SHARE_SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const DEFAULT_WORKSPACE_FILE_SHARE_LIST_LIMIT = 50;
export const MAX_WORKSPACE_FILE_SHARE_LIST_LIMIT = 100;
export const MAX_WORKSPACE_FILE_SHARE_REVOKE_BATCH = 100;
// Durable Object SQLite accepts at most 100 bound parameters per statement;
// owner_user_id consumes the remaining binding.
const MAX_WORKSPACE_FILE_SHARE_IDS_PER_DELETE = 99;
const MIN_SIGNING_KEY_LENGTH = 32;
const MAX_CREATE_ATTEMPTS = 5;
const encoder = new TextEncoder();

export function workspaceSharePath(
  locator: string,
  id: string,
  secret: string,
): string {
  return `/s/${locator}/${id}/${secret}`;
}

export interface CreateWorkspaceFileShareInput {
  ownerUserId: string;
  path: string;
}

export interface CreatedWorkspaceFileShare {
  id: string;
  secret: string;
  createdAt: string;
}

export interface ListedWorkspaceFileShare {
  id: string;
  path: string;
  createdAt: string;
}

export interface WorkspaceFileShareListCursor {
  createdAt: string;
  id: string;
}

export interface ListWorkspaceFileSharesInput {
  ownerUserId: string;
  limit: number;
  cursor?: WorkspaceFileShareListCursor;
}

export interface ListWorkspaceFileSharesResult {
  shares: ListedWorkspaceFileShare[];
  nextCursor: WorkspaceFileShareListCursor | null;
}

export interface ResolveWorkspaceFileShareInput {
  id: string;
  secret: string;
}

export interface ResolvedWorkspaceFileShare {
  ownerUserId: string;
  path: string;
}

export interface RevokeWorkspaceFileShareInput {
  ownerUserId: string;
  id: string;
}

export interface RevokeWorkspaceFileSharesInput {
  ownerUserId: string;
  path: string;
}

export interface RevokeWorkspaceFileSharesByIdInput {
  ownerUserId: string;
  ids: string[];
}

export interface RevokeWorkspaceFileSharesByIdResult {
  revokedIds: string[];
}

interface WorkspaceFileShareRow extends Record<string, SqlStorageValue> {
  id: string;
  owner_user_id: string;
  path: string;
  secret_verifier: string;
  created_at: string;
}

// The verifier is recomputed on read. A mismatch means the row was signed
// under a different key generation (or was corrupted) and is unusable.
interface WorkspaceFileShareMaterial {
  secret: string;
  verifier: string;
}

interface WorkspaceFileShareSigningEnv {
  WORKSPACE_SHARE_SIGNING_KEY?: string;
  IS_DEV?: string;
  BETTER_AUTH_SECRET?: string;
}

function hexEncode(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

function constantTimeEqual(left: string, right: string): boolean {
  return timingSafeEqual(encoder.encode(left), encoder.encode(right));
}

export function isWorkspaceFileShareListCursor(
  value: unknown,
): value is WorkspaceFileShareListCursor {
  if (!value || typeof value !== "object") return false;
  const cursor = value as Record<string, unknown>;
  if (
    typeof cursor.createdAt !== "string" ||
    typeof cursor.id !== "string" ||
    !SHARE_ID_PATTERN.test(cursor.id)
  ) {
    return false;
  }
  const createdAt = new Date(cursor.createdAt);
  return (
    Number.isFinite(createdAt.getTime()) &&
    createdAt.toISOString() === cursor.createdAt
  );
}

async function shareMac(
  signingKey: string,
  purpose: "secret" | "verifier",
  locator: string,
  id: string,
): Promise<Uint8Array> {
  const key = await importHmacSha256Key(signingKey);
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`workspace-file-share\0${purpose}\0${locator}\0${id}`),
  );
  return new Uint8Array(mac);
}

async function deriveWorkspaceFileShareVerifier(
  signingKey: string,
  locator: string,
  id: string,
): Promise<string> {
  return hexEncode(await shareMac(signingKey, "verifier", locator, id));
}

export async function deriveWorkspaceFileShareSecret(
  signingKey: string,
  locator: string,
  id: string,
): Promise<string> {
  return base64UrlEncodeBytes(
    await shareMac(signingKey, "secret", locator, id),
  );
}

async function deriveWorkspaceFileShareMaterial(
  signingKey: string,
  locator: string,
  id: string,
): Promise<WorkspaceFileShareMaterial> {
  const [secret, verifier] = await Promise.all([
    deriveWorkspaceFileShareSecret(signingKey, locator, id),
    deriveWorkspaceFileShareVerifier(signingKey, locator, id),
  ]);
  return { secret, verifier };
}

export function requireWorkspaceFileShareSigningKey(
  env: WorkspaceFileShareSigningEnv,
): string {
  const configured = env.WORKSPACE_SHARE_SIGNING_KEY;
  const value =
    typeof configured === "string" && configured.length > 0
      ? configured
      : env.IS_DEV === "1"
        ? env.BETTER_AUTH_SECRET
        : null;
  if (!value || value.length < MIN_SIGNING_KEY_LENGTH) {
    throw new Error(
      "WORKSPACE_SHARE_SIGNING_KEY must be configured with at least 32 characters",
    );
  }
  return value;
}

export async function verifyWorkspaceFileShareSecret(
  signingKey: string,
  locator: string,
  id: string,
  secret: string,
): Promise<boolean> {
  if (
    !SHARE_LOCATOR_PATTERN.test(locator) ||
    !SHARE_ID_PATTERN.test(id) ||
    !SHARE_SECRET_PATTERN.test(secret)
  ) {
    return false;
  }
  const expected = await deriveWorkspaceFileShareSecret(
    signingKey,
    locator,
    id,
  );
  return constantTimeEqual(expected, secret);
}

function validateOwnerUserId(ownerUserId: string): void {
  if (
    typeof ownerUserId !== "string" ||
    ownerUserId.length === 0 ||
    ownerUserId.includes("\0")
  ) {
    throw new Error("Invalid workspace file share owner");
  }
}

function validateWorkspaceFileSharePath(path: string): void {
  if (
    typeof path !== "string" ||
    !path.startsWith("/") ||
    path.includes("\0")
  ) {
    throw new Error("Invalid workspace file share");
  }
}

function validateShareInput(input: CreateWorkspaceFileShareInput): void {
  validateOwnerUserId(input.ownerUserId);
  validateWorkspaceFileSharePath(input.path);
}

function shareForPath(
  sql: SqlStorage,
  ownerUserId: string,
  path: string,
): WorkspaceFileShareRow | null {
  return (
    [
      ...sql.exec<WorkspaceFileShareRow>(
        `SELECT id, owner_user_id, path, secret_verifier, created_at
         FROM workspace_file_shares
         WHERE owner_user_id = ? AND path = ?
         LIMIT 1`,
        ownerUserId,
        path,
      ),
    ][0] ?? null
  );
}

function shareById(
  sql: SqlStorage,
  id: string,
): WorkspaceFileShareRow | null {
  return (
    [
      ...sql.exec<WorkspaceFileShareRow>(
        `SELECT id, owner_user_id, path, secret_verifier, created_at
         FROM workspace_file_shares
         WHERE id = ?
         LIMIT 1`,
        id,
      ),
    ][0] ?? null
  );
}

function deleteShareRow(
  sql: SqlStorage,
  ownerUserId: string,
  id: string,
): boolean {
  return (
    sql.exec(
      `DELETE FROM workspace_file_shares
       WHERE id = ? AND owner_user_id = ?`,
      id,
      ownerUserId,
    ).rowsWritten > 0
  );
}

export async function createWorkspaceFileShare(
  sql: SqlStorage,
  signingKey: string,
  locator: string,
  input: CreateWorkspaceFileShareInput,
): Promise<CreatedWorkspaceFileShare> {
  validateShareInput(input);

  for (let attempt = 0; attempt < MAX_CREATE_ATTEMPTS; attempt += 1) {
    const existing = shareForPath(sql, input.ownerUserId, input.path);
    if (existing) {
      const material = await deriveWorkspaceFileShareMaterial(
        signingKey,
        locator,
        existing.id,
      );
      // HMAC derivation yields to the runtime. Only act on the exact row we
      // observed; another request may have revoked and replaced it meanwhile.
      const current = shareForPath(sql, input.ownerUserId, input.path);
      if (!current || current.id !== existing.id) continue;
      if (constantTimeEqual(current.secret_verifier, material.verifier)) {
        return {
          id: current.id,
          secret: material.secret,
          createdAt: current.created_at,
        };
      }
      deleteShareRow(sql, input.ownerUserId, current.id);
      continue;
    }

    const id = crypto.randomUUID();
    const material = await deriveWorkspaceFileShareMaterial(
      signingKey,
      locator,
      id,
    );
    // The derive awaits can interleave with another request in this DO;
    // re-check so a concurrent create surfaces as the existing-share path
    // instead of a unique-index violation.
    if (shareForPath(sql, input.ownerUserId, input.path)) continue;

    const createdAt = new Date().toISOString();
    sql.exec(
      `INSERT INTO workspace_file_shares
        (id, owner_user_id, path, secret_verifier, created_at)
        VALUES (?, ?, ?, ?, ?)`,
      id,
      input.ownerUserId,
      input.path,
      material.verifier,
      createdAt,
    );
    return { id, secret: material.secret, createdAt };
  }

  throw new Error("Could not create a stable workspace file share");
}

export async function getWorkspaceFileShare(
  sql: SqlStorage,
  signingKey: string,
  locator: string,
  input: CreateWorkspaceFileShareInput,
): Promise<CreatedWorkspaceFileShare | null> {
  validateShareInput(input);

  const existing = shareForPath(sql, input.ownerUserId, input.path);
  if (!existing) return null;
  const material = await deriveWorkspaceFileShareMaterial(
    signingKey,
    locator,
    existing.id,
  );
  const current = shareForPath(sql, input.ownerUserId, input.path);
  if (
    !current ||
    current.id !== existing.id ||
    !constantTimeEqual(current.secret_verifier, material.verifier)
  ) {
    return null;
  }
  return {
    id: current.id,
    secret: material.secret,
    createdAt: current.created_at,
  };
}

export async function listWorkspaceFileShares(
  sql: SqlStorage,
  signingKey: string,
  locator: string,
  input: ListWorkspaceFileSharesInput,
): Promise<ListWorkspaceFileSharesResult> {
  validateOwnerUserId(input.ownerUserId);
  if (
    !Number.isSafeInteger(input.limit) ||
    input.limit < 1 ||
    input.limit > MAX_WORKSPACE_FILE_SHARE_LIST_LIMIT
  ) {
    throw new Error("Invalid workspace file share list limit");
  }
  if (input.cursor && !isWorkspaceFileShareListCursor(input.cursor)) {
    throw new Error("Invalid workspace file share list cursor");
  }

  const cursorPredicate = input.cursor
    ? "AND (created_at < ? OR (created_at = ? AND id < ?))"
    : "";
  const cursorBindings = input.cursor
    ? [input.cursor.createdAt, input.cursor.createdAt, input.cursor.id]
    : [];
  const rows = [
    ...sql.exec<WorkspaceFileShareRow>(
      `SELECT id, owner_user_id, path, secret_verifier, created_at
       FROM workspace_file_shares
       WHERE owner_user_id = ?
         ${cursorPredicate}
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
      input.ownerUserId,
      ...cursorBindings,
      input.limit + 1,
    ),
  ];
  const hasMore = rows.length > input.limit;
  const pageRows = rows.slice(0, input.limit);
  const verifiers = await Promise.all(
    pageRows.map((row) =>
      deriveWorkspaceFileShareVerifier(signingKey, locator, row.id),
    ),
  );
  const cursorRow = hasMore ? pageRows.at(-1) : null;
  return {
    shares: pageRows.flatMap((row, index) => {
      const current = shareById(sql, row.id);
      return current?.owner_user_id === input.ownerUserId &&
        constantTimeEqual(current.secret_verifier, verifiers[index]!)
        ? [
            {
              id: current.id,
              path: current.path,
              createdAt: current.created_at,
            },
          ]
        : [];
    }),
    nextCursor: cursorRow
      ? { createdAt: cursorRow.created_at, id: cursorRow.id }
      : null,
  };
}

export async function resolveWorkspaceFileShare(
  sql: SqlStorage,
  signingKey: string,
  locator: string,
  input: ResolveWorkspaceFileShareInput,
): Promise<ResolvedWorkspaceFileShare | null> {
  if (
    !SHARE_ID_PATTERN.test(input.id) ||
    !SHARE_SECRET_PATTERN.test(input.secret)
  ) {
    return null;
  }
  if (!shareById(sql, input.id)) return null;
  const material = await deriveWorkspaceFileShareMaterial(
    signingKey,
    locator,
    input.id,
  );
  const current = shareById(sql, input.id);
  if (!current) return null;
  if (
    !constantTimeEqual(input.secret, material.secret) ||
    !constantTimeEqual(current.secret_verifier, material.verifier)
  ) {
    return null;
  }
  return {
    ownerUserId: current.owner_user_id,
    path: current.path,
  };
}

export function revokeWorkspaceFileShare(
  sql: SqlStorage,
  ownerUserId: string,
  id: string,
): boolean {
  validateOwnerUserId(ownerUserId);
  if (!SHARE_ID_PATTERN.test(id)) return false;
  return deleteShareRow(sql, ownerUserId, id);
}

export function revokeWorkspaceFileShares(
  sql: SqlStorage,
  ownerUserId: string,
  path: string,
): boolean {
  validateOwnerUserId(ownerUserId);
  validateWorkspaceFileSharePath(path);
  return (
    sql.exec(
      `DELETE FROM workspace_file_shares
       WHERE owner_user_id = ? AND path = ?`,
      ownerUserId,
      path,
    ).rowsWritten > 0
  );
}

export function revokeWorkspaceFileSharesById(
  sql: SqlStorage,
  ownerUserId: string,
  ids: string[],
): RevokeWorkspaceFileSharesByIdResult {
  validateOwnerUserId(ownerUserId);
  if (!Array.isArray(ids) || ids.length > MAX_WORKSPACE_FILE_SHARE_REVOKE_BATCH) {
    throw new Error("Invalid workspace file share revoke batch");
  }
  const uniqueIds = [...new Set(ids)];
  if (!uniqueIds.every((id) => SHARE_ID_PATTERN.test(id))) {
    throw new Error("Invalid workspace file share id");
  }
  if (uniqueIds.length === 0) return { revokedIds: [] };

  const revoked = new Set<string>();
  for (
    let offset = 0;
    offset < uniqueIds.length;
    offset += MAX_WORKSPACE_FILE_SHARE_IDS_PER_DELETE
  ) {
    const chunk = uniqueIds.slice(
      offset,
      offset + MAX_WORKSPACE_FILE_SHARE_IDS_PER_DELETE,
    );
    const placeholders = chunk.map(() => "?").join(", ");
    for (const row of sql.exec<{ id: string }>(
      `DELETE FROM workspace_file_shares
       WHERE owner_user_id = ? AND id IN (${placeholders})
       RETURNING id`,
      ownerUserId,
      ...chunk,
    )) {
      revoked.add(row.id);
    }
  }
  return { revokedIds: uniqueIds.filter((id) => revoked.has(id)) };
}
