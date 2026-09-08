import type {
  BootstrapMetadata,
  DeltaPacket,
  ModelRow,
  SyncAction,
  SyncId,
} from "./types.ts";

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
  if (a.length !== b.length) return Math.sign(a.length - b.length);
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type ParsedBootstrapLine =
  | { type: "meta"; metadata: BootstrapMetadata }
  | { type: "row"; row: ModelRow }
  | { type: "end"; rowCount: number };

export function parseBootstrapLine(line: string): ParsedBootstrapLine | null {
  if (!line.trim()) return null;
  const value: unknown = JSON.parse(line);
  if (!isRecord(value)) throw new Error("Invalid bootstrap record");
  if (value.type === "error" || value.error !== undefined)
    throw new Error(
      typeof value.error === "string" ? value.error : "Bootstrap failed",
    );
  if (value.type === "end") {
    if (!Number.isSafeInteger(value.rowCount) || (value.rowCount as number) < 0)
      throw new Error("Invalid bootstrap row count");
    return {
      type: "end",
      rowCount: value.rowCount as number,
    };
  }
  if (isRecord(value._metadata_)) {
    const raw = value._metadata_;
    if (
      raw.subscribedSyncGroups !== undefined &&
      (!Array.isArray(raw.subscribedSyncGroups) ||
        !raw.subscribedSyncGroups.every((group) => typeof group === "string"))
    )
      throw new Error("Invalid subscribed sync groups");
    if (raw.generation !== undefined && typeof raw.generation !== "string")
      throw new Error("Invalid bootstrap generation");
    return {
      type: "meta",
      metadata: {
        lastSyncId: parseSyncId(raw.lastSyncId),
        generation: raw.generation,
      },
    };
  }
  if (typeof value.__class !== "string" || !value.__class)
    throw new Error("Bootstrap row is missing its model name");
  const { __class: modelName, ...data } = value;
  return { type: "row", row: { modelName, data } };
}

export function finalizeBootstrapMetadata(
  metadata: BootstrapMetadata | null,
): BootstrapMetadata {
  if (metadata?.lastSyncId === undefined)
    throw new Error("Full bootstrap is missing metadata or its sync ID");
  parseSyncId(metadata.lastSyncId);
  return metadata;
}

function parseSyncAction(raw: Record<string, unknown>): SyncAction {
  const id = parseSyncId(raw.syncId);
  const modelName = raw.modelName;
  if (
    typeof modelName !== "string" ||
    !modelName ||
    typeof raw.modelId !== "string" ||
    !raw.modelId
  )
    throw new Error("Invalid sync action model identity");
  if (
    (raw.action !== "I" && raw.action !== "U" && raw.action !== "D") ||
    !isRecord(raw.data)
  )
    throw new Error("Invalid sync action payload");
  const action: SyncAction = {
    id,
    modelName,
    modelId: raw.modelId,
    action: raw.action,
    data: { ...raw.data },
  };
  for (const key of ["groupId", "clientTxId", "clientId"] as const)
    if (typeof raw[key] === "string") action[key] = raw[key];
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

export function parseDeltaPacket(raw: unknown): DeltaPacket {
  if (!isRecord(raw) || !Array.isArray(raw.actions))
    throw new Error("Invalid delta packet");
  const actions = raw.actions.map((value) => {
    if (!isRecord(value)) throw new Error("Invalid sync action");
    return parseSyncAction(value);
  });
  if (typeof raw.hasMore !== "boolean")
    throw new Error("Invalid delta continuation marker");
  return {
    actions,
    lastSyncId: parseSyncId(raw.lastSyncId),
    hasMore: raw.hasMore,
  };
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
                        new Error(`Stream read timed out after ${timeoutMs}ms`),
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
