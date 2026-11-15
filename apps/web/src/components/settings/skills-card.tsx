import { useCurrentSpace } from "@/hooks/use-spaces";
import { FolderUp, RefreshCw, Sparkles, Upload } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import {
  planUploadLimits,
  type WorkspaceUploadLimitViolation,
} from "@liaoran/shared/files/workspace-upload";
import { UpgradeDialog } from "@/components/billing/upgrade-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatSize } from "@/components/projects/project-file-tree.helpers";
import { useBillingUsage } from "@/hooks/use-billing-usage";
import { useUploadWorkspaceFiles } from "@/hooks/use-workspace-files";
import { showQuotaAwareErrorToast } from "@/lib/billing-errors";
import { useWorkspaceSkills } from "@/hooks/use-workspace-skills";
import type { TranslationKey } from "@liaoran/shared/locales";
import { useI18n } from "@/lib/i18n";
import {
  getWorkspaceUploadLimitViolationForFiles,
  type WorkspaceUploadFile,
} from "@/lib/workspace-upload";
import {
  WORKSPACE_SKILLS_DIR,
  prepareSkillDirectoryUploadFiles,
  prepareSkillFileUpload,
} from "@/lib/workspace-skills";

export function SkillsCard() {
  const { canWrite } = useCurrentSpace();
  const { t } = useI18n();
  const qc = useQueryClient();
  const skills = useWorkspaceSkills();
  const upload = useUploadWorkspaceFiles();
  const billingUsage = useBillingUsage();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const directoryInputRef = useRef<HTMLInputElement>(null);
  const [upgradePrompt, setUpgradePrompt] = useState<string | null>(null);

  const skillsBlocked = billingUsage.data?.features.skills === false;
  const pickOrUpgrade = (open: () => void) => {
    if (skillsBlocked) {
      setUpgradePrompt(t("billing.limit.featureNotInPlan"));
      return;
    }
    open();
  };

  const setDirectoryInputRef = useCallback((node: HTMLInputElement | null) => {
    directoryInputRef.current = node;
    if (!node) return;
    node.setAttribute("webkitdirectory", "");
    node.setAttribute("directory", "");
  }, []);

  function submitUpload(files: WorkspaceUploadFile[]) {
    if (!canWrite) return;
    if (files.length === 0 || upload.isPending) return;
    const violation = getWorkspaceUploadLimitViolationForFiles(
      files,
      billingUsage.data
        ? planUploadLimits(billingUsage.data.quotas)
        : undefined,
    );
    if (violation) {
      toast.error(formatUploadLimitViolation(t, violation));
      return;
    }

    upload.mutate(
      {
        dir: WORKSPACE_SKILLS_DIR,
        files,
        conflict: "overwrite",
      },
      {
        onSuccess: (res) => {
          qc.invalidateQueries({ queryKey: ["workspace-skills"] });
          toast.success(
            t("settings.skills.uploadSuccess").replace(
              "{count}",
              String(res.written.length),
            ),
          );
        },
        onError: (e) =>
          showQuotaAwareErrorToast(
            t,
            e,
            t("settings.skills.uploadFailed").replace(
              "{error}",
              e instanceof Error ? e.message : String(e),
            ),
          ),
      },
    );
  }

  async function handleSkillFileUpload(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    const violation = getWorkspaceUploadLimitViolationForFiles(
      [file],
      billingUsage.data
        ? planUploadLimits(billingUsage.data.quotas)
        : undefined,
    );
    if (violation) {
      toast.error(formatUploadLimitViolation(t, violation));
      return;
    }
    try {
      submitUpload([await prepareSkillFileUpload(file)]);
    } catch (e) {
      toast.error(
        t("settings.skills.uploadFailed").replace(
          "{error}",
          e instanceof Error ? e.message : String(e),
        ),
      );
    }
  }

  function handleSkillDirectoryUpload(files: FileList | null) {
    if (!files) return;
    submitUpload(prepareSkillDirectoryUploadFiles(Array.from(files)));
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="size-5 text-primary" />
              {t("settings.skills")}
              <Badge variant="secondary">
                {String(skills.data?.length ?? 0)}
              </Badge>
            </CardTitle>
            <CardDescription>{t("settings.skillsDescription")}</CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => skills.refetch()}
              disabled={skills.isFetching}
              title={t("settings.skills.refresh")}
            >
              <RefreshCw
                className={skills.isFetching ? "size-4 animate-spin" : "size-4"}
              />
              {t("settings.skills.refresh")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => pickOrUpgrade(() => fileInputRef.current?.click())}
              disabled={!canWrite || upload.isPending}
            >
              <Upload className="size-4" />
              {t("settings.skills.uploadFile")}
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() =>
                pickOrUpgrade(() => directoryInputRef.current?.click())
              }
              disabled={!canWrite || upload.isPending}
            >
              <FolderUp className="size-4" />
              {t("settings.skills.uploadDirectory")}
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {skills.isLoading ? (
          <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
        ) : (skills.data?.length ?? 0) === 0 ? (
          <div className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">
            {t("settings.skills.none")}
          </div>
        ) : (
          skills.data?.map((skill) => (
            <Link
              key={skill.id}
              to={`/workspace?path=${encodeURIComponent(skill.path)}`}
              className="block rounded-md border border-border px-4 py-3 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <div className="flex min-w-0 items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium">
                    {skill.name}
                  </div>
                  <div className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                    {skill.description}
                  </div>
                </div>
                <Badge variant="outline">
                  {t("settings.skills.installed")}
                </Badge>
              </div>
              <div className="mt-2 truncate font-mono text-[11px] text-muted-foreground">
                {skill.path}
              </div>
            </Link>
          ))
        )}
      </CardContent>

      <input
        ref={fileInputRef}
        type="file"
        accept=".md,text/markdown"
        className="hidden"
        aria-label={t("settings.skills.uploadFile")}
        onChange={(e) => {
          void handleSkillFileUpload(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={setDirectoryInputRef}
        type="file"
        multiple
        className="hidden"
        aria-label={t("settings.skills.uploadDirectory")}
        onChange={(e) => {
          handleSkillDirectoryUpload(e.target.files);
          e.target.value = "";
        }}
      />
      <UpgradeDialog
        open={upgradePrompt !== null}
        onOpenChange={(o) => {
          if (!o) setUpgradePrompt(null);
        }}
        description={upgradePrompt ?? ""}
      />
    </Card>
  );
}

function formatUploadLimitViolation(
  t: (key: TranslationKey) => string,
  violation: WorkspaceUploadLimitViolation,
): string {
  switch (violation.code) {
    case "too_many_files":
      return t("workspace.uploadRejected.tooManyFiles").replace(
        "{max}",
        String(violation.max),
      );
    case "file_too_large":
      return t("workspace.uploadRejected.fileTooLarge")
        .replace("{name}", violation.name)
        .replace("{size}", formatSize(violation.size))
        .replace("{max}", formatSize(violation.max));
    case "total_too_large":
      return t("workspace.uploadRejected.totalTooLarge")
        .replace("{size}", formatSize(violation.size))
        .replace("{max}", formatSize(violation.max));
    case "path_too_deep":
      return t("workspace.uploadRejected.pathTooDeep")
        .replace("{name}", violation.name)
        .replace("{depth}", String(violation.depth))
        .replace("{max}", String(violation.max));
    case "path_too_long":
      return t("workspace.uploadRejected.pathTooLong")
        .replace("{name}", violation.name)
        .replace("{length}", String(violation.length))
        .replace("{max}", String(violation.max));
  }
}
