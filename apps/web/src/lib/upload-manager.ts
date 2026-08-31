import { extractErrorMessage } from "@liaoran/shared";
import { queryClient } from "@/query-client";

export interface UploadJob {
  id: string;

  name: string;
  loaded: number;
  total: number;
  status: "queued" | "uploading" | "done" | "skipped" | "error";
  error?: string;
}

export interface UploadItem {
  file: File;
  method: "PUT" | "POST";
  url: string;
  name: string;

  kind: "workspace" | "sandbox";
}

export interface UploadBatchInput {
  items: UploadItem[];

  invalidateKeys: unknown[][];

  messages: {
    success: (written: number, skipped: number) => string;
    error: (firstError: string) => string;
  };

  notify: (
    kind: "success" | "error",
    message: string,
    errorBody?: unknown,
  ) => void;
}

const MAX_CONCURRENT_UPLOADS = 3;
const CLEAR_DONE_MS = 4_000;
const CLEAR_ERROR_MS = 10_000;

interface QueueEntry {
  job: UploadJob;
  item: UploadItem;
  batch: Batch;
}

interface Batch {
  pending: number;
  written: number;
  skipped: number;
  errors: string[];

  firstErrorBody?: unknown;
  input: UploadBatchInput;
}

let jobs: UploadJob[] = [];
const queue: QueueEntry[] = [];
let active = 0;

let workspaceUploadActive = false;
let nextId = 1;
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of listeners) fn();
}

function patchJob(id: string, patch: Partial<UploadJob>): void {
  jobs = jobs.map((j) => (j.id === id ? { ...j, ...patch } : j));
  emit();
}

function removeJobLater(id: string, ms: number): void {
  setTimeout(() => {
    jobs = jobs.filter((j) => j.id !== id);
    emit();
  }, ms);
}

export function subscribeUploads(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getUploadJobs(): UploadJob[] {
  return jobs;
}

export function hasActiveUploads(): boolean {
  return jobs.some((j) => j.status === "queued" || j.status === "uploading");
}

export function enqueueUploadBatch(input: UploadBatchInput): void {
  const batch: Batch = {
    pending: input.items.length,
    written: 0,
    skipped: 0,
    errors: [],
    input,
  };
  for (const item of input.items) {
    const job: UploadJob = {
      id: `u${nextId++}`,
      name: item.name,
      loaded: 0,
      total: item.file.size,
      status: "queued",
    };
    jobs = [...jobs, job];
    queue.push({ job, item, batch });
  }
  emit();
  pump();
}

function takeNextUpload(): QueueEntry | undefined {
  const index = queue.findIndex(
    ({ item }) => item.kind !== "workspace" || !workspaceUploadActive,
  );
  if (index < 0) return undefined;
  return queue.splice(index, 1)[0];
}

function pump(): void {
  while (active < MAX_CONCURRENT_UPLOADS && queue.length > 0) {
    const entry = takeNextUpload();
    if (!entry) return;
    const workspaceUpload = entry.item.kind === "workspace";
    active += 1;
    if (workspaceUpload) workspaceUploadActive = true;
    void runUpload(entry).finally(() => {
      active -= 1;
      if (workspaceUpload) workspaceUploadActive = false;
      settleBatchMember(entry.batch);
      pump();
    });
  }
}

function settleBatchMember(batch: Batch): void {
  batch.pending -= 1;
  if (batch.pending > 0) return;
  const { input } = batch;
  for (const key of input.invalidateKeys) {
    void queryClient.invalidateQueries({ queryKey: key });
  }
  if (batch.errors.length > 0) {
    input.notify(
      "error",
      input.messages.error(batch.errors[0]!),
      batch.firstErrorBody,
    );
  } else {
    input.notify(
      "success",
      input.messages.success(batch.written, batch.skipped),
    );
  }
}

type UploadResponse = { skipped?: boolean; error?: string };

function markFail(
  job: UploadJob,
  batch: Batch,
  name: string,
  message: string,
  body?: unknown,
): void {
  if (batch.errors.length === 0) batch.firstErrorBody = body;
  batch.errors.push(`${name}: ${message}`);
  patchJob(job.id, { status: "error", error: message });
  removeJobLater(job.id, CLEAR_ERROR_MS);
}

function markSettled(job: UploadJob, batch: Batch, skipped: boolean): void {
  if (skipped) batch.skipped += 1;
  else batch.written += 1;
  patchJob(job.id, {
    status: skipped ? "skipped" : "done",
    loaded: job.total,
  });
  removeJobLater(job.id, CLEAR_DONE_MS);
}

function xhrSend(
  job: UploadJob,
  input: {
    method: string;
    url: string;
    file: File;
    contentType: string;
    withCredentials: boolean;
  },
): Promise<{ status: number; body: UploadResponse | null }> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open(input.method, input.url);
    xhr.withCredentials = input.withCredentials;
    xhr.setRequestHeader("Content-Type", input.contentType);

    let lastLoaded = 0;
    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable) return;
      if (e.loaded - lastLoaded < 262_144 && e.loaded !== e.total) return;
      lastLoaded = e.loaded;
      patchJob(job.id, { loaded: e.loaded, total: e.total });
    };
    xhr.onerror = () => resolve({ status: 0, body: null });
    xhr.onabort = () => resolve({ status: 0, body: null });
    xhr.onload = () => {
      let body: UploadResponse | null = null;
      try {
        body = JSON.parse(xhr.responseText) as UploadResponse;
      } catch {}
      resolve({ status: xhr.status, body });
    };
    xhr.send(input.file);
  });
}

async function runUpload({ job, item, batch }: QueueEntry): Promise<void> {
  patchJob(job.id, { status: "uploading" });
  const res = await xhrSend(job, {
    method: item.method,
    url: item.url,
    file: item.file,
    contentType: item.file.type || "application/octet-stream",
    withCredentials: true,
  });
  if (res.status < 200 || res.status >= 300) {
    markFail(
      job,
      batch,
      item.name,
      res.status === 0
        ? "network error"
        : extractErrorMessage(res.body, res.status),
      res.body,
    );
    return;
  }
  markSettled(job, batch, res.body?.skipped === true);
}

window.addEventListener("beforeunload", (e) => {
  if (!hasActiveUploads()) return;
  e.preventDefault();
});
