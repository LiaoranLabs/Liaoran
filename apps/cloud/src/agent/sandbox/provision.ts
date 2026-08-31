import { getSandbox, type Sandbox } from "@cloudflare/sandbox";

import type { Sandbox as WorkbenchDO } from "./do";
import type { UserDb } from "../../lib/user-db";
import {
  deleteBackupObjects,
  deleteSandboxRow,
  getSandboxRow,
} from "./registry";

const SANDBOX_SLEEP_AFTER = "10m";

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

export async function destroySandbox(
  env: Pick<Env, "Sandbox">,
  db: UserDb,
  sandboxKey: string,
  opts?: { keepRegistryRow?: boolean },
): Promise<void> {
  try {
    await getProjectSandbox(env, sandboxKey).destroy();
  } catch {}
  if (!opts?.keepRegistryRow) {
    await deleteSandboxRow(db, sandboxKey).catch(() => {});
  }
}

export async function isSandboxRunning(
  env: Pick<Env, "Sandbox">,
  sandboxKey: string,
): Promise<boolean> {
  try {
    const stub = env.Sandbox.getByName(sandboxKey) as unknown as {
      [
        K in keyof Pick<WorkbenchDO, "isContainerRunning">
      ]: () => Promise<boolean>;
    };
    return await stub.isContainerRunning();
  } catch {
    return false;
  }
}

export async function purgeSandbox(
  env: Pick<Env, "Sandbox" | "BACKUP_BUCKET">,
  db: UserDb,
  sandboxKey: string,
): Promise<void> {
  const row = await getSandboxRow(db, sandboxKey).catch(() => null);
  await deleteBackupObjects(env, row?.backupJson ?? null);
  await destroySandbox(env, db, sandboxKey);
}
