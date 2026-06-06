import type {
  BillingLimitCode,
  BillingPlanQuota,
} from "@liaoran/shared";

import { BillingConfigError } from "./config";
import {
  resolvePlanQuota,
  resolveUserEntitlement,
  type ResolvedUserEntitlement,
} from "./entitlements";
import { BillingLimitError } from "./errors";

export type WorkspaceQuotaLimitCode = Extract<
  BillingLimitCode,
  "workspace_file_too_large" | "workspace_capacity_exceeded"
>;

export interface WorkspaceQuotaEntry {
  path: string;
  type: "file" | "directory" | "symlink";
  size: number;
}

export interface WorkspaceQuotaTarget {
  stat(path: string): Promise<WorkspaceQuotaEntry | null>;
  lstat(path: string): Promise<WorkspaceQuotaEntry | null>;
  readDir(path: string): Promise<WorkspaceQuotaEntry[]>;
  getWorkspaceInfo(): Promise<{ totalBytes: number }>;
}

export interface WorkspaceWriteQuotaInput {
  incomingBytes: number;
  oldBytes: number;
  totalBytes: number;
  workspaceBytesLimit: number;
  maxFileBytes: number;
  maxIncomingFileBytes?: number;
}

export type WorkspaceWriteQuotaResult =
  | { ok: true; projectedTotalBytes: number }
  | { ok: false; code: WorkspaceQuotaLimitCode };

export interface AssertCanWriteWorkspaceFileInput {
  env: Pick<Env, "liaoran_control" | "BILLING_PLAN_QUOTAS_JSON">;
  userId: string;
  workspace: Pick<WorkspaceQuotaTarget, "stat" | "getWorkspaceInfo">;
  path: string;
  incomingBytes: number;
  oldBytesOverride?: number;
  maxIncomingFileBytes?: number;
  now?: Date;
}

export interface WorkspaceWriteQuotaContext {
  entitlement: ResolvedUserEntitlement;
  quota: BillingPlanQuota;
  oldBytes: number;
  totalBytes: number;
  projectedTotalBytes: number;
}

export interface MeasureWorkspaceCopyQuotaInput {
  workspace: Pick<WorkspaceQuotaTarget, "stat" | "lstat" | "readDir">;
  sourcePath: string;
  destinationPath: string;
}

export interface WorkspaceCopyQuotaMeasurement {
  sourceBytes: number;
  maxIncomingFileBytes: number;
  overwrittenBytes: number;
  incomingBytes: number;
  oldBytes: number;
}

function assertNonNegativeSafeInteger(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new BillingConfigError(
      `Workspace quota ${field} must be a nonnegative safe integer`,
    );
  }
  return value;
}

function normalizeQuotaInput(
  input: WorkspaceWriteQuotaInput,
): WorkspaceWriteQuotaInput {
  return {
    incomingBytes: assertNonNegativeSafeInteger(
      input.incomingBytes,
      "incomingBytes",
    ),
    oldBytes: assertNonNegativeSafeInteger(input.oldBytes, "oldBytes"),
    totalBytes: assertNonNegativeSafeInteger(
      input.totalBytes,
      "totalBytes",
    ),
    workspaceBytesLimit: assertNonNegativeSafeInteger(
      input.workspaceBytesLimit,
      "workspaceBytesLimit",
    ),
    maxFileBytes: assertNonNegativeSafeInteger(
      input.maxFileBytes,
      "maxFileBytes",
    ),
    maxIncomingFileBytes:
      input.maxIncomingFileBytes == null
        ? undefined
        : assertNonNegativeSafeInteger(
            input.maxIncomingFileBytes,
            "maxIncomingFileBytes",
          ),
  };
}

export function evaluateWorkspaceWriteQuota(
  rawInput: WorkspaceWriteQuotaInput,
): WorkspaceWriteQuotaResult {
  const input = normalizeQuotaInput(rawInput);
  const maxIncomingFileBytes =
    input.maxIncomingFileBytes ?? input.incomingBytes;
  if (maxIncomingFileBytes > input.maxFileBytes) {
    return { ok: false, code: "workspace_file_too_large" };
  }

  const projectedTotalBytes =
    input.totalBytes - input.oldBytes + input.incomingBytes;
  assertNonNegativeSafeInteger(projectedTotalBytes, "projectedTotalBytes");

  if (projectedTotalBytes > input.workspaceBytesLimit) {
    return { ok: false, code: "workspace_capacity_exceeded" };
  }

  return { ok: true, projectedTotalBytes };
}

function errorDetails(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    return {
      errorName: error.name,
      message: error.message,
    };
  }

  return { message: String(error) };
}

