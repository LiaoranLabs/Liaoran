import { ApiError } from "../http/errors.ts";
import type { HttpClient } from "../http/types.ts";
import { createSyncStatusStore } from "../offline/sync-status.ts";
import type {
  SyncStatusSnapshot,
  SyncStatusStore,
} from "../offline/sync-status.ts";
import {
  buildClientSyncOp,
  GENESIS_SYNC_HASH,
  normalizeClientSyncOp,
  SYNC_UPGRADE_REQUIRED_STATUS,
  SyncBootstrapResponseSchema,
  SyncPullResponseSchema,
  verifySequencedSyncOp,
  type ClientSyncOp,
  type SequencedSyncOp,
  type SyncBootstrapReadyResponse,
  type SyncHash,
  type SyncPullResponse,
  type SyncPushResponse,
  type SqlStatementSyncPayload,
} from "../sync/oplog.ts";
import { canonicalizeInsertStatement } from "./sql.ts";
import type { LocalDb } from "./types.ts";

export interface LocalFirstSyncRuntime {
  status: SyncStatusStore;
  pull(options?: {
    since?: number;
    skipAppliedOpIds?: readonly string[];
  }): Promise<void>;
  enqueueStatements(statements: SqlStatementSyncPayload[]): Promise<void>;
  requestDrain(): void;
  drain(): Promise<void>;
  reconcile(options?: { remoteHead?: number }): void;
  notifyWsConnected(): void;
  start(): Promise<void>;
  stop(): void;
  clear(): Promise<void>;
  subscribeRefetch(refetch: () => void | Promise<void>): () => void;
}

export interface LocalFirstSyncRuntimeDeps {
  api: HttpClient;
  db: LocalDb;
  clientId: string;
  now?: () => number;
  generateOpId?: () => string;
}

const MAX_BOOTSTRAP_RETRY_AFTER_MS = 5_000;
type SyncStatusUpdate = Partial<Omit<SyncStatusSnapshot, "failedOps">>;

