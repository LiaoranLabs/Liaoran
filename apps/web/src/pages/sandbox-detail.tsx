import { useParams } from "react-router";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { WorkbenchPage } from "@/components/sandbox/workbench-page";
import { sandboxDisplayName, useSandboxList } from "@/hooks/use-sandbox";
import { useI18n } from "@/lib/i18n";

/** Full workbench for one sandbox, reached from the sandboxes list.
 * By-key addressing. */
export default function SandboxDetailPage() {
  const { sandboxKey } = useParams<{ sandboxKey: string }>();
  const { t } = useI18n();
  const list = useSandboxList();
  const { data: projects = [] } = useProjects(true);
  if (!sandboxKey) return null;

  const entry = list.data?.find((e) => e.sandboxKey === sandboxKey);
  // While the list loads, fall back to the generic page title.
  const title = entry
    ? sandboxDisplayName(entry.projectId, projects)
    : t("sandbox.project.open");

  return (
    <WorkbenchPage
      target={{ sandboxKey }}
      title={title}
      backTo="/settings/sandboxes"
      backLabel={t("sandbox.settings.title")}
    />
  );
}
