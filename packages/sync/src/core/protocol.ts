import type {
  BootstrapMetadata,
  DeltaPacket,
  ModelRow,
  SyncAction,
  SyncActionType,
  SyncId,
} from "./types.ts";

export const ZERO_SYNC_ID = "0";

export function parseSyncId(value: unknown, fieldName = "sync ID"): SyncId {
  if (typeof value !== "string" || !/^(0|[1-9]\d*)$/.test(value))
    throw new Error(
      `Invalid ${fieldName}: expected a non-negative decimal string`,
    );
  return value;
}

export function compareSyncId(a: SyncId, b: SyncId): number {
  parseSyncId(a);
  parseSyncId(b);
  return a.length !== b.length
    ? Math.sign(a.length - b.length)
    : a === b
      ? 0
      : a < b
        ? -1
        : 1;
}
export const maxSyncId = (a: SyncId, b: SyncId): SyncId =>
  compareSyncId(a, b) >= 0 ? a : b;
export const isSyncIdGreaterThan = (a: SyncId, b: SyncId): boolean =>
  compareSyncId(a, b) > 0;

function record(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value)
  );
}
function strings(value: unknown, field: string): string[] {
  if (
    !Array.isArray(value) ||
    !value.every((item) => typeof item === "string")
  )
    throw new Error(`Invalid ${field}`);
  return [...value];
}

export function normalizeBootstrapMetadata(
  raw: Record<string, unknown>,
): BootstrapMetadata {
  const metadata: BootstrapMetadata = {
    subscribedSyncGroups:
      raw.subscribedSyncGroups === undefined
        ? []
        : strings(raw.subscribedSyncGroups, "subscribed sync groups"),
    raw: { ...raw },
  };
  if (raw.lastSyncId !== undefined)
    metadata.lastSyncId = parseSyncId(raw.lastSyncId);
  if (typeof raw.schemaHash === "string")
    metadata.schemaHash = raw.schemaHash;
  if (typeof raw.databaseVersion === "number")
    metadata.databaseVersion = raw.databaseVersion;
  if (record(raw.returnedModelsCount)) {
    if (
      !Object.values(raw.returnedModelsCount).every(
        (value) => Number.isSafeInteger(value) && (value as number) >= 0,
      )
    )
      throw new Error("Invalid returned model counts");
    metadata.returnedModelsCount = { ...raw.returnedModelsCount } as Record<
      string,
      number
    >;
  }
  return metadata;
}

export type ParsedBootstrapLine =
  | { type: "meta"; metadata: BootstrapMetadata }
  | { type: "row"; row: ModelRow }
  | { type: "end"; rowCount?: number };

export function parseBootstrapLine(
  line: string,
): ParsedBootstrapLine | null {
  if (!line.trim()) return null;
  const value: unknown = JSON.parse(line);
  if (!record(value)) throw new Error("Invalid bootstrap record");
  if (value.type === "error" || value.error !== undefined)
    throw new Error(
      typeof value.error === "string" ? value.error : "Bootstrap failed",
    );
  if (value.type === "end") {
    if (
      value.rowCount !== undefined &&
      (!Number.isSafeInteger(value.rowCount) ||
        (value.rowCount as number) < 0)
    )
      throw new Error("Invalid bootstrap row count");
    return {
      type: "end",
      ...(value.rowCount === undefined
        ? {}
        : { rowCount: value.rowCount as number }),
    };
  }
  if (record(value._metadata_))
    return {
      type: "meta",
      metadata: normalizeBootstrapMetadata(value._metadata_),
    };
  if (typeof value.__class !== "string" || !value.__class)
    throw new Error("Bootstrap row is missing its model name");
  const { __class: modelName, ...data } = value;
  return { type: "row", row: { modelName, data } };
}

export function finalizeBootstrapMetadata(
  metadata: BootstrapMetadata | null,
  options: { type?: string },
): BootstrapMetadata {
  if (options.type !== "partial" && metadata?.lastSyncId === undefined)
    throw new Error("Full bootstrap is missing metadata or its sync ID");
  if (metadata?.lastSyncId !== undefined) parseSyncId(metadata.lastSyncId);
  return metadata ?? { subscribedSyncGroups: [] };
}

