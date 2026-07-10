/**
 * Module-singleton upload manager: uploads run OUTSIDE any page
 * component, so SPA navigation never interrupts them, and XHR (not
 * fetch, which can't observe request bodies) reports per-file upload
 * progress to the global UploadProgress widget.
 *
 * One raw-body request per file (PUT /workspace/file/bytes or POST
 * /sandbox/.../upload) — same transport the old page-local mutations
 * used; only the owner of the request moved. Workspace PUTs remain
 * serial because conflict resolution and quota checks are sensitive to
 * concurrent writes; independent sandbox uploads may use all workers.
 * Query invalidation and the batch-completion toast live HERE, not in
 * the enqueuing page: the page may be unmounted by the time the batch
 * settles.
 *
 * A full page reload still aborts in-flight XHRs (nothing survives
 * the document) — a beforeunload warning covers that case.
 */
import { extractErrorMessage } from "@liaoran/shared";
import { queryClient } from "@/query-client";

export interface UploadJob {
  id: string;
  /** Display name — the file's upload-relative path. */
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
  /** Concurrency policy, not transport: workspace writes are serial
   *  (conflict resolution + quota are racy under concurrent writes);
   *  sandbox uploads may use all workers. */
  kind: "workspace" | "sandbox";
}

export interface UploadBatchInput {
  items: UploadItem[];
  /** Query keys to invalidate once the whole batch settles. */
  invalidateKeys: unknown[][];
  /** Batch-completion messages — built by the caller so i18n stays in
   *  React. `error` receives the FIRST failure's message. */
  messages: {
    success: (written: number, skipped: number) => string;
    error: (firstError: string) => string;
  };
  /** Fired with the toast body once the batch settles. On error,
   *  `errorBody` is the FIRST failure's parsed response JSON — pages
   *  feed it to showQuotaAwareErrorToast so quota failures keep their
   *  upgrade action. */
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
  /** Parsed response JSON of the first failure (quota details etc.). */
  firstErrorBody?: unknown;
  input: UploadBatchInput;
}

let jobs: UploadJob[] = [];
const queue: QueueEntry[] = [];
let active = 0;
// Workspace uploads are strictly serial — a boolean states the ≤1
// invariant directly.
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

/** Subscribe/getSnapshot pair for useSyncExternalStore. */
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
    input.notify("success", input.messages.success(batch.written, batch.skipped));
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

/** One XHR with upload progress wired to the job. status 0 = network
 *  error / abort. */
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
    // Throttle store commits: onprogress fires many times per second
    // per file and every patch rebuilds the jobs array + re-renders
    // the widget; sub-256KB deltas aren't visible in the UI anyway.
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
      } catch {
        // non-JSON body — status decides
      }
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

// A document unload is the one thing the manager can't survive —
// warn instead of silently killing in-flight uploads.
window.addEventListener("beforeunload", (e) => {
  if (!hasActiveUploads()) return;
  e.preventDefault();
});
