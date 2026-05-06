/**
 * Transcript persistence in R2. One JSONL object per agent_task,
 * keyed under transcripts/{userId}/{agentTaskId}.jsonl.
 *
 * Cloud rebuild equivalent of apps/server's
 * ~/.liaoran/agents/{agentId}/transcripts/{taskId}.jsonl files.
 */

import { appendJsonl, jsonlExists, readJsonl } from "./r2-jsonl";

const transcriptKey = (userId: string, agentTaskId: string) =>
  `transcripts/${userId}/${agentTaskId}.jsonl`;

type TranscriptRole =
  | "system"
  | "user"
  | "assistant"
  | "toolResult"
  | "compaction";

export interface TranscriptEntry {
  seq: number;
  ts: string;
  role: TranscriptRole;
  message: Record<string, unknown>;
  usage?: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    totalTokens: number;
    cost: number;
  };
}

export async function appendTranscript(
  r2: R2Bucket,
  userId: string,
  agentTaskId: string,
  entries: unknown[],
): Promise<void> {
  await appendJsonl(r2, transcriptKey(userId, agentTaskId), entries);
}

export async function readTranscript<T = unknown>(
  r2: R2Bucket,
  userId: string,
  agentTaskId: string,
): Promise<T[]> {
  return readJsonl<T>(r2, transcriptKey(userId, agentTaskId));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isTranscriptRole(value: unknown): value is TranscriptRole {
  return (
    value === "system" ||
    value === "user" ||
    value === "assistant" ||
    value === "toolResult" ||
    value === "compaction"
  );
}

function timestampToIso(value: unknown): string {
  const date =
    typeof value === "number" || typeof value === "string"
      ? new Date(value)
      : new Date();
  return Number.isFinite(date.getTime()) ? date.toISOString() : new Date().toISOString();
}

function normalizeUsage(value: unknown): TranscriptEntry["usage"] | undefined {
  if (!isRecord(value)) return undefined;
  const cost = value.cost;
  const costTotal = isRecord(cost) ? cost.total : cost;
  return {
    input: typeof value.input === "number" ? value.input : 0,
    output: typeof value.output === "number" ? value.output : 0,
    cacheRead: typeof value.cacheRead === "number" ? value.cacheRead : 0,
    cacheWrite: typeof value.cacheWrite === "number" ? value.cacheWrite : 0,
    totalTokens: typeof value.totalTokens === "number" ? value.totalTokens : 0,
    cost: typeof costTotal === "number" ? costTotal : 0,
  };
}

function isServerTranscriptEntry(value: unknown): value is TranscriptEntry {
  return (
    isRecord(value) &&
    typeof value.seq === "number" &&
    typeof value.ts === "string" &&
    isTranscriptRole(value.role) &&
    isRecord(value.message)
  );
}

export function normalizeTranscriptEntries(raw: unknown[]): TranscriptEntry[] {
  return raw.flatMap((entry, index) => {
    if (isServerTranscriptEntry(entry)) return [entry];
    if (!isRecord(entry) || !isTranscriptRole(entry.role)) return [];

    const normalized: TranscriptEntry = {
      seq: index + 1,
      ts: timestampToIso(entry.timestamp),
      role: entry.role,
      message: entry,
    };
    const usage = normalizeUsage(entry.usage);
    if (usage) normalized.usage = usage;
    return [normalized];
  });
}

export async function readTranscriptEntries(
  r2: R2Bucket,
  userId: string,
  agentTaskId: string,
): Promise<TranscriptEntry[]> {
  return normalizeTranscriptEntries(
    await readTranscript(r2, userId, agentTaskId),
  );
}

export async function transcriptExists(
  r2: R2Bucket,
  userId: string,
  agentTaskId: string,
): Promise<boolean> {
  return jsonlExists(r2, transcriptKey(userId, agentTaskId));
}