function defaultOpId(): string {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } })
    .crypto;
  if (cryptoApi?.randomUUID) return cryptoApi.randomUUID();
  return `op-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function isoNow(now: () => number): string {
  return new Date(now()).toISOString();
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function missingSyncOpError(expectedSeq: number, head: number): Error {
  return new Error(`Sync pull missing sync op ${expectedSeq} before head ${head}`);
}

function remoteHeadBehindLocalError(since: number, head: number): Error {
  return new Error(
    `Sync pull remote head ${head} is behind local cursor ${since}`,
  );
}

function remoteHeadHashMismatchError(
  head: number,
  localHeadHash: SyncHash,
  remoteHeadHash: SyncHash,
): Error {
  return new Error(
    `Sync pull head hash mismatch for seq ${head}: expected ${localHeadHash}, received ${remoteHeadHash}`,
  );
}

function expectedParentHashForPull(
  since: number,
  db: LocalDb,
): SyncHash {
  if (since === 0) return GENESIS_SYNC_HASH;
  if (since === db.getWatermark()) return db.getHeadHash();
  throw new Error(
    `Cannot verify sync pull from seq ${since}; local cursor is ${db.getWatermark()}`,
  );
}

function isUpgradeRequiredError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === SYNC_UPGRADE_REQUIRED_STATUS
  );
}

function dumpApiPath(url: string): string {
  const parsed = new URL(url, "https://local.liaoran");
  const path = parsed.pathname.startsWith("/api/")
    ? parsed.pathname.slice(4)
    : parsed.pathname;
  return `${path}${parsed.search}`;
}

export function createLocalFirstSyncRuntime({
  api,
  db,
  clientId,
  now = () => Date.now(),
  generateOpId = defaultOpId,
}: LocalFirstSyncRuntimeDeps): LocalFirstSyncRuntime {
  const status = createSyncStatusStore();
  const refetchers = new Set<() => void | Promise<void>>();
  let draining: Promise<void> | null = null;
  let remoteSync: Promise<void> | null = null;
  let started = false;
  let bootstrapRetry: ReturnType<typeof setTimeout> | null = null;
  let syncAttemptSeq = 0;
  let latestSuccessfulAttemptSeq = 0;
  const verifiedEmptyLocalBootstrapKeys = new Set<string>();

  const emitRefetch = (): void => {
    for (const refetch of refetchers) {
      void Promise.resolve(refetch()).catch(() => undefined);
    }
  };

  const applyRemoteOps = async ({
    since,
    parentHash,
    ops,
    head,
    headHash,
    skipAppliedOpIds = new Set<string>(),
  }: {
    since: number;
    parentHash: SyncHash;
    ops: SequencedSyncOp[];
    head: number;
    headHash: SyncHash;
    skipAppliedOpIds?: ReadonlySet<string>;
  }): Promise<void> => {
    let appliedThrough = since;
    let expectedParentHash = parentHash;
    const sortedOps = [...ops].sort((a, b) => a.seq - b.seq);
    for (const op of sortedOps) {
      if (op.seq <= appliedThrough) continue;
      const expectedSeq = appliedThrough + 1;
      if (op.seq !== expectedSeq) break;
      await verifySequencedSyncOp(op, expectedParentHash);
      if (!skipAppliedOpIds.has(op.opId)) {
        await db.applySequencedOp(op);
      }
      appliedThrough = op.seq;
      expectedParentHash = op.hash;
      await db.setSyncCursor(appliedThrough, expectedParentHash);
    }
    if (head > appliedThrough) {
      throw missingSyncOpError(appliedThrough + 1, head);
    }
    if (expectedParentHash !== headHash) {
      throw remoteHeadHashMismatchError(head, expectedParentHash, headHash);
    }
    await db.setSyncCursor(appliedThrough, expectedParentHash);
  };

  const scheduleBootstrapRetry = (retryAfterMs = 1_000): void => {
    if (bootstrapRetry) return;
    bootstrapRetry = setTimeout(() => {
      bootstrapRetry = null;
      void syncFromRemote().catch(() => undefined);
    }, Math.min(retryAfterMs, MAX_BOOTSTRAP_RETRY_AFTER_MS));
  };

  const clearBootstrapRetry = (): void => {
    if (!bootstrapRetry) return;
    clearTimeout(bootstrapRetry);
    bootstrapRetry = null;
  };

  const beginSyncAttempt = (): number => {
    syncAttemptSeq += 1;
    return syncAttemptSeq;
  };

  const markSyncSuccess = (
    attemptSeq: number,
    partial?: SyncStatusUpdate,
  ): void => {
    latestSuccessfulAttemptSeq = Math.max(
      latestSuccessfulAttemptSeq,
      attemptSeq,
    );
    status.update({
      isOnline: true,
      isSyncing: false,
      ...(partial ?? {}),
    });
  };

  const markSyncFailure = (
    attemptSeq: number,
    error?: unknown,
    partial?: SyncStatusUpdate,
  ): void => {
    status.update({
      ...(latestSuccessfulAttemptSeq > attemptSeq ? {} : { isOnline: false }),
      isSyncing: false,
      // A 426 means this build's schema is too old for the server — no retry
      // can succeed until the app itself is updated, so latch upgradeRequired
      // (the isUpgradeBlocked gates stop further attempts; a restart
      // re-probes the server) and keep isOnline true: the server IS
      // reachable, "offline" would mislead.
      ...(isUpgradeRequiredError(error)
        ? { upgradeRequired: true, isOnline: true }
        : {}),
      ...(partial ?? {}),
    });
  };

  const isUpgradeBlocked = (): boolean =>
    status.getSnapshot().upgradeRequired;

  const canBootstrap = (force: boolean): boolean =>
    !!api.getText &&
    db.getPendingOps().length === 0 &&
    (force || db.getWatermark() === 0);

  const assertCanImportDump = (skipAppliedOpIds: ReadonlySet<string>): void => {
    if (!api.getText) {
      throw new Error("Sync pull returned a dump but this client cannot download it");
    }
    const unprotectedPending = db
      .getPendingOps()
      .filter((op) => !skipAppliedOpIds.has(op.opId));
    if (unprotectedPending.length > 0) {
      throw new Error(
        `Sync pull returned a dump while ${unprotectedPending.length} local ops are still pending`,
      );
    }
  };

  const importReadyBootstrap = async (
    body: SyncBootstrapReadyResponse,
    skipAppliedOpIds = new Set<string>(),
  ): Promise<void> => {
    assertCanImportDump(skipAppliedOpIds);
    const dump = await api.getText!(dumpApiPath(body.baseline.dump.url));
    await db.importSqlDump(dump, {
      watermark: body.baseline.seq,
      headHash: body.baseline.headHash,
      schemaVersion: body.baseline.schemaVersion,
    });
    await applyRemoteOps({
      since: body.baseline.seq,
      parentHash: body.baseline.headHash,
      ops: body.ops,
      head: body.head,
      headHash: body.headHash,
      skipAppliedOpIds,
    });
  };

  const needsBootstrapForEmptyLocalData = (
    hasExplicitSince: boolean,
    since: number,
    body: SyncPullResponse,
  ): string | null => {
    if (hasExplicitSince || since <= 0 || db.hasSyncedData()) return null;
    if (body.head !== since || body.ops.length > 0) return null;
    const key = `${body.head}:${body.headHash}`;
    return verifiedEmptyLocalBootstrapKeys.has(key) ? null : key;
  };

  const bootstrapFromRemote = async (attemptSeq: number): Promise<boolean> => {
    status.update({ isSyncing: true });
    try {
      const body = SyncBootstrapResponseSchema.parse(
        await api.get(
          `/sync/bootstrap?schemaVersion=${encodeURIComponent(db.getSchemaVersion())}`,
        ),
      );
      if (body.status === "pending") {
        markSyncSuccess(attemptSeq);
        scheduleBootstrapRetry(body.retryAfterMs);
        return true;
      }

      clearBootstrapRetry();
      await importReadyBootstrap(body);
      markSyncSuccess(attemptSeq, {
        lastSyncedAt: now(),
      });
      emitRefetch();
      return true;
    } catch (error) {
      markSyncFailure(attemptSeq, error);
      throw error;
    }
  };

  const bootstrapIfNeeded = async (): Promise<boolean> => {
    if (!canBootstrap(false)) {
      return false;
    }

    return bootstrapFromRemote(beginSyncAttempt());
  };

  const recoverWithBootstrap = async (attemptSeq: number): Promise<boolean> => {
    if (!canBootstrap(true)) return false;
    return bootstrapFromRemote(attemptSeq);
  };

  const runSyncFromRemote = async (): Promise<void> => {
    if (isUpgradeBlocked()) return;
    if (await bootstrapIfNeeded()) return;
    await pull();
  };

  const syncFromRemote = async (): Promise<void> => {
    if (remoteSync) return remoteSync;
    remoteSync = runSyncFromRemote().finally(() => {
      remoteSync = null;
    });
    return remoteSync;
  };

  const pull = async (options?: {
    since?: number;
    skipAppliedOpIds?: readonly string[];
  }): Promise<void> => {
    if (isUpgradeBlocked()) return;
    const requestWatermark = db.getWatermark();
    const hasExplicitSince = options?.since !== undefined;
    const since = options?.since ?? requestWatermark;
    const skipAppliedOpIds = new Set(options?.skipAppliedOpIds ?? []);
    const attemptSeq = beginSyncAttempt();
    status.update({ isSyncing: true });
    try {
      const body = SyncPullResponseSchema.parse(
        await api.get<SyncPullResponse>(
          `/sync/pull?since=${since}&schemaVersion=${encodeURIComponent(db.getSchemaVersion())}`,
        ),
      );
      if (!hasExplicitSince && db.getWatermark() !== since) {
        markSyncSuccess(attemptSeq, { lastSyncedAt: now() });
        return;
      }
      if (body.head < since) {
        if (!hasExplicitSince && (await recoverWithBootstrap(attemptSeq))) {
          return;
        }
        throw remoteHeadBehindLocalError(since, body.head);
      }
      if ("status" in body && body.status === "ready") {
        await importReadyBootstrap(body, skipAppliedOpIds);
        markSyncSuccess(attemptSeq, {
          lastSyncedAt: now(),
        });
        emitRefetch();
        return;
      }
      const emptyLocalBootstrapKey = needsBootstrapForEmptyLocalData(
        hasExplicitSince,
        since,
        body,
      );
      if (emptyLocalBootstrapKey) {
        const revisionBeforeBootstrap = db.getRevision();
        if (await recoverWithBootstrap(attemptSeq)) {
          if (db.getRevision() !== revisionBeforeBootstrap) {
            verifiedEmptyLocalBootstrapKeys.add(emptyLocalBootstrapKey);
          }
          return;
        }
      }
      try {
        await applyRemoteOps({
          since,
          parentHash: expectedParentHashForPull(since, db),
          ops: body.ops,
          head: body.head,
          headHash: body.headHash,
          skipAppliedOpIds,
        });
      } catch (error) {
        if (!hasExplicitSince && (await recoverWithBootstrap(attemptSeq))) {
          return;
        }
        throw error;
      }
      markSyncSuccess(attemptSeq, {
        lastSyncedAt: now(),
      });
      emitRefetch();
    } catch (error) {
      markSyncFailure(attemptSeq, error);
      throw error;
    }
  };

  const drain = async (): Promise<void> => {
    if (draining) return draining;
    draining = (async () => {
      const attemptSeq = beginSyncAttempt();
      try {
        while (true) {
          const pending = db.getPendingOps();
          status.update({ pendingCount: pending.length });
          if (isUpgradeBlocked()) return;
          if (pending.length === 0) {
            if (!status.getSnapshot().isOnline) {
              await syncFromRemote();
            }
            return;
          }
          status.update({ isSyncing: true });
          const ops = await Promise.all(
            pending.map((op) => normalizeClientSyncOp(op)),
          );

          const body = await api.post<SyncPushResponse>("/sync/push", {
            ops,
            schemaVersion: db.getSchemaVersion(),
          });
          const ackedIds = body.results.map((result) => result.op.opId);
          await pull({ skipAppliedOpIds: ackedIds });
          await db.removePendingOps(ackedIds);
          markSyncSuccess(attemptSeq, {
            pendingCount: db.getPendingOps().length,
            lastSyncedAt: now(),
          });
        }
      } catch (error) {
        markSyncFailure(attemptSeq, error, {
          pendingCount: db.getPendingOps().length,
        });
      }
    })().finally(() => {
      draining = null;
    });
    return draining;
  };

  const requestDrain = (): void => {
    void drain();
  };

  return {
    status,
    pull,
    async enqueueStatements(statements) {
      const createdAt = isoNow(now);
      const op: ClientSyncOp = await buildClientSyncOp({
        opId: generateOpId(),
        clientId,
        entity: "sql",
        entityId: "user-db",
        kind: "exec",
        payload: { statements },
        createdAt,
      });
      // The queued payload carries plain INSERTs; upsert semantics are
      // applied silently at each execution boundary. The cloud does the
      // same on ingest, so replays stay idempotent on every replica.
      try {
        await db.execute(statements.map(canonicalizeInsertStatement));
        await db.addPendingOp(op);
      } catch (error) {
        status.recordFailedOp(op, errorMessage(error), now());
        throw error;
      }
      status.update({ pendingCount: db.getPendingOps().length });
      emitRefetch();
      await drain();
    },
    requestDrain,
    drain,
    reconcile(options) {
      if (draining || db.getPendingOps().length > 0) {
        requestDrain();
        return;
      }
      if (
        options?.remoteHead !== undefined &&
        db.getWatermark() >= options.remoteHead
      ) {
        return;
      }
      void syncFromRemote().catch(() => undefined);
      requestDrain();
    },
    notifyWsConnected() {
      status.update({ isOnline: true });
      void syncFromRemote().catch(() => undefined);
      requestDrain();
    },
    async start() {
      if (started) return;
      started = true;
      await db.restore();
      status.update({ pendingCount: db.getPendingOps().length });
      await syncFromRemote().catch(() => undefined);
      requestDrain();
    },
    stop() {
      started = false;
      clearBootstrapRetry();
      status.update({ isSyncing: false });
    },
    async clear() {
      clearBootstrapRetry();
      await db.clear();
      status.update({ pendingCount: 0, lastSyncedAt: null });
      emitRefetch();
    },
    subscribeRefetch(refetch) {
      refetchers.add(refetch);
      return () => refetchers.delete(refetch);
    },
  };
}
