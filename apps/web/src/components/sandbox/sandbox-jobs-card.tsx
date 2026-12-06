import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { SANDBOX_JOB_STATUS_LABEL_KEYS, type SandboxJobOutput } from "@liaoran/shared/agent/sandbox-tools";
import { useSandboxJobOutput, useSandboxJobs } from "@liaoran/shared/hooks/use-sandbox";
import { api } from "@/api/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useCurrentSpace } from "@/hooks/use-spaces";
import { useI18n } from "@/lib/i18n";

function JobOutput({ data }: { data: SandboxJobOutput }) {
  const { t } = useI18n();
  return (
    <div className="min-w-0 space-y-2">
      {(["stdout", "stderr"] as const).map((stream) => data[stream] && (
        <div key={stream}>
          <p className="mb-1 text-xs font-medium text-muted-foreground">{stream}</p>
          <pre className="max-h-64 overflow-auto whitespace-pre rounded-md border border-border bg-muted/20 p-2 font-mono text-xs">
            {data[stream]}
          </pre>
        </div>
      ))}
      {!data.stdout && !data.stderr && (
        <p className="text-xs text-muted-foreground">{t("terminal.tool.noOutput")}</p>
      )}
      {data.truncated && (
        <p className="text-xs text-muted-foreground">{t("terminal.tool.truncated")}</p>
      )}
    </div>
  );
}

export function SandboxJobsList({ tenantId }: { tenantId: string | null }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const { jobs, stopJob } = useSandboxJobs({
    api,
    queryClient,
    tenantId,
    enabled: true,
    keepJobId: expandedId,
  });
  const openJobId = jobs.data?.some((job) => job.jobId === expandedId) ? expandedId : null;
  const output = useSandboxJobOutput({ api, queryClient, tenantId, jobId: openJobId });

  return (
    <>
      {stopJob.isError && (
        <p role="alert" className="mb-2 text-sm text-destructive">
          {t("sandbox.jobs.stopError")}
        </p>
      )}
      {jobs.isError && (
        <p role="alert" className="mb-2 text-sm text-destructive">
          {t("sandbox.jobs.loadError")}
        </p>
      )}
      {jobs.isLoading && <p className="text-sm text-muted-foreground">{t("common.loading")}</p>}
      {jobs.data?.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("sandbox.jobs.empty")}</p>
      )}
      {!!jobs.data?.length && (
        <ul className="min-w-0 divide-y divide-border">
          {jobs.data.map((job) => {
            const requestingStop = stopJob.isPending && stopJob.variables === job.jobId;
            const status = requestingStop ? "stopping" : job.status;
            const expanded = job.jobId === openJobId;
            return (
              <li key={job.jobId} className="space-y-2 py-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono text-xs" title={job.command}>{job.command}</p>
                    <p className="text-xs text-muted-foreground" title={job.jobId}>
                      {new Date(job.startedAt).toLocaleString()}
                    </p>
                  </div>
                  <Badge aria-live="polite" variant={status === "running" ? "default" : "secondary"}>
                    {t(SANDBOX_JOB_STATUS_LABEL_KEYS[status])}
                  </Badge>
                  <Button size="sm" variant="ghost" aria-expanded={expanded} onClick={() => setExpandedId(expanded ? null : job.jobId)}>
                    {t("sandbox.jobs.output")}
                  </Button>
                  {job.status === "running" && (
                    <Button size="sm" variant="destructive" disabled={stopJob.isPending} onClick={() => stopJob.mutate(job.jobId)}>
                      {t("sandbox.panel.stop")}
                    </Button>
                  )}
                </div>
                {expanded && (
                  <>
                    {output.isLoading && <p className="text-xs text-muted-foreground">{t("common.loading")}</p>}
                    {output.isError && <p role="alert" className="text-xs text-destructive">{t("sandbox.jobs.outputError")}</p>}
                    {output.data && <JobOutput data={output.data} />}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

export function SandboxJobsCard() {
  const { t } = useI18n();
  const { canWrite, space } = useCurrentSpace();
  if (!canWrite) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("sandbox.jobs.title")}</CardTitle>
      </CardHeader>
      <CardContent>
        <SandboxJobsList tenantId={space?.id ?? null} />
      </CardContent>
    </Card>
  );
}
