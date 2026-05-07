/**
 * Per-step agent log persistence in R2. One JSONL object per
 * agent_task, keyed under logs/{userId}/{agentTaskId}.jsonl.
 *
 * Same shape as transcript.ts — separate prefix so callers can manage
 * lifetime independently (e.g. shorter TTL on logs vs transcripts).
 *
 * Cloud rebuild equivalent of apps/server's
 * ~/.liaoran/agents/{agentId}/logs/{taskId}.jsonl files.
 */

import { appendJsonl, jsonlExists, readJsonl, writeJsonl } from "./r2-jsonl";

const logKey = (userId: string, agentTaskId: string) =>
  `logs/${userId}/${agentTaskId}.jsonl`;

export async function appendLog(
  r2: R2Bucket,
  userId: string,
  agentTaskId: string,
  entries: unknown[],
): Promise<void> {
  await appendJsonl(r2, logKey(userId, agentTaskId), entries);
}

/** Overwrite the log with the full canonical array. See r2-jsonl.writeJsonl. */
export async function writeLogs(
  r2: R2Bucket,
  userId: string,
  agentTaskId: string,
  entries: unknown[],
): Promise<void> {
  await writeJsonl(r2, logKey(userId, agentTaskId), entries);
}

export async function readLogs<T = unknown>(
  r2: R2Bucket,
  userId: string,
  agentTaskId: string,
): Promise<T[]> {
  return readJsonl<T>(r2, logKey(userId, agentTaskId));
}

export async function logExists(
  r2: R2Bucket,
  userId: string,
  agentTaskId: string,
): Promise<boolean> {
  return jsonlExists(r2, logKey(userId, agentTaskId));
}
