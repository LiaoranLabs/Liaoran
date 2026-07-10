/**
 * Global upload progress widget — renders the upload-manager's job
 * list as a fixed bottom-right card on EVERY page (mounted in
 * app-shell), so uploads started on the workspace page stay visible
 * after navigating away. Hidden when no jobs exist; finished rows
 * auto-clear (the manager owns that timing).
 */
import { useSyncExternalStore } from "react";
import { AlertCircle, Check, Loader2 } from "lucide-react";
import {
  getUploadJobs,
  subscribeUploads,
  type UploadJob,
} from "@/lib/upload-manager";
import { formatSize } from "@/components/projects/project-file-tree.helpers";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function UploadProgress() {
  const { t } = useI18n();
  const jobs = useSyncExternalStore(subscribeUploads, getUploadJobs);
  if (jobs.length === 0) return null;
  const activeCount = jobs.filter(
    (j) => j.status === "queued" || j.status === "uploading",
  ).length;
  return (
    <div className="fixed bottom-4 right-4 z-50 w-80 rounded-lg border bg-background p-3 shadow-lg">
      <div className="mb-2 text-xs font-medium text-muted-foreground">
        {activeCount > 0
          ? t("uploadWidget.uploading").replace("{count}", String(activeCount))
          : t("uploadWidget.finished")}
      </div>
      <div className="flex max-h-56 flex-col gap-2 overflow-y-auto">
        {jobs.map((job) => (
          <UploadRow key={job.id} job={job} />
        ))}
      </div>
    </div>
  );
}

function UploadRow({ job }: { job: UploadJob }) {
  const pct =
    job.total > 0 ? Math.min(100, Math.round((job.loaded / job.total) * 100)) : 0;
  return (
    <div className="text-xs">
      <div className="flex items-center gap-1.5">
        {job.status === "error" ? (
          <AlertCircle className="h-3 w-3 shrink-0 text-destructive" />
        ) : job.status === "done" || job.status === "skipped" ? (
          <Check className="h-3 w-3 shrink-0 text-muted-foreground" />
        ) : (
          <Loader2 className="h-3 w-3 shrink-0 animate-spin text-muted-foreground" />
        )}
        <span className="min-w-0 flex-1 truncate">{job.name}</span>
        <span className="shrink-0 text-muted-foreground/70">
          {job.status === "error"
            ? job.error
            : job.total > 0
              ? `${formatSize(job.loaded)} / ${formatSize(job.total)}`
              : null}
        </span>
      </div>
      {(job.status === "uploading" || job.status === "queued") && (
        <div className="mt-1 h-1 overflow-hidden rounded bg-muted">
          <div
            className={cn("h-full rounded bg-primary transition-[width]")}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}
    </div>
  );
}