function entitlementFailureCode(error: unknown): BillingLimitCode {
  if (
    error instanceof BillingConfigError &&
    !/unavailable/i.test(error.message)
  ) {
    return "billing_config_invalid";
  }

  return "billing_entitlement_unavailable";
}

function quotaFailureMessage(code: WorkspaceQuotaLimitCode): string {
  switch (code) {
    case "workspace_file_too_large":
      return "Workspace file size quota exceeded";
    case "workspace_capacity_exceeded":
      return "Workspace storage quota exceeded";
  }
}

async function readExistingFileBytes(
  workspace: Pick<WorkspaceQuotaTarget, "stat">,
  path: string,
): Promise<number> {
  const stat = await workspace.stat(path);
  if (!stat || stat.type !== "file") return 0;
  return assertNonNegativeSafeInteger(stat.size, "oldBytes");
}

async function readWorkspaceTotalBytes(
  workspace: Pick<WorkspaceQuotaTarget, "getWorkspaceInfo">,
): Promise<number> {
  const info = await workspace.getWorkspaceInfo();
  return assertNonNegativeSafeInteger(info.totalBytes, "totalBytes");
}

export async function assertCanWriteWorkspaceFile(
  input: AssertCanWriteWorkspaceFileInput,
): Promise<WorkspaceWriteQuotaContext> {
  const incomingBytes = assertNonNegativeSafeInteger(
    input.incomingBytes,
    "incomingBytes",
  );

  let entitlement: ResolvedUserEntitlement;
  try {
    entitlement = await resolveUserEntitlement(
      input.env.liaoran_control,
      input.userId,
      input.now,
    );
  } catch (error) {
    const code = entitlementFailureCode(error);
    throw new BillingLimitError(
      code,
      code === "billing_config_invalid"
        ? "Billing entitlement configuration is invalid"
        : "Billing entitlement is unavailable",
      {
        userId: input.userId,
        ...errorDetails(error),
      },
    );
  }

  let quota: BillingPlanQuota;
  try {
    quota = resolvePlanQuota(input.env, entitlement);
  } catch (error) {
    throw new BillingLimitError(
      "billing_config_invalid",
      "Billing quota configuration is invalid",
      {
        userId: input.userId,
        plan: entitlement.plan,
        ...errorDetails(error),
      },
    );
  }

  let oldBytes: number;
  let totalBytes: number;
  try {
    const oldBytesPromise =
      input.oldBytesOverride == null
        ? readExistingFileBytes(input.workspace, input.path)
        : Promise.resolve(
            assertNonNegativeSafeInteger(
              input.oldBytesOverride,
              "oldBytes",
            ),
          );
    [oldBytes, totalBytes] = await Promise.all([
      oldBytesPromise,
      readWorkspaceTotalBytes(input.workspace),
    ]);
  } catch (error) {
    throw new BillingLimitError(
      "billing_entitlement_unavailable",
      "Workspace quota metadata is unavailable",
      {
        userId: input.userId,
        path: input.path,
        ...errorDetails(error),
      },
    );
  }

  let result: WorkspaceWriteQuotaResult;
  try {
    result = evaluateWorkspaceWriteQuota({
      incomingBytes,
      oldBytes,
      totalBytes,
      workspaceBytesLimit: quota.workspaceBytes,
      maxFileBytes: quota.maxFileBytes,
      maxIncomingFileBytes: input.maxIncomingFileBytes,
    });
  } catch (error) {
    if (!(error instanceof BillingConfigError)) throw error;
    throw new BillingLimitError(
      "billing_entitlement_unavailable",
      "Workspace quota metadata is unavailable",
      {
        userId: input.userId,
        path: input.path,
        incomingBytes,
        oldBytes,
        totalBytes,
        workspaceBytesLimit: quota.workspaceBytes,
        maxFileBytes: quota.maxFileBytes,
        ...errorDetails(error),
      },
    );
  }

  if (
    !result.ok &&
    result.code === "workspace_capacity_exceeded" &&
    incomingBytes <= oldBytes
  ) {
    return {
      entitlement,
      quota,
      oldBytes,
      totalBytes,
      projectedTotalBytes: totalBytes - oldBytes + incomingBytes,
    };
  }

  if (!result.ok) {
    throw new BillingLimitError(result.code, quotaFailureMessage(result.code), {
      userId: input.userId,
      plan: entitlement.plan,
      path: input.path,
      incomingBytes,
      oldBytes,
      totalBytes,
      workspaceBytesLimit: quota.workspaceBytes,
      maxFileBytes: quota.maxFileBytes,
    });
  }

  return {
    entitlement,
    quota,
    oldBytes,
    totalBytes,
    projectedTotalBytes: result.projectedTotalBytes,
  };
}

