import { ApiError } from "../http/errors.ts";
import type { HttpClient } from "../http/types.ts";
import { createSyncStatusStore } from "../offline/sync-status.ts";
import type {
  SyncStatusSnapshot,
  SyncStatusStore,
} from "../offline/sync-status.ts";
import {
  EntityPullResponseSchema,
  EntityPushResponseSchema,
  SYNC_UPGRADE_REQUIRED_ERROR,
  SYNC_UPGRADE_REQUIRED_STATUS,
  type CanonicalEntityChange,
} from "../sync/oplog.ts";
import type {
  LocalDb,
  PendingEntityChange,
  PendingEntityChangeCapture,
} from "./types.ts";

export interface LocalFirstSyncRuntime {
  status: SyncStatusStore;
  pull(): Promise<void>;
  enqueueChanges(
    changes: readonly CanonicalEntityChange[],
  ): Promise<CanonicalEntityChange[]>;
  requestDrain(): void;
  drain(): Promise<void>;
  reconcile(options?: { remoteHead?: number; generation?: string }): void;
  notifyWsConnected(): void;
  start(): Promise<void>;
  stop(): void;
  clear(): Promise<void>;
  subscribeRefetch(refetch: () => void | Promise<void>): () => void;
}

export interface LocalFirstSyncRuntimeDeps {
  api: HttpClient;
  db: LocalDb;
  now?: () => number;
  random?: () => number;

  localPushDelayMs?: number;
}

type SyncStatusUpdate = Partial<Omit<SyncStatusSnapshot, "failedOps">>;

const MAX_PUSH_CHANGES = 10_000;
const MAX_PUSH_BODY_BYTES = 1_000_000;
const REQUEST_TIMEOUT_MS = 30_000;






const LOCAL_PUSH_DELAY_MS = 1_500;
const INITIAL_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;

const textEncoder = new TextEncoder();

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  (timer as unknown as { unref?: () => void }).unref?.();
}

function isUpgradeRequiredError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === SYNC_UPGRADE_REQUIRED_STATUS
  );
}

function capturePending(
  row: PendingEntityChange,
): PendingEntityChangeCapture {
  return {
    seq: row.seq,
    syncKey: row.syncKey,
    payloadJson: row.payloadJson,
  };
}

class StaleSyncResponse extends Error {
  constructor() {
    super("Stale sync response");
    this.name = "StaleSyncResponse";
  }
}

