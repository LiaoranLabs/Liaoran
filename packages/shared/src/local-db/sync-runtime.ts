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
  /** Coalescing window for local-edit pushes (see LOCAL_PUSH_DELAY_MS).
   * Tests pass 0 for immediate pushes. */
  localPushDelayMs?: number;
}

type SyncStatusUpdate = Partial<Omit<SyncStatusSnapshot, "failedOps">>;

const MAX_PUSH_CHANGES = 10_000;
const MAX_PUSH_BODY_BYTES = 1_000_000;
const REQUEST_TIMEOUT_MS = 30_000;
// Local edits land in sync_ops immediately but push on a short delay:
// the outbox keeps one latest-state row per entity key, so every edit
// inside the window merges into a single push instead of one request
// per keystroke/toggle. The window is fixed from the FIRST unpushed
// edit (not reset per edit) so continuous editing can't starve the
// push. Pokes, manual drains, and retries still push immediately.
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

  /** Trailing-edge coalesced push for local edits. The first edit arms
   * the timer; edits that follow ride the same window. */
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
      // Error responses, especially 426, must obey the same account/runtime
      // epoch guard as successful responses before they can pause sync.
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
    // A stale response means another serialized local operation won the
    // race. That operation is responsible for scheduling reconciliation.
    // Retrying here can spin forever when the persisted queue and the
    // in-memory snapshot disagree.
    if (settled === "stale") {
      const currentByKey = new Map(
        db.getPendingChanges().map((row) => [row.syncKey, row]),
      );
      // A newer value for one of the captured keys is concrete progress, so
      // drain it even when the caller wrote the LocalDb directly. An unchanged
      // capture is a persistent stale condition and must stop here.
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
    // The JSON body grows additively (envelope + changes + comma separators),
    // so the size cap uses a running sum instead of re-encoding the whole
    // accumulated prefix for every recordedAt group.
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
      // A pre-generation client may have committed staged pages without a
      // lineage marker. Those rows cannot safely be continued against any
      // server generation, so discard them before issuing another page GET.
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
        // A future staging watermark legitimately restarts from zero. A server
        // that also rejects zero cannot make progress and must enter backoff
        // instead of creating a tight request loop.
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
      // Do not self-schedule a stale page. Concurrent local work already
      // schedules its own pass; a persistent stale condition must not become
      // an unbounded same-watermark GET loop.
      if (applied === "stale") {
        rerunRequested ||= await reloadStaleLocalState();
        return;
      }
      // The store has performed its transactional consistency guards, but an
      // empty terminal page changed no durable or observable local state.
      if (applied === "unchanged") return;
      emitRefetch();
      // Even a non-empty page at head needs one more GET. The server may
      // materialize another bounded baseline batch between Pull requests; only
      // an empty page at the same since value confirms completion.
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
      // A fully suppressed no-op write (identical to replica state) changed
      // nothing observable: no refetch, no push window.
      if (pending.length > 0) {
        updateStatus({ pendingCount: db.getPendingChanges().length });
        emitRefetch();
        scheduleLocalPush();
      }
      return pending.map((row) => row.change);
    },
    requestDrain() {
      // Manual drains flush the coalescing window immediately.
      clearLocalPushTimer();
      void requestReconciliation();
    },
    drain: requestReconciliation,
    reconcile(options) {
      // A converged client may skip the Pull only when the poke proves both
      // the head AND the sync_ops generation match its local replica. A head
      // without a generation cannot identify a reset lineage, so it always
      // Pulls; every WS reconnect greeting would otherwise be a blind GET.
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
        // A runtime whose replica never opened must not stay marked as
        // running: pokes and retries would otherwise drive an endless
        // pull-and-fail loop against a database that cannot open.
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