function normalizePath(path: string): string {
  if (path === "/") return path;
  return path.replace(/\/+$/, "");
}

function joinPath(base: string, child: string): string {
  const normalizedBase = normalizePath(base);
  const normalizedChild = child.replace(/^\/+/, "");
  if (!normalizedChild) return normalizedBase;
  return normalizedBase === "/"
    ? `/${normalizedChild}`
    : `${normalizedBase}/${normalizedChild}`;
}

function relativePath(root: string, child: string): string {
  const normalizedRoot = normalizePath(root);
  const normalizedChild = normalizePath(child);
  if (normalizedRoot === "/") return normalizedChild.replace(/^\/+/, "");
  if (normalizedChild === normalizedRoot) return "";
  return normalizedChild.slice(normalizedRoot.length + 1);
}

async function measureDirectoryFileBytes(
  workspace: Pick<WorkspaceQuotaTarget, "readDir">,
  path: string,
): Promise<{ totalBytes: number; maxFileBytes: number }> {
  let total = 0;
  let maxFileBytes = 0;
  const entries = await workspace.readDir(path);

  for (const entry of entries) {
    if (entry.type === "directory") {
      const child = await measureDirectoryFileBytes(workspace, entry.path);
      total += child.totalBytes;
      maxFileBytes = Math.max(maxFileBytes, child.maxFileBytes);
      continue;
    }
    if (entry.type === "file") {
      const size = assertNonNegativeSafeInteger(entry.size, "sourceBytes");
      total += size;
      maxFileBytes = Math.max(maxFileBytes, size);
    }
  }

  return {
    totalBytes: assertNonNegativeSafeInteger(total, "sourceBytes"),
    maxFileBytes: assertNonNegativeSafeInteger(
      maxFileBytes,
      "maxIncomingFileBytes",
    ),
  };
}

async function collectDirectoryFilePaths(
  workspace: Pick<WorkspaceQuotaTarget, "readDir">,
  path: string,
): Promise<string[]> {
  const out: string[] = [];
  const entries = await workspace.readDir(path);

  for (const entry of entries) {
    if (entry.type === "directory") {
      out.push(...(await collectDirectoryFilePaths(workspace, entry.path)));
    } else if (entry.type === "file") {
      out.push(entry.path);
    }
  }

  return out;
}

async function overwrittenFileBytes(
  workspace: Pick<WorkspaceQuotaTarget, "stat">,
  path: string,
): Promise<number> {
  const stat = await workspace.stat(path);
  if (!stat || stat.type !== "file") return 0;
  return assertNonNegativeSafeInteger(stat.size, "overwrittenBytes");
}

export async function measureWorkspaceCopyQuota(
  input: MeasureWorkspaceCopyQuotaInput,
): Promise<WorkspaceCopyQuotaMeasurement> {
  const sourcePath = normalizePath(input.sourcePath);
  const destinationPath = normalizePath(input.destinationPath);
  const sourceStat = await input.workspace.lstat(sourcePath);
  if (!sourceStat) {
    throw new Error(`Workspace copy source does not exist: ${sourcePath}`);
  }

  let sourceBytes: number;
  let maxIncomingFileBytes: number;
  let overwrittenBytes = 0;

  if (sourceStat.type === "file") {
    sourceBytes = assertNonNegativeSafeInteger(
      sourceStat.size,
      "sourceBytes",
    );
    maxIncomingFileBytes = sourceBytes;
    overwrittenBytes = await overwrittenFileBytes(
      input.workspace,
      destinationPath,
    );
  } else if (sourceStat.type === "directory") {
    const source = await measureDirectoryFileBytes(
      input.workspace,
      sourcePath,
    );
    sourceBytes = source.totalBytes;
    maxIncomingFileBytes = source.maxFileBytes;
    const sourceFiles = await collectDirectoryFilePaths(
      input.workspace,
      sourcePath,
    );

    for (const sourceFile of sourceFiles) {
      const targetPath = joinPath(
        destinationPath,
        relativePath(sourcePath, sourceFile),
      );
      overwrittenBytes += await overwrittenFileBytes(
        input.workspace,
        targetPath,
      );
    }
  } else {
    sourceBytes = 0;
    maxIncomingFileBytes = 0;
  }

  return {
    sourceBytes,
    maxIncomingFileBytes,
    overwrittenBytes,
    incomingBytes: sourceBytes,
    oldBytes: overwrittenBytes,
  };
}
