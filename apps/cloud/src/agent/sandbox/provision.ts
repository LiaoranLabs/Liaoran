/** Sandbox Task Workbench provisioning policy. */
import { getSandbox, type Sandbox } from "@cloudflare/sandbox";
// Type-only — compile-time check that the probe method still exists
// on the DO subclass; erased at runtime.
import type { Sandbox as WorkbenchDO } from "./do";
import type { UserDb } from "../../lib/user-db";
import {
  deleteBackupObjects,
  deleteSandboxRow,
  getSandboxRow,
} from "./registry";

const SANDBOX_SLEEP_AFTER = "10m";

/**
 * THE keying policy: one workbench per project (user decision
 * 2026-07-05). The userId component is mandatory — projectIds live in
 * per-user DBs while the sandbox namespace is global. There is NO
 * general/projectless workbench (dropped 2026-07-06): sandboxes are
 * started manually per project, and projectless runs get a blocked
 * exec stub. Legacy general rows stay reachable via their STORED key
 * (by-key addressing never recomputes it).
 *
 * The key is a truncated SHA-256 of `proj:<userId>:<projectId>`: the
 * SDK caps sandbox ids at 63 chars, and the raw concatenation (32-char
 * userId + 36-char project UUID) blows past it. This key is the
 * cross-USER isolation boundary, so the digest must stay
 * cryptographic — 224 bits of it makes collisions a non-concern.
 * Human-readable attribution lives on the registry row (project_id;
 * the owner is the user DB the row lives in), not in the key.
 */
export async function sandboxKeyForProject(
  userId: string,
  projectId: string,
): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`proj:${userId}:${projectId}`),
  );
  const hex = [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `wb-${hex.slice(0, 56)}`;
}

export function getProjectSandbox(
  env: Pick<Env, "Sandbox">,
  sandboxKey: string,
): Sandbox {
  return getSandbox(env.Sandbox, sandboxKey, {
    sleepAfter: SANDBOX_SLEEP_AFTER,
  });
}

/** Best-effort destroy; never throws (GC/stop callers).
 * `keepRegistryRow` is the manual-Stop path: the row (with its
 * snapshot handle) stays so the next touch restores the workspace. */
export async function destroySandbox(
  env: Pick<Env, "Sandbox">,
  db: UserDb,
  sandboxKey: string,
  opts?: { keepRegistryRow?: boolean },
): Promise<void> {
  try {
    await getProjectSandbox(env, sandboxKey).destroy();
  } catch {
    // Container may never have started — the registry row is the
    // authority we actually need to clear.
  }
  if (!opts?.keepRegistryRow) {
    await deleteSandboxRow(db, sandboxKey).catch(() => {});
  }
}

/**
 * Live container-state probe for status endpoints. Goes through the
 * RAW namespace stub (not getSandbox's wrapper) to reach the subclass
 * RPC in worker.ts; only the DO isolate wakes, never the container —
 * so the 10s status poll can't retrigger provisioning.
 */
export async function isSandboxRunning(
  env: Pick<Env, "Sandbox">,
  sandboxKey: string,
): Promise<boolean> {
  try {
    // Keys are wb-<hex> (see sandboxKeyForProject) — already within
    // the SDK's sanitized charset, so getByName hits the same DO that
    // getSandbox(env.Sandbox, key) addresses.
    const stub = env.Sandbox.getByName(sandboxKey) as unknown as {
      [K in keyof Pick<WorkbenchDO, "isContainerRunning">]: () => Promise<boolean>;
    };
    return await stub.isContainerRunning();
  } catch {
    return false;
  }
}

/** Full cleanup (user/admin "delete this workbench"): container +
 * registry row + the snapshot's R2 objects. Unlike Stop, nothing is
 * restorable afterwards. Best-effort on every leg. */
export async function purgeSandbox(
  env: Pick<Env, "Sandbox" | "BACKUP_BUCKET">,
  db: UserDb,
  sandboxKey: string,
): Promise<void> {
  const row = await getSandboxRow(db, sandboxKey).catch(() => null);
  await deleteBackupObjects(env, row?.backupJson ?? null);
  await destroySandbox(env, db, sandboxKey);
}
