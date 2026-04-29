import { Bot, Pencil, UserPlus, X } from "lucide-react";
import { useMemo, useState } from "react";
import { AgentFormDialog } from "@/components/settings/agent-form-dialog";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useAgents, type AgentSummary } from "@/hooks/use-agents";
import {
  useAttachProjectAgent,
  useProjectAgents,
  useRemoveProjectAgent,
} from "@/hooks/use-project-agents";
import { useI18n } from "@/lib/i18n";

function formatPersona(persona?: string | null, fallback = "—") {
  if (!persona) return fallback;
  return persona
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function ProjectTeamManager({ projectId }: { projectId: string }) {
  const { t } = useI18n();
  const { data: members = [] } = useProjectAgents(projectId);
  const { data: allAgents = [] } = useAgents();
  const attach = useAttachProjectAgent(projectId);
  const remove = useRemoveProjectAgent(projectId);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<AgentSummary | null>(null);

  const memberIds = useMemo(
    () => new Set(members.map((m) => m.agentId)),
    [members],
  );
  const candidates = useMemo(
    () => allAgents.filter((a) => !memberIds.has(a.id)),
    [allAgents, memberIds],
  );

  return (
    <div className="space-y-3">
      {members.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
          {t("projectTeam.empty")}
        </div>
      ) : (
        <div className="space-y-2">
          {members.map((m) => {
            const cfg = m.agent.botConfig;
            const isBound = !!(cfg?.provider && cfg?.model);
            return (
              <div
                key={m.agentId}
                className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Bot className="h-4.5 w-4.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">
                      {m.agent.name}
                    </div>
                    <div className="truncate text-xs text-muted-foreground">
                      {formatPersona(cfg?.persona)}
                      {" · "}
                      {isBound
                        ? `${cfg?.provider}/${cfg?.model}`
                        : t("projectTeam.notBound")}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 w-8 p-0"
                    title={t("projectTeam.editAgent")}
                    onClick={() => setEditing(m.agent)}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 w-8 p-0 hover:text-destructive"
                    title={t("projectTeam.remove")}
                    disabled={remove.isPending}
                    onClick={() => {
                      if (
                        window.confirm(
                          t("projectTeam.removeConfirm").replace(
                            "{name}",
                            m.agent.name,
                          ),
                        )
                      ) {
                        remove.mutate(m.agentId);
                      }
                    }}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {candidates.length > 0 && (
          <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
            <PopoverTrigger asChild>
              <Button size="sm" variant="outline">
                {t("projectTeam.add")}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-64 p-1">
              {candidates.map((agent) => (
                <button
                  key={agent.id}
                  type="button"
                  disabled={attach.isPending}
                  onClick={() => {
                    attach.mutate(agent.id, {
                      onSuccess: () => setPickerOpen(false),
                    });
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-accent"
                >
                  <Bot className="h-4 w-4 text-primary" />
                  <span className="flex-1 truncate">{agent.name}</span>
                  <span className="text-[10px] text-muted-foreground">
                    {agent.botConfig?.persona ?? "—"}
                  </span>
                </button>
              ))}
            </PopoverContent>
          </Popover>
        )}
        <Button size="sm" onClick={() => setCreating(true)}>
          <UserPlus className="h-4 w-4" />
          {t("projectTeam.createNew")}
        </Button>
      </div>

      {editing && (
        <AgentFormDialog
          key={`edit-${editing.id}`}
          mode="edit"
          agent={editing}
          open={!!editing}
          onOpenChange={(open) => {
            if (!open) setEditing(null);
          }}
        />
      )}

      <AgentFormDialog
        key="create"
        mode="create"
        open={creating}
        onOpenChange={setCreating}
        onCreated={(agent) => {
          attach.mutate(agent.id);
        }}
      />
    </div>
  );
}
