const SHARE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHARE_SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const encoder = new TextEncoder();

export interface CreateWorkspaceFileShareInput {
  ownerUserId: string;
  path: string;
  fileSize: number;
  fileUpdatedAt: number;
  fileRevision: string;
}

export interface CreatedWorkspaceFileShare {
  id: string;
  secret: string;
  createdAt: string;
}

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
  owner_user_id: string;
  path: string;
  file_size: number;
  file_updated_at: number;
  file_revision: string;
  token_hash: string;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function randomSecret(): string {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(32)));
}

async function hashSecret(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(secret));
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function sameHash(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

export async function createWorkspaceFileShare(
  sql: SqlStorage,
  input: CreateWorkspaceFileShareInput,
): Promise<CreatedWorkspaceFileShare> {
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
  const id = crypto.randomUUID();
  const secret = randomSecret();
  const createdAt = new Date().toISOString();
  const tokenHash = await hashSecret(secret);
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
    tokenHash,
    createdAt,
  );
  return { id, secret, createdAt };
}

export async function resolveWorkspaceFileShare(
  sql: SqlStorage,
  input: ResolveWorkspaceFileShareInput,
): Promise<ResolvedWorkspaceFileShare | null> {
  if (
    !SHARE_ID_PATTERN.test(input.id) ||
    !SHARE_SECRET_PATTERN.test(input.secret)
  ) {
    return null;
  }
  const row = [
    ...sql.exec<WorkspaceFileShareRow>(
      `SELECT owner_user_id, path, file_size, file_updated_at, file_revision, token_hash
       FROM workspace_file_shares
       WHERE id = ? AND revoked_at IS NULL
       LIMIT 1`,
      input.id,
    ),
  ][0];
  if (!row) return null;
  const tokenHash = await hashSecret(input.secret);
  if (!sameHash(row.token_hash, tokenHash)) return null;
  return {
    ownerUserId: row.owner_user_id,
    path: row.path,
    fileSize: row.file_size,
    fileUpdatedAt: row.file_updated_at,
    fileRevision: row.file_revision,
  };
}

export function revokeWorkspaceFileShare(
  sql: SqlStorage,
  ownerUserId: string,
  id: string,
): void {
  if (!SHARE_ID_PATTERN.test(id)) return;
  sql.exec(
    `UPDATE workspace_file_shares
     SET revoked_at = ?
     WHERE id = ? AND owner_user_id = ? AND revoked_at IS NULL`,
    new Date().toISOString(),
    id,
    ownerUserId,
  );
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
       AND (path = ? OR substr(path, 1, ?) = ?)`,
    revokedAt,
    path,
    prefix.length,
    prefix,
  );
}
