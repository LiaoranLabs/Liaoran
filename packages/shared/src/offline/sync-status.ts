export interface FailedOp {
  op: unknown;
  message: string;
  failedAt: number;
}

export interface SyncStatusSnapshot {
  isOnline: boolean;
  pendingCount: number;
  isSyncing: boolean;
  lastSyncedAt: number | null;

  upgradeRequired: boolean;
  permissionDenied: boolean;

  failedOps: readonly FailedOp[];
}

export interface SyncStatusStore {
  getSnapshot(): SyncStatusSnapshot;
  subscribe(listener: () => void): () => void;
  update(partial: Partial<Omit<SyncStatusSnapshot, "failedOps">>): void;
  recordFailedOp(op: unknown, message: string, failedAt: number): void;

  takeFailedOps(): readonly FailedOp[];
}

export function createSyncStatusStore(): SyncStatusStore {
  let snapshot: SyncStatusSnapshot = {
    isOnline: true,
    pendingCount: 0,
    isSyncing: false,
    lastSyncedAt: null,
    upgradeRequired: false,
    permissionDenied: false,
    failedOps: [],
  };
  const listeners = new Set<() => void>();

  const emit = (): void => {
    for (const listener of listeners) {
      try {
        listener();
      } catch {}
    }
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    update(partial) {
      const next = { ...snapshot, ...partial };
      if (
        next.isOnline === snapshot.isOnline &&
        next.pendingCount === snapshot.pendingCount &&
        next.isSyncing === snapshot.isSyncing &&
        next.lastSyncedAt === snapshot.lastSyncedAt &&
        next.upgradeRequired === snapshot.upgradeRequired &&
        next.permissionDenied === snapshot.permissionDenied
      ) {
        return;
      }
      snapshot = next;
      emit();
    },
    recordFailedOp(op, message, failedAt) {
      snapshot = {
        ...snapshot,
        failedOps: [...snapshot.failedOps, { op, message, failedAt }],
      };
      emit();
    },
    takeFailedOps() {
      const taken = snapshot.failedOps;
      if (taken.length === 0) return taken;
      snapshot = { ...snapshot, failedOps: [] };
      emit();
      return taken;
    },
  };
}
