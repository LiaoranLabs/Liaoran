import { generateObject, type LanguageModel } from "ai";
import { z } from "zod";

import {
  normalizeGenerateObjectUsage,
  type NormalizedAiUsage,
} from "../lib/billing/ai-usage";
import {
  MEMORY_KINDS,
  saveMemoryReference,
  type MemoryWorkspace,
  type MemoryKind,
  type MemoryReferenceResult,
} from "./memory-reference";

export const MAX_AUTO_MEMORY_CANDIDATES = 2;
export const MIN_AUTO_MEMORY_CONFIDENCE = 0.75;

const candidateSchema = z.object({
  save: z.boolean().optional(),
  title: z.string().optional(),
  topic: z.string().optional(),
  kind: z.enum(MEMORY_KINDS).optional(),
  content: z.string().optional(),
  confidence: z.number().min(0).max(1).optional(),
  reason: z.string().optional(),
});

const extractionSchema = z.object({
  candidates: z.array(candidateSchema).max(MAX_AUTO_MEMORY_CANDIDATES),
});

export type RawAgentMemoryCandidate = z.input<typeof candidateSchema>;

export interface AgentRunMemoryExtractionInput {
  projectId: string;
  projectName: string;
  taskId?: string | null;
  taskTitle?: string | null;
  taskDescription?: string | null;
  summary: string;
  agentName?: string | null;
  runComments?: string[];
}

export interface AgentRunMemoryCandidate {
  title: string;
  topic: string;
  kind: MemoryKind;
  content: string;
  confidence: number;
}

export type ExtractAgentMemoryCandidates = (
  input: AgentRunMemoryExtractionInput,
) => Promise<RawAgentMemoryCandidate[]>;

export interface SaveAgentRunMemoryReferencesParams
  extends AgentRunMemoryExtractionInput {
  agentId?: string | null;
  agentTaskId?: string | null;
  model?: LanguageModel;
  extractCandidates?: ExtractAgentMemoryCandidates;
}

export interface SaveAgentRunMemoryReferencesResult {
  candidates: number;
  accepted: number;
  rejected: number;
  saved: number;
  results: MemoryReferenceResult[];
  usage?: NormalizedAiUsage;
}

function trimForPrompt(value: string | null | undefined, max = 4000): string {
  const text = value?.trim() ?? "";
  return text.length > max ? `${text.slice(0, max - 1)}...` : text;
}

function isMemoryKind(value: unknown): value is MemoryKind {
  return typeof value === "string" && MEMORY_KINDS.includes(value as MemoryKind);
}

