import { base64UrlEncodeBytes } from "../lib/base64url";
import { importHmacSha256Key } from "../lib/hmac-key";
import { timingSafeEqual } from "../lib/timing-safe-equal";

export const SHARE_LOCATOR_PATTERN = /^[0-9a-f]{64}$/i;
export const SHARE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const SHARE_SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const DEFAULT_WORKSPACE_FILE_SHARE_LIST_LIMIT = 50;
export const MAX_WORKSPACE_FILE_SHARE_LIST_LIMIT = 100;
const MIN_SIGNING_KEY_LENGTH = 32;
const MAX_CREATE_ATTEMPTS = 5;
const encoder = new TextEncoder();

export interface WorkspaceFileVersion {
  size: number;
  updatedAt: number;
  revision: string;
}

export function sameWorkspaceFileVersion(
  a: WorkspaceFileVersion,
  b: WorkspaceFileVersion,
): boolean {
  return (
    a.size === b.size &&
    a.updatedAt === b.updatedAt &&
    a.revision === b.revision
  );
}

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
  fileSize: number;
  fileUpdatedAt: number;
  fileRevision: string;
  replaceActiveShareId?: string;
}

export interface CreatedWorkspaceFileShare {
  id: string;
  secret: string;
  createdAt: string;
}

export interface ListedWorkspaceFileShare {
  id: string;
  path: string;
  fileSize: number;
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

export interface WorkspaceFileShareConflict {
  conflict: true;
  activeShareId: string;
}

export type CreateWorkspaceFileShareResult =
  CreatedWorkspaceFileShare | WorkspaceFileShareConflict;

export interface ResolveWorkspaceFileShareInput {
  id: string;
  secret: string;
}

export interface ResolvedWorkspaceFileShare {
  ownerUserId: string;
  path: string;
  fileSize: number;
  fileUpdatedAt: number;
  fileRevision: string;
}

interface WorkspaceFileShareRow extends Record<string, SqlStorageValue> {
  id: string;
  owner_user_id: string;
  path: string;
  file_size: number;
  file_updated_at: number;
  file_revision: string;
  token_hash: string;
  created_at: string;
}

// The verifier is stored in token_hash at create time and recomputed on
// read; a mismatch means the row was signed under a different key generation
// (legacy scheme or a rotated key) and must be treated as replaceable.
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

function validateShareInput(input: CreateWorkspaceFileShareInput): void {
  if (!input.ownerUserId || !input.path.startsWith("/")) {
    throw new Error("Invalid workspace file share");
  }
  if (!Number.isSafeInteger(input.fileSize) || input.fileSize < 0) {
    throw new Error("Invalid workspace file size");
  }
  if (!Number.isSafeInteger(input.fileUpdatedAt) || input.fileUpdatedAt < 0) {
    throw new Error("Invalid workspace file version");
  }
  if (!SHARE_ID_PATTERN.test(input.fileRevision)) {
    throw new Error("Invalid workspace file revision");
  }
}

function activeShareForPath(
  sql: SqlStorage,
  ownerUserId: string,
  path: string,
): WorkspaceFileShareRow | null {
  return (
    [
      ...sql.exec<WorkspaceFileShareRow>(
        `SELECT id, owner_user_id, path, file_size, file_updated_at,
                file_revision, token_hash, created_at
         FROM workspace_file_shares
         WHERE owner_user_id = ? AND path = ? AND revoked_at IS NULL
         LIMIT 1`,
        ownerUserId,
        path,
      ),
    ][0] ?? null
  );
}

function activeShareById(
  sql: SqlStorage,
  id: string,
): WorkspaceFileShareRow | null {
  return (
    [
      ...sql.exec<WorkspaceFileShareRow>(
        `SELECT id, owner_user_id, path, file_size, file_updated_at,
                file_revision, token_hash, created_at
         FROM workspace_file_shares
         WHERE id = ? AND revoked_at IS NULL
         LIMIT 1`,
        id,
      ),
    ][0] ?? null
  );
}

function sameFile(
  row: WorkspaceFileShareRow,
  input: CreateWorkspaceFileShareInput,
): boolean {
  return (
    row.owner_user_id === input.ownerUserId &&
    row.path === input.path &&
    sameWorkspaceFileVersion(
      {
        size: row.file_size,
        updatedAt: row.file_updated_at,
        revision: row.file_revision,
      },
      {
        size: input.fileSize,
        updatedAt: input.fileUpdatedAt,
        revision: input.fileRevision,
      },
    )
  );
}

function revokeShareRow(
  sql: SqlStorage,
  ownerUserId: string,
  id: string,
): void {
  sql.exec(
    `UPDATE workspace_file_shares
     SET revoked_at = ?
     WHERE id = ? AND owner_user_id = ? AND revoked_at IS NULL`,
    new Date().toISOString(),
    id,
    ownerUserId,
  );
}

export async function createWorkspaceFileShare(
  sql: SqlStorage,
  signingKey: string,
  locator: string,
  input: CreateWorkspaceFileShareInput,
): Promise<CreateWorkspaceFileShareResult> {
  validateShareInput(input);
  let replaceActiveShareId = input.replaceActiveShareId;

  for (let attempt = 0; attempt < MAX_CREATE_ATTEMPTS; attempt += 1) {
    const existing = activeShareForPath(sql, input.ownerUserId, input.path);
    if (existing) {
      if (sameFile(existing, input)) {
        const material = await deriveWorkspaceFileShareMaterial(
          signingKey,
          locator,
          existing.id,
        );
        if (constantTimeEqual(existing.token_hash, material.verifier)) {
          return {
            id: existing.id,
            secret: material.secret,
            createdAt: existing.created_at,
          };
        }
      }
      if (
        replaceActiveShareId &&
        SHARE_ID_PATTERN.test(replaceActiveShareId) &&
        existing.id === replaceActiveShareId
      ) {
        revokeShareRow(sql, input.ownerUserId, existing.id);
        replaceActiveShareId = undefined;
        continue;
      }
      return { conflict: true, activeShareId: existing.id };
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
    if (activeShareForPath(sql, input.ownerUserId, input.path)) continue;

    const createdAt = new Date().toISOString();
    sql.exec(
      `INSERT INTO workspace_file_shares
        (id, owner_user_id, path, file_size, file_updated_at, file_revision, token_hash, created_at, revoked_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      id,
      input.ownerUserId,
      input.path,
      input.fileSize,
      input.fileUpdatedAt,
      input.fileRevision,
      material.verifier,
      createdAt,
    );
    sql.exec(
      `DELETE FROM workspace_file_shares
       WHERE owner_user_id = ? AND path = ? AND revoked_at IS NOT NULL`,
      input.ownerUserId,
      input.path,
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

  const existing = activeShareForPath(sql, input.ownerUserId, input.path);
  if (!existing || !sameFile(existing, input)) return null;
  const material = await deriveWorkspaceFileShareMaterial(
    signingKey,
    locator,
    existing.id,
  );
  if (!constantTimeEqual(existing.token_hash, material.verifier)) return null;
  return {
    id: existing.id,
    secret: material.secret,
    createdAt: existing.created_at,
  };
}

export async function listWorkspaceFileShares(
  sql: SqlStorage,
  signingKey: string,
  locator: string,
  input: ListWorkspaceFileSharesInput,
): Promise<ListWorkspaceFileSharesResult> {
  if (!input.ownerUserId) {
    throw new Error("Invalid workspace file share owner");
  }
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
      `SELECT id, owner_user_id, path, file_size, file_updated_at,
              file_revision, token_hash, created_at
       FROM workspace_file_shares
       WHERE owner_user_id = ? AND revoked_at IS NULL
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
    shares: pageRows.flatMap((row, index) =>
      constantTimeEqual(row.token_hash, verifiers[index]!)
        ? [
            {
              id: row.id,
              path: row.path,
              fileSize: row.file_size,
              createdAt: row.created_at,
            },
          ]
        : [],
    ),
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
  const current = activeShareById(sql, input.id);
  if (!current) return null;
  const material = await deriveWorkspaceFileShareMaterial(
    signingKey,
    locator,
    input.id,
  );
  if (
    !constantTimeEqual(input.secret, material.secret) ||
    !constantTimeEqual(current.token_hash, material.verifier)
  ) {
    return null;
  }
  return {
    ownerUserId: current.owner_user_id,
    path: current.path,
    fileSize: current.file_size,
    fileUpdatedAt: current.file_updated_at,
    fileRevision: current.file_revision,
  };
}

export function revokeWorkspaceFileShare(
  sql: SqlStorage,
  ownerUserId: string,
  id: string,
): void {
  if (!SHARE_ID_PATTERN.test(id)) return;
  revokeShareRow(sql, ownerUserId, id);
}

export function revokeWorkspaceFileShares(
  sql: SqlStorage,
  path: string,
  includeDescendants = false,
): void {
  const revokedAt = new Date().toISOString();
  if (!includeDescendants) {
    sql.exec(
      `UPDATE workspace_file_shares
       SET revoked_at = ?
       WHERE path = ? AND revoked_at IS NULL`,
      revokedAt,
      path,
    );
    return;
  }
  const prefix = path === "/" ? "/" : `${path}/`;
  sql.exec(
    `UPDATE workspace_file_shares
     SET revoked_at = ?
     WHERE revoked_at IS NULL
       AND (path = ? OR substr(path, 1, length(?)) = ?)`,
    revokedAt,
    path,
    prefix,
    prefix,
  );
}
