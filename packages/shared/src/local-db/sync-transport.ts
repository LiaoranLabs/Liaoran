import type { TransportAdapter } from "@liaoran/sync/client";
import {
  compareSyncId,
  finalizeBootstrapMetadata,
  parseBootstrapLine,
  parseDeltaPacket,
  parseSyncId,
  readNdjsonLines,
  type BootstrapMetadata,
  type BootstrapOptions,
  type ConnectionState,
  type DeltaPacket,
  type DeltaSubscription,
  type ModelRow,
  type MutateResult,
  type SubscribeOptions,
  type TransactionBatch,
} from "@liaoran/sync/core";
import type { HttpClient } from "../http/types.ts";
import { ApiError } from "../http/errors.ts";
import {
  fromSyncModelRow,
  keyFromModelId,
  syncModelName,
  toSyncMutationRequest,
  SYNC_PROTOCOL_VERSION,
} from "../sync/engine/protocol.ts";
import type { SqliteSyncStorage } from "./sync-storage.ts";

function bootstrapRequired(): Error {
  return Object.assign(new Error("A full bootstrap is required"), {
    code: "BOOTSTRAP_REQUIRED",
  });
}
function generationOf(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{32}$/.test(value))
    throw new Error("Missing sync generation");
  return value;
}

/** Authenticated HTTP + existing WebSocket hints. No second sync/outbox engine. */
export class SyncHttpTransport implements TransportAdapter {
  private api: HttpClient | null = null;
  private active = false;
  private controller = new AbortController();
  private state: ConnectionState = "disconnected";
  private listeners = new Set<(state: ConnectionState) => void>();
  private upgradeListener: ((error: ApiError) => void) | null = null;
  private subscriptions = new Set<{ wake(): void; stop(): void }>();
  private intervalMs = 5 * 60_000;
  private readonly storage: SqliteSyncStorage;
  constructor(storage: SqliteSyncStorage) {
    this.storage = storage;
  }
  onUpgradeRequired(listener: (error: ApiError) => void): void {
    this.upgradeListener = listener;
  }
  configure(api: HttpClient, intervalMs = 5 * 60_000): void {
    this.api = api;
    this.intervalMs = intervalMs;
  }
  resume(): void {
    if (this.controller.signal.aborted) this.controller = new AbortController();
    this.active = true;
    this.setState("connected");
    this.poke();
  }
  poke(): void {
    for (const subscription of this.subscriptions) subscription.wake();
  }
  private setState(state: ConnectionState): void {
    if (this.state === state) return;
    this.state = state;
    for (const listener of this.listeners) listener(state);
  }
  getConnectionState(): ConnectionState {
    return this.state;
  }
  onConnectionStateChange(
    callback: (state: ConnectionState) => void,
  ): () => void {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }
  async close(): Promise<void> {
    this.active = false;
    this.controller.abort();
    for (const subscription of [...this.subscriptions]) subscription.stop();
    this.setState("disconnected");
  }
  private async request<T>(
    run: (api: HttpClient, signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    if (!this.active || !this.api) throw new Error("Sync is paused");
    const signal = this.controller.signal;
    let onAbort: (() => void) | undefined;
    try {
      const aborted = new Promise<never>((_resolve, reject) => {
        onAbort = () => reject(new Error("Sync request cancelled"));
        signal.addEventListener("abort", onAbort, { once: true });
      });
      const value = await Promise.race([run(this.api, signal), aborted]);
      if (signal.aborted) throw new Error("Sync request cancelled");
      this.setState("connected");
      return value;
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status === 426 &&
        !signal.aborted
      ) {
        this.upgradeListener?.(error);
      }
      if (
        error instanceof ApiError &&
        error.status === 409 &&
        typeof error.body === "object" &&
        error.body !== null &&
        (error.body as { code?: unknown }).code === "BOOTSTRAP_REQUIRED"
      )
        throw bootstrapRequired();
      if (!signal.aborted) this.setState("error");
      throw error;
    } finally {
      if (onAbort) signal.removeEventListener("abort", onAbort);
    }
  }
  async *bootstrap(
    _options: BootstrapOptions,
  ): AsyncGenerator<ModelRow, BootstrapMetadata, unknown> {
    const signal = this.controller.signal;
    const response = await this.request((api, abort) => {
      if (!api.getStream)
        throw new Error(
          "Streaming HTTP support is required for sync bootstrap",
        );
      return api.getStream(
        `/sync/bootstrap?schemaHash=${SYNC_PROTOCOL_VERSION}`,
        abort,
      );
    });
    if (!response.body) throw new Error("Bootstrap stream is missing");
    let metadata: BootstrapMetadata | null = null;
    let ended = false;
    let rowCount = 0;
    try {
      for await (const line of readNdjsonLines(response.body, 30_000)) {
        if (signal.aborted) throw new Error("Bootstrap cancelled");
        if (line.length > 2_000_000)
          throw new Error("Bootstrap row exceeds the transport limit");
        const parsed = parseBootstrapLine(line);
        if (!parsed) continue;
        if (ended) throw new Error("Unexpected data after bootstrap end");
        if (parsed.type === "meta") {
          if (metadata) throw new Error("Duplicate bootstrap metadata");
          metadata = parsed.metadata;
        } else if (parsed.type === "end") {
          ended = true;
          if (parsed.rowCount !== undefined && parsed.rowCount !== rowCount)
            throw new Error("Incomplete bootstrap stream");
        } else {
          const model = syncModelName(parsed.row.modelName);
          fromSyncModelRow(model, parsed.row.data);
          rowCount++;
          yield parsed.row;
        }
      }
      if (!ended) throw new Error("Incomplete bootstrap stream");
      const result = finalizeBootstrapMetadata(metadata, { type: "full" });
      generationOf(result.raw?.generation);
      return result;
    } finally {
      await response.body.cancel().catch(() => undefined);
    }
  }
  async *batchLoad(): AsyncIterable<ModelRow> {
    throw new Error(
      "All application models are instant-loaded; partial hydration is not enabled",
    );
  }
  async mutate(batch: TransactionBatch): Promise<MutateResult> {
    const wire = toSyncMutationRequest(batch);
    let result: MutateResult;
    try {
      result = await this.request((api, signal) =>
        api.post<MutateResult>(
          `/sync/mutate?schemaHash=${SYNC_PROTOCOL_VERSION}`,
          wire,
          signal,
        ),
      );
    } catch (error) {
      // These reject the complete immutable action; retrying cannot repair it.
      // BOOTSTRAP_REQUIRED has already been translated to its separate SDK error.
      if (
        error instanceof ApiError &&
        [400, 409, 413, 422].includes(error.status)
      ) {
        throw Object.assign(new Error(error.message), {
          code: "INVALID_MUTATION_BATCH",
          clientTxId: batch.transactions[0]?.clientTxId,
          details: error.body,
        });
      }
      throw error;
    }
    generationOf(result.generation);
    parseSyncId(result.lastSyncId);
    if (
      !Array.isArray(result.results) ||
      result.results.length !== batch.transactions.length ||
      new Set(result.results.map((row) => row.clientTxId)).size !==
        batch.transactions.length ||
      result.results.some(
        (row) =>
          !batch.transactions.some((tx) => tx.clientTxId === row.clientTxId),
      )
    ) {
      throw new Error("Incomplete atomic mutation response");
    }
    this.poke();
    return result;
  }
  async fetchDeltas(after: string, limit = 1000): Promise<DeltaPacket> {
    if (!this.active) throw new Error("Sync is paused");
    const generation = this.storage.cachedMeta.generation;
    if (!generation) throw bootstrapRequired();
    const raw = await this.request((api, signal) =>
      api.get<Record<string, unknown>>(
        `/sync/deltas?after=${encodeURIComponent(after)}` +
          `&generation=${encodeURIComponent(generation)}` +
          `&limit=${limit}&schemaHash=${SYNC_PROTOCOL_VERSION}`,
        signal,
      ),
    );
    if (generationOf(raw.generation) !== generation) throw bootstrapRequired();
    const packet = parseDeltaPacket(raw);
    if (!packet) throw new Error("Invalid delta packet");
    let previous = after;
    for (const action of packet.actions) {
      const model = syncModelName(action.modelName);
      keyFromModelId(model, action.modelId);
      if (
        compareSyncId(action.id, previous) <= 0 ||
        compareSyncId(action.id, packet.lastSyncId) > 0
      )
        throw new Error("Unordered sync actions");
      if (action.action !== "D") {
        if (action.action !== "I" && action.action !== "U")
          throw new Error("Unsupported sync action");
        fromSyncModelRow(model, action.data);
        if (action.data.id !== action.modelId)
          throw new Error("Sync action key mismatch");
      }
      previous = action.id;
    }
    const cursorOrder = compareSyncId(packet.lastSyncId, after);
    if (cursorOrder < 0 || (packet.hasMore && cursorOrder <= 0))
      throw new Error("Sync cursor did not advance");
    return packet;
  }
  subscribe(options: SubscribeOptions): DeltaSubscription {
    const transport = this;
    let closed = false;
    let syncRequested = true;
    let resolveWake: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const subscription = {
      wake(): void {
        syncRequested = true;
        resolveWake?.();
      },
      stop(): void {
        closed = true;
        if (timer) clearTimeout(timer);
        resolveWake?.();
        transport.subscriptions.delete(subscription);
      },
    };
    this.subscriptions.add(subscription);
    const waitForWake = async (): Promise<void> => {
      if (closed || (syncRequested && transport.active)) return;
      await new Promise<void>((resolve) => {
        resolveWake = resolve;
      });
      resolveWake = null;
    };
    const scheduleNextPoll = (): void => {
      if (timer) clearTimeout(timer);
      if (transport.intervalMs <= 0 || closed) return;
      timer = setTimeout(subscription.wake, transport.intervalMs);
      (timer as unknown as { unref?: () => void }).unref?.();
    };
    const iterator = (async function* (): AsyncGenerator<DeltaPacket> {
      let after = options.afterSyncId;
      try {
        while (!closed) {
          if (!transport.active) syncRequested = false;
          await waitForWake();
          if (closed) break;
          if (!transport.active) continue;
          syncRequested = false;
          let packet: DeltaPacket;
          do {
            packet = await transport.fetchDeltas(after);
            if (closed) return;
            after = packet.lastSyncId;
            yield packet;
          } while (packet.hasMore && !closed);
          scheduleNextPoll();
        }
      } finally {
        subscription.stop();
      }
    })();
    return {
      [Symbol.asyncIterator]: () => iterator,
      unsubscribe: subscription.stop,
    };
  }
}
