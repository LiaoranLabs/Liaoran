import { Sparkles, Trash2, FileText, FolderOpen, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useI18n } from "@/lib/i18n";
import {
  useAgentSkills,
  useOpenAgentSkillsDir,
  useRefreshAgentSkills,
  useDeleteAgentSkill,
  type AgentSkillEntry,
} from "@/hooks/use-agent-skills";

interface AgentSkillsPanelProps {
  agentId: string;
  projectId?: string;
}

export function AgentSkillsPanel({ agentId, projectId }: AgentSkillsPanelProps) {
  const { t } = useI18n();
  const { data, isLoading } = useAgentSkills(agentId, projectId);
  const skills = data?.skills ?? [];
  const openDir = useOpenAgentSkillsDir(agentId, projectId);
  const refreshSkills = useRefreshAgentSkills(agentId, projectId);

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex items-center gap-2">
        <Sparkles className="size-4" />
        <h3 className="text-sm font-medium">{t("skills.agentTitle")}</h3>
        <Badge variant="secondary" className="text-xs">
          {skills.length}
        </Badge>
        <Button
          size="icon-xs"
          variant="ghost"
          title={t("skills.refresh")}
          disabled={refreshSkills.isPending}
          onClick={() => refreshSkills.mutate()}
        >
          <RefreshCw className={`size-3.5 ${refreshSkills.isPending ? "animate-spin" : ""}`} />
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

      {isLoading ? (
        <div className="text-sm text-muted-foreground">{t("skills.loading")}</div>
      ) : skills.length === 0 ? (
        <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
          {t("skills.empty")}
        </div>
      ) : (
        <div className="space-y-1">
          {skills.map((skill) => (
            <SkillRow
              key={skill.filename}
              skill={skill}
              agentId={agentId}
              projectId={projectId}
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
  projectId,
  onOpenDir,
}: {
  skill: AgentSkillEntry;
  agentId: string;
  projectId?: string;
  onOpenDir: () => void;
}) {
  const { t } = useI18n();
  const deleteMutation = useDeleteAgentSkill(agentId, projectId);

  return (
    <div className="group flex min-w-0 items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted/50">
      <FileText className="size-3.5 shrink-0 text-muted-foreground" />
      <button
        className="min-w-0 flex-1 text-left"
        onClick={onOpenDir}
      >
        <div className="truncate font-medium">{skill.name}</div>
        <div className="truncate text-muted-foreground">{skill.description}</div>
      </button>
      <Button
        size="icon-xs"
        variant="ghost"
        className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100"
        onClick={() => {
          if (confirm(`${t("skills.deleteConfirmPrefix")}${skill.name}${t("skills.deleteConfirmMiddle")}${t("skills.deleteConfirmSuffix")}`)) {
            deleteMutation.mutate(skill.name);
          }
        }}
      >
        <Trash2 className="size-3" />
      </Button>
    </div>
  );
}
