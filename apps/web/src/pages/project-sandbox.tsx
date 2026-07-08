import { Box } from "lucide-react";
import { Link, useParams } from "react-router";
import { WorkbenchPage } from "@/components/sandbox/workbench-page";
import { Button } from "@/components/ui/button";
import { useBillingUsage } from "@/hooks/use-billing-usage";
import { useProject } from "@/hooks/use-projects";
import { useProjectSandbox } from "@/hooks/use-sandbox";
import { useI18n } from "@/lib/i18n";
import { useUiStore } from "@/stores/ui";

export default function ProjectSandboxPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { t } = useI18n();
  const { data: project } = useProject(projectId ?? "");
  const sandbox = useProjectSandbox(projectId ?? null);
  const billingUsage = useBillingUsage();
  const requestBillingPlans = useUiStore((s) => s.requestBillingPlans);
  if (!projectId) return null;
  // Sandbox is a paid feature — show an upgrade CTA in place of the
  // workbench (an in-page prompt, not a modal, so the user isn't stranded).
  if (billingUsage.data?.features.sandbox === false) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <Box className="h-10 w-10 text-muted-foreground/60" />
        <p className="text-sm font-medium">{t("billing.limit.upgradeTitle")}</p>
        <p className="text-xs text-muted-foreground">
          {t("billing.limit.featureNotInPlan")}
        </p>
        <Button
          size="sm"
          render={<Link to="/settings/billing" />}
          onClick={() => requestBillingPlans()}
        >
          {t("billing.upgradeNow")}
        </Button>
      </div>
    );
  }
  // No workbench: don't mount the page (its reviving calls would 403);
  // point at the create flow in project settings instead.
  if (!sandbox.isLoading && !sandbox.entry) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <Box className="h-10 w-10 text-muted-foreground/60" />
        <p className="text-sm font-medium">
          {t("sandbox.project.notCreatedTitle")}
        </p>
        <p className="text-xs text-muted-foreground">
          {t("sandbox.project.notCreatedHint")}
        </p>
        <Button
          size="sm"
          variant="outline"
          render={<Link to={`/projects/${projectId}/settings`} />}
        >
          {t("projectSettings.title")}
        </Button>
      </div>
    );
  }
  return (
    <WorkbenchPage
      target={{ projectId }}
      title={t("sandbox.project.open")}
      backTo={`/projects/${projectId}`}
      backLabel={project?.name ?? t("projects.title")}
    />
  );
}