const ACTIONS = new Set(["I", "U", "D", "A", "V", "C", "G", "S"]);
export function parseSyncAction(raw: Record<string, unknown>): SyncAction {
  const id = parseSyncId(raw.id ?? raw.syncId);
  const modelName = raw.modelName ?? raw.model;
  if (
    typeof modelName !== "string" ||
    !modelName ||
    typeof raw.modelId !== "string" ||
    !raw.modelId
  )
    throw new Error("Invalid sync action model identity");
  if (
    typeof raw.action !== "string" ||
    !ACTIONS.has(raw.action) ||
    !record(raw.data)
  )
    throw new Error("Invalid sync action payload");
  const action: SyncAction = {
    id,
    modelName,
    modelId: raw.modelId,
    action: raw.action as SyncActionType,
    data: { ...raw.data },
  };
  for (const key of ["groupId", "clientTxId", "clientId"] as const)
    if (typeof raw[key] === "string") action[key] = raw[key];
  if (raw.groups !== undefined)
    action.groups = strings(raw.groups, "sync action groups");
  if (raw.createdAt !== undefined) {
    const date =
      raw.createdAt instanceof Date
        ? raw.createdAt
        : new Date(raw.createdAt as string);
    if (!Number.isFinite(date.getTime()))
      throw new Error("Invalid sync action timestamp");
    action.createdAt = date;
  }
  return action;
}

export function parseDeltaPacket(raw: unknown): DeltaPacket | null {
  if (record(raw) && raw.type === "delta")
    return parseDeltaPacket(raw.packet);
  if (Array.isArray(raw)) {
    const actions = raw.map((value) => {
      if (!record(value)) throw new Error("Invalid sync action");
      return parseSyncAction(value);
    });
    return {
      actions,
      lastSyncId: actions.reduce(
        (cursor, action) => maxSyncId(cursor, action.id),
        ZERO_SYNC_ID,
      ),
    };
  }
  if (!record(raw)) return null;
  if (Array.isArray(raw.actions)) {
    const actions = raw.actions.map((value: unknown) => {
      if (!record(value)) throw new Error("Invalid sync action");
      return parseSyncAction(value);
    });
    if (raw.hasMore !== undefined && typeof raw.hasMore !== "boolean")
      throw new Error("Invalid delta continuation marker");
    return {
      actions,
      lastSyncId: parseSyncId(raw.lastSyncId),
      ...(raw.hasMore === undefined ? {} : { hasMore: raw.hasMore }),
    };
  }
  if (raw.action !== undefined) {
    const action = parseSyncAction(raw);
    return { actions: [action], lastSyncId: action.id };
  }
  return null;
}

export async function* readNdjsonLines(
  body: ReadableStream<Uint8Array>,
  timeoutMs?: number,
  maxLineLength = 2_000_000,
): AsyncGenerator<string> {
  if (!Number.isSafeInteger(maxLineLength) || maxLineLength <= 0)
    throw new Error("Invalid NDJSON line length limit");
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finished = false;
  try {
    while (!finished) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk =
          timeoutMs === undefined
            ? await reader.read()
            : await Promise.race([
                reader.read(),
                new Promise<never>((_, reject) => {
                  timer = setTimeout(
                    () =>
                      reject(
                        new Error(
                          `Stream read timed out after ${timeoutMs}ms`,
                        ),
                      ),
                    timeoutMs,
                  );
                }),
              ]);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
      finished = chunk.done;
      buffer += decoder.decode(chunk.value, { stream: !finished });
      let newline: number;
      while ((newline = buffer.indexOf("\n")) !== -1) {
        if (newline > maxLineLength)
          throw new Error("Bootstrap row exceeds the transport limit");
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) yield line;
      }
      if (buffer.length > maxLineLength)
        throw new Error("Bootstrap row exceeds the transport limit");
    }
    if (buffer.trim()) yield buffer.trim();
  } finally {
    if (!finished) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