function looksLikeSecret(value: string): boolean {
  return [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/i,
    /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/i,
    /\b(?:api[_-]?key|secret|password|token)\s*[:=]\s*["']?[A-Za-z0-9._~+/=-]{12,}/i,
    /\bsk-[A-Za-z0-9_-]{12,}/i,
  ].some((pattern) => pattern.test(value));
}

export function normalizeAgentMemoryCandidate(
  raw: RawAgentMemoryCandidate,
): AgentRunMemoryCandidate | null {
  if (raw.save === false) return null;

  const content = raw.content?.replace(/\s+/g, " ").trim() ?? "";
  const topic = raw.topic?.trim() ?? "";
  const title = raw.title?.replace(/\s+/g, " ").trim() ?? topic;
  const confidence =
    typeof raw.confidence === "number" && Number.isFinite(raw.confidence)
      ? raw.confidence
      : 0;
  const kind = isMemoryKind(raw.kind) ? raw.kind : "fact";

  if (confidence < MIN_AUTO_MEMORY_CONFIDENCE) return null;
  if (!topic || topic.length > 160) return null;
  if (!content || content.length < 20) return null;
  if (looksLikeSecret(content)) return null;

  return {
    title: title || topic,
    topic,
    kind,
    content,
    confidence,
  };
}

export function filterAgentMemoryCandidates(
  raw: RawAgentMemoryCandidate[],
): AgentRunMemoryCandidate[] {
  return raw
    .map((candidate) => normalizeAgentMemoryCandidate(candidate))
    .filter((candidate): candidate is AgentRunMemoryCandidate => !!candidate)
    .slice(0, MAX_AUTO_MEMORY_CANDIDATES);
}

function buildAgentMemoryExtractionPayload(
  input: AgentRunMemoryExtractionInput,
) {
  return {
    taskTitle: trimForPrompt(input.taskTitle, 500),
    projectName: trimForPrompt(input.projectName, 200),
    taskDescription: trimForPrompt(input.taskDescription, 1500),
    summary: trimForPrompt(input.summary, 2500),
    agentName: input.agentName ?? null,
    runComments: (input.runComments ?? [])
      .map((comment) => trimForPrompt(comment, 1000))
      .filter(Boolean)
      .slice(-5),
  };
}

export function buildAgentMemoryExtractionPrompt(
  input: AgentRunMemoryExtractionInput,
): string {
  const payload = {
    ...buildAgentMemoryExtractionPayload(input),
  };
  return [
    "Return at most two memory candidates.",
    "For every saved candidate, use:",
    "- confidence >= 0.75 only when the fact is stable and supported by the run",
    "- Keep topic as a stable ASCII slug like project:<slug>:<kind>:<specific-subject>",
    "- Write title and content in the user's dominant language from the task, summary, and comments; if mixed, prefer the user's latest instruction language",
    "- concise content written for future agents",
    "If there is no durable reusable memory, return an empty candidates array.",
    "",
    JSON.stringify(payload, null, 2),
  ].join("\n");
}

export async function extractAgentRunMemoryCandidates(
  model: LanguageModel,
  input: AgentRunMemoryExtractionInput,
): Promise<{
  candidates: RawAgentMemoryCandidate[];
  usage?: NormalizedAiUsage;
}> {
  const result = await generateObject({
    model,
    schema: extractionSchema,
    temperature: 0,
    maxRetries: 0,
    abortSignal: AbortSignal.timeout(20_000),
    system:
      "Extract only durable project memory from an agent run. Save nothing for transient progress, unchecked guesses, TODOs, or secrets. Prefer decisions, workflows, architecture, conventions, pitfalls, and user preferences that future runs should reuse.",
    prompt: buildAgentMemoryExtractionPrompt(input),
  });

  const usage = normalizeGenerateObjectUsage(result);
  return {
    candidates: result.object.candidates,
    ...(usage ? { usage } : {}),
  };
}

export async function saveAgentRunMemoryReferences(
  workspace: MemoryWorkspace,
  params: SaveAgentRunMemoryReferencesParams,
): Promise<SaveAgentRunMemoryReferencesResult> {
  if (!params.projectId || !params.summary.trim()) {
    return { candidates: 0, accepted: 0, rejected: 0, saved: 0, results: [] };
  }

  const extraction = params.extractCandidates
    ? { candidates: await params.extractCandidates(params) }
    : params.model
      ? await extractAgentRunMemoryCandidates(params.model, params)
      : { candidates: [] };
  const rawCandidates = extraction.candidates;
  const accepted = filterAgentMemoryCandidates(rawCandidates);
  const results: MemoryReferenceResult[] = [];

  for (const candidate of accepted) {
    const result = await saveMemoryReference(workspace, {
      projectId: params.projectId,
      projectName: params.projectName,
      title: candidate.title,
      topic: candidate.topic,
      kind: candidate.kind,
      content: candidate.content,
      sourceTaskId: params.taskId ?? null,
      agentId: params.agentId ?? null,
      agentTaskId: params.agentTaskId ?? null,
      agentName: params.agentName ?? null,
    });
    results.push(result);
  }

  return {
    candidates: rawCandidates.length,
    accepted: accepted.length,
    rejected: rawCandidates.length - accepted.length,
    saved: results.length,
    results,
    ...(extraction.usage ? { usage: extraction.usage } : {}),
  };
}
