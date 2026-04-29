import { FileText, FolderOpen, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  useAgentSkills,
  useDeleteAgentSkill,
  useOpenAgentSkillsDir,
  useRefreshAgentSkills,
  type AgentSkillEntry,
} from "@/hooks/use-agent-skills";
import { useI18n } from "@/lib/i18n";

export function AgentSkillsPanel({ agentId }: { agentId: string }) {
  const { t } = useI18n();
  const { data, isLoading } = useAgentSkills(agentId);
  const skills = data?.skills ?? [];
  const openDir = useOpenAgentSkillsDir(agentId);
  const refresh = useRefreshAgentSkills(agentId);

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex items-center gap-2">
        <Sparkles className="size-4 text-primary" />
        <h3 className="text-sm font-medium">{t("skills.title")}</h3>
        <Badge variant="secondary" className="text-xs">
          {skills.length}
        </Badge>
        <div className="ml-auto flex items-center gap-1">
          <Button
            size="icon-xs"
            variant="ghost"
            title={t("skills.refresh")}
            disabled={refresh.isPending}
            onClick={() => refresh.mutate()}
          >
            <RefreshCw
              className={`size-3.5 ${refresh.isPending ? "animate-spin" : ""}`}
            />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            title={t("skills.openDirectory")}
            onClick={() => openDir.mutate()}
          >
            <FolderOpen className="size-3.5" />
          </Button>
        </div>
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : skills.length === 0 ? (
        <div className="rounded-md border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
          {t("skills.empty")}
        </div>
      ) : (
        <div className="space-y-1">
          {skills.map((skill) => (
            <SkillRow
              key={skill.filename}
              skill={skill}
              agentId={agentId}
              onOpenDir={() => openDir.mutate()}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function SkillRow({
  skill,
  agentId,
  onOpenDir,
}: {
  skill: AgentSkillEntry;
  agentId: string;
  onOpenDir: () => void;
}) {
  const { t } = useI18n();
  const del = useDeleteAgentSkill(agentId);

  function confirmDelete() {
    if (window.confirm(t("skills.deleteConfirm").replace("{name}", skill.name))) {
      del.mutate(skill.name);
    }
  }

  return (
    <div className="group flex min-w-0 items-start gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted/50">
      <FileText className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      <button
        type="button"
        className="min-w-0 flex-1 text-left"
        onClick={onOpenDir}
      >
        <div className="truncate font-medium">{skill.name}</div>
        <div className="truncate text-xs text-muted-foreground">
          {skill.description}
        </div>
      </button>
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100"
        onClick={confirmDelete}
      >
        <Trash2 className="size-3" />
      </Button>
    </div>
  );
}