export function createLocalFirstSyncRuntime({
  api,
  db,
  now = () => Date.now(),
  random = Math.random,
  localPushDelayMs = LOCAL_PUSH_DELAY_MS,
}: LocalFirstSyncRuntimeDeps): LocalFirstSyncRuntime {
  const status = createSyncStatusStore();
  const refetchers = new Set<() => void | Promise<void>>();
  let started = false;
  let runtimeEpoch = 0;
  let requestToken = 0;
  let reconcilePromise: Promise<void> | null = null;
  let rerunRequested = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryMs = INITIAL_RETRY_MS;
  let localPushTimer: ReturnType<typeof setTimeout> | null = null;

  const clearLocalPushTimer = (): void => {
    if (localPushTimer) clearTimeout(localPushTimer);
    localPushTimer = null;
  };


  const scheduleLocalPush = (): void => {
    if (!started || status.getSnapshot().upgradeRequired) return;
    if (localPushDelayMs <= 0) {
      void requestReconciliation();
      return;
    }
    if (localPushTimer) return;
    localPushTimer = setTimeout(() => {
      localPushTimer = null;
      void requestReconciliation();
    }, localPushDelayMs);
    unrefTimer(localPushTimer);
  };

  const localSyncStateSignature = (): string =>
    JSON.stringify({
      watermark: db.getWatermark(),
      generation: db.getGeneration(),
      bootstrapWatermark: db.getBootstrapWatermark(),
      bootstrapGeneration: db.getBootstrapGeneration(),
      bootstrapRequired: db.isBootstrapRequired(),
      pending: db
        .getPendingChanges()
        .map(({ seq, syncKey, payloadJson }) => [seq, syncKey, payloadJson]),
    });

  const reloadStaleLocalState = async (): Promise<boolean> => {
    const before = localSyncStateSignature();
    await db.restore();
    return localSyncStateSignature() !== before;
  };

  const emitRefetch = (): void => {
    for (const refetch of refetchers) {
      void Promise.resolve(refetch()).catch(() => undefined);
    }
  };

  const updateStatus = (partial: SyncStatusUpdate): void => {
    status.update(partial);
  };

  const clearRetry = (): void => {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
  };

  const scheduleRetry = (): void => {
    if (!started || retryTimer || status.getSnapshot().upgradeRequired) return;
    const delay = Math.min(
      Math.round(retryMs * (0.75 + random() * 0.5)),
      MAX_RETRY_MS,
    );
    retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      requestReconciliation();
    }, delay);
    unrefTimer(retryTimer);
  };

  const assertCurrentResponse = (epoch: number, token: number): void => {
    if (!started || epoch !== runtimeEpoch || token !== requestToken) {
      throw new StaleSyncResponse();
    }
  };

  const network = async <T>(run: () => Promise<T>): Promise<{
    value: T;
    isCurrent: () => boolean;
  }> => {
    const epoch = runtimeEpoch;
    const token = ++requestToken;
    let result: T;
    let timeout: ReturnType<typeof setTimeout> | null = null;
    try {
      result = await Promise.race([
        run(),
        new Promise<never>((_resolve, reject) => {
          timeout = setTimeout(
            () => reject(new Error("Sync request timed out")),
            REQUEST_TIMEOUT_MS,
          );
          unrefTimer(timeout);
        }),
      ]);
    } catch (error) {


      assertCurrentResponse(epoch, token);
      throw error;
    } finally {
      if (timeout) clearTimeout(timeout);
    }
    assertCurrentResponse(epoch, token);
    return {
      value: result,
      isCurrent: () =>
        started && epoch === runtimeEpoch && token === requestToken,
    };
  };

  const markSuccess = (): void => {
    clearRetry();
    retryMs = INITIAL_RETRY_MS;
    updateStatus({
      isOnline: true,
      isSyncing: false,
      pendingCount: db.getPendingChanges().length,
      lastSyncedAt: now(),
    });
  };

  const markFailure = (error: unknown): void => {
    if (error instanceof StaleSyncResponse) return;
    if (isUpgradeRequiredError(error)) {
      updateStatus({
        isOnline: true,
        isSyncing: false,
        upgradeRequired: true,
        pendingCount: db.getPendingChanges().length,
      });
      return;
    }
    updateStatus({
      isOnline: false,
      isSyncing: false,
      pendingCount: db.getPendingChanges().length,
    });
    scheduleRetry();
  };

  const pushOldestPrefix = async (
    pending: readonly PendingEntityChange[],
  ): Promise<boolean> => {
    const response = await network(() =>
      api.post("/sync/push", {
        schemaVersion: db.getSchemaVersion(),
        changes: pending.map((row) => row.change),
      }),
    );
    EntityPushResponseSchema.parse(response.value);
    const settled = await db.settlePushAttempt(
      pending.map(capturePending),
      response.isCurrent,
    );




    if (settled === "stale") {
      const currentByKey = new Map(
        db.getPendingChanges().map((row) => [row.syncKey, row]),
      );



      const capturedStateChanged = pending.some((captured) => {
        const current = currentByKey.get(captured.syncKey);
        return (
          !current ||
          current.seq !== captured.seq ||
          current.payloadJson !== captured.payloadJson
        );
      });
      rerunRequested ||=
        capturedStateChanged || (await reloadStaleLocalState());
      return false;
    }
    updateStatus({ pendingCount: db.getPendingChanges().length });
    return true;
  };

  const oldestPushPrefix = (): PendingEntityChange[] => {
    const candidates = db.getPendingChanges();
    const prefix: PendingEntityChange[] = [];



    const envelopeBytes = textEncoder.encode(
      JSON.stringify({ schemaVersion: db.getSchemaVersion(), changes: [] }),
    ).byteLength;
    let changeBytes = 0;
    for (let offset = 0; offset < candidates.length;) {
      const recordedAt = candidates[offset]!.recordedAt;
      const group: PendingEntityChange[] = [];
      let groupBytes = 0;
      while (
        offset < candidates.length &&
        candidates[offset]!.recordedAt === recordedAt
      ) {
        const row = candidates[offset]!;
        groupBytes += textEncoder.encode(JSON.stringify(row.change)).byteLength;
        group.push(row);
        offset += 1;
      }
      const nextCount = prefix.length + group.length;
      const nextBytes =
        envelopeBytes + changeBytes + groupBytes + Math.max(0, nextCount - 1);
      if (nextCount > MAX_PUSH_CHANGES || nextBytes > MAX_PUSH_BODY_BYTES) {
        if (prefix.length === 0) {
          throw new Error("Pending entity transaction exceeds the Push limit");
        }
        break;
      }
      prefix.push(...group);
      changeBytes += groupBytes;
    }
    return prefix;
  };

  const pullPath = (since: number): string =>
    `/sync/pull?since=${since}&schemaVersion=${encodeURIComponent(db.getSchemaVersion())}`;

  const assertPullBoundary = (
    body: { head: number; nextSince: number },
    since: number,
  ): void => {
    if (
      body.head < since ||
      body.nextSince < since ||
      body.nextSince > body.head
    ) {
      throw new Error("Invalid Pull watermark boundary");
    }
  };

  const bootstrapPullPages = async (): Promise<void> => {
    while (
      started &&
      db.isBootstrapRequired() &&
      db.getPendingChanges().length === 0
    ) {
      const since = db.getBootstrapWatermark() ?? 0;
      const stagedGeneration = db.getBootstrapGeneration();



      if (since > 0 && stagedGeneration === null) {
        const restarted = await db.restartBootstrap({
          expectedWatermark: since,
          expectedGeneration: null,
        });
        if (restarted === "stale") {
          rerunRequested ||= await reloadStaleLocalState();
          return;
        }
        continue;
      }
      const response = await network(() => api.get(pullPath(since)));
      const body = EntityPullResponseSchema.parse(response.value);
      if (
        stagedGeneration !== null &&
        body.generation !== stagedGeneration
      ) {
        const restarted = await db.restartBootstrap({
          expectedWatermark: since,
          expectedGeneration: stagedGeneration,
          isCurrent: response.isCurrent,
        });
        if (restarted === "stale") {
          rerunRequested ||= await reloadStaleLocalState();
          return;
        }
        continue;
      }
      if (body.mode === "bootstrap_required") {
        const restarted = await db.restartBootstrap({
          expectedWatermark: since,
          expectedGeneration: stagedGeneration,
          isCurrent: response.isCurrent,
        });
        if (restarted === "stale") {
          rerunRequested ||= await reloadStaleLocalState();
          return;
        }



        if (since === 0) {
          throw new Error("Pull requested bootstrap restart at zero");
        }
        continue;
      }
      assertPullBoundary(body, since);
      const applied = await db.applyBootstrapPullPage({
        expectedWatermark: since,
        generation: body.generation,
        nextSince: body.nextSince,
        changes: body.changes,
        isCurrent: response.isCurrent,
      });
      if (applied === "stale") {
        rerunRequested ||= await reloadStaleLocalState();
        return;
      }
      if (applied === "published") {
        emitRefetch();
        return;
      }
      if (body.nextSince === since) {
        throw new Error("Bootstrap Pull page did not advance");
      }
    }
  };

  const pullPages = async (): Promise<void> => {
    while (started && db.getPendingChanges().length === 0) {
      const since = db.getWatermark();
      const response = await network(() => api.get(pullPath(since)));
      const body = EntityPullResponseSchema.parse(response.value);
      const generation = db.getGeneration();
      if (generation !== body.generation) {
        const restarted = await db.restartBootstrap({
          expectedWatermark: since,
          expectedGeneration: generation,
          isCurrent: response.isCurrent,
        });
        if (restarted === "stale") {
          rerunRequested ||= await reloadStaleLocalState();
          return;
        }
        await bootstrapPullPages();
        return;
      }
      if (body.mode === "bootstrap_required") {
        const restarted = await db.restartBootstrap({
          expectedWatermark: since,
          expectedGeneration: generation,
          isCurrent: response.isCurrent,
        });
        if (restarted === "stale") {
          rerunRequested ||= await reloadStaleLocalState();
          return;
        }
        await bootstrapPullPages();
        return;
      }
      assertPullBoundary(body, since);
      const applied = await db.applyPullPage({
        expectedWatermark: since,
        generation: body.generation,
        nextSince: body.nextSince,
        changes: body.changes,
        isCurrent: response.isCurrent,
      });



      if (applied === "stale") {
        rerunRequested ||= await reloadStaleLocalState();
        return;
      }


      if (applied === "unchanged") return;
      emitRefetch();



      if (body.nextSince === since) {
        throw new Error("Pull page did not advance toward head");
      }
    }
  };

  const runPass = async (): Promise<void> => {
    updateStatus({ isSyncing: true });
    while (started && !status.getSnapshot().upgradeRequired) {
      const pending = oldestPushPrefix();
      if (pending.length === 0) break;
      if (!(await pushOldestPrefix(pending))) return;
    }
    if (!started || status.getSnapshot().upgradeRequired) return;
    if (db.getPendingChanges().length > 0) {
      rerunRequested = true;
      return;
    }
    if (db.isBootstrapRequired()) {
      await bootstrapPullPages();
      return;
    }
    if (started && db.getPendingChanges().length === 0) await pullPages();
  };

  const runReconciliation = async (): Promise<void> => {
    while (started && rerunRequested && !status.getSnapshot().upgradeRequired) {
      rerunRequested = false;
      try {
        await runPass();
        markSuccess();
      } catch (error) {
        markFailure(error);
        return;
      }
    }
  };

  function requestReconciliation(): Promise<void> {
    rerunRequested = true;
    if (!started || status.getSnapshot().upgradeRequired) {
      return Promise.resolve();
    }
    if (!reconcilePromise) {
      reconcilePromise = runReconciliation().finally(() => {
        reconcilePromise = null;
        if (rerunRequested && started && !status.getSnapshot().upgradeRequired) {
          void requestReconciliation();
        }
      });
    }
    return reconcilePromise;
  }

  return {
    status,
    pull: requestReconciliation,
    async enqueueChanges(changes) {
      if (status.getSnapshot().upgradeRequired) {
        throw new Error(SYNC_UPGRADE_REQUIRED_ERROR);
      }
      let pending: PendingEntityChange[];
      try {
        pending = await db.enqueueLocalChanges(
          changes,
          new Date(now()).toISOString(),
        );
      } catch (error) {
        status.recordFailedOp(
          { kind: "local_entity_changes" },
          errorMessage(error),
          now(),
        );
        throw error;
      }


      if (pending.length > 0) {
        updateStatus({ pendingCount: db.getPendingChanges().length });
        emitRefetch();
        scheduleLocalPush();
      }
      return pending.map((row) => row.change);
    },
    requestDrain() {

      clearLocalPushTimer();
      void requestReconciliation();
    },
    drain: requestReconciliation,
    reconcile(options) {




      if (
        options?.remoteHead !== undefined &&
        options.generation !== undefined &&
        db.getPendingChanges().length === 0 &&
        !db.isBootstrapRequired() &&
        db.getWatermark() >= options.remoteHead &&
        db.getGeneration() === options.generation
      ) {
        return;
      }
      void requestReconciliation();
    },
    notifyWsConnected() {
      updateStatus({ isOnline: true });
    },
    async start() {
      if (started) return;
      started = true;
      runtimeEpoch += 1;
      try {
        await db.restore();
      } catch (error) {



        started = false;
        throw error;
      }
      updateStatus({
        pendingCount: db.getPendingChanges().length,
        upgradeRequired: false,
      });
      await requestReconciliation();
    },
    stop() {
      started = false;
      runtimeEpoch += 1;
      requestToken += 1;
      rerunRequested = false;
      clearRetry();
      clearLocalPushTimer();
      updateStatus({ isSyncing: false });
    },
    async clear() {
      runtimeEpoch += 1;
      requestToken += 1;
      clearRetry();
      await db.clear();
      updateStatus({
        pendingCount: 0,
        lastSyncedAt: null,
        upgradeRequired: false,
      });
      emitRefetch();
    },
    subscribeRefetch(refetch) {
      refetchers.add(refetch);
      return () => refetchers.delete(refetch);
    },
  };
}
