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

export async function transcriptExists(
  r2: R2Bucket,
  userId: string,
  agentTaskId: string,
): Promise<boolean> {
  return jsonlExists(r2, transcriptKey(userId, agentTaskId));
}
