import {
  type BackofficeReport,
  type BackofficeReportStatus,
} from "@liaoran/shared";
import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { BackofficeShell } from "@/components/backoffice/backoffice-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useBackofficeReports,
  useReviewBackofficeReport,
} from "@/hooks/use-backoffice";
import { formatDate } from "@/lib/backoffice-format";
import { useI18n } from "@/lib/i18n";

const STATUSES: BackofficeReportStatus[] = ["open", "reviewed"];

export default function BackofficeReportsPage() {
  return (
    <BackofficeShell>
      <Reports />
    </BackofficeShell>
  );
}

function Reports() {
  const { t } = useI18n();
  const [status, setStatus] = useState<BackofficeReportStatus>("open");
  const reports = useBackofficeReports(status);

  return (
    <>
      <div className="flex gap-1">
        {STATUSES.map((option) => (
          <Button
            key={option}
            size="sm"
            variant={option === status ? "secondary" : "ghost"}
            aria-pressed={option === status}
            onClick={() => setStatus(option)}
          >
            {t(`backoffice.reports.${option}`)}
          </Button>
        ))}
      </div>
      {reports.isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : reports.isError ? (
        <div className="rounded-lg border p-4 text-sm text-destructive">
          {t("backoffice.loadFailed")}
        </div>
      ) : reports.data?.length ? (
        <div className="space-y-3">
          {reports.data.map((report) => (
            <ReportCard key={report.id} report={report} />
          ))}
        </div>
      ) : (
        <div className="rounded-lg border p-4 text-sm text-muted-foreground">
          {t("backoffice.reports.empty")}
        </div>
      )}
    </>
  );
}

function ReportCard({ report }: { report: BackofficeReport }) {
  const { t } = useI18n();
  const review = useReviewBackofficeReport();

  return (
    <article className="space-y-2 rounded-lg border p-3 text-sm">
      <header className="flex flex-wrap items-center gap-2">
        <Badge>{report.reason}</Badge>
        <Badge variant="outline">
          {t(
            report.commentId
              ? "backoffice.reports.source.comment"
              : "backoffice.reports.source.agentRun",
          )}
        </Badge>
        <span className="text-xs text-muted-foreground">
          {formatDate(report.createdAt)}
        </span>
        <span className="text-xs text-muted-foreground">
          {t("backoffice.reports.reporter")}:{" "}
          <Link
            to={`/backoffice/users/${encodeURIComponent(report.userId)}`}
            className="underline underline-offset-2"
          >
            {report.userEmail ?? report.userId}
          </Link>
        </span>
        <div className="ml-auto">
          {report.reviewedAt ? (
            <span className="text-xs text-muted-foreground">
              {t("backoffice.reports.reviewedAt")}:{" "}
              {formatDate(report.reviewedAt)}
            </span>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={review.isPending}
              onClick={() =>
                review.mutate(report.id, {
                  onError: () =>
                    toast.error(t("backoffice.reports.reviewFailed")),
                })
              }
            >
              {t("backoffice.reports.markReviewed")}
            </Button>
          )}
        </div>
      </header>
      {report.details ? (
        <ReportText
          label={t("backoffice.reports.details")}
          text={report.details}
        />
      ) : null}
      <ReportText
        label={t("backoffice.reports.content")}
        text={report.content}
      />
    </article>
  );
}

function ReportText({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <div className="text-xs font-semibold uppercase text-muted-foreground">
        {label}
      </div>
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/40 p-2 font-sans text-sm">
        {text}
      </pre>
    </div>
  );
}
