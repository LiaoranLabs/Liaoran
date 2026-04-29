import { Bot, Plus, Sparkles, X } from "lucide-react";
import { useMemo, useState } from "react";
import { AgentFormDialog } from "@/components/settings/agent-form-dialog";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useAgents } from "@/hooks/use-agents";
import {
  useAttachProjectAgent,
  useProjectAgents,
  useRemoveProjectAgent,
} from "@/hooks/use-project-agents";
import { useI18n } from "@/lib/i18n";

export function ProjectTeamPanel({ projectId }: { projectId: string }) {
  const { t } = useI18n();
  const { data: members = [] } = useProjectAgents(projectId);
  const { data: allAgents = [] } = useAgents();
  const attach = useAttachProjectAgent(projectId);
  const remove = useRemoveProjectAgent(projectId);
  const [open, setOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);

  const memberIds = useMemo(
    () => new Set(members.map((m) => m.agentId)),
    [members],
  );
  const candidates = useMemo(
    () => allAgents.filter((a) => !memberIds.has(a.id)),
    [allAgents, memberIds],
  );

  return (
    <div className="flex items-center gap-2 border-b border-border px-6 py-3">
      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {t("projectTeam.title")}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        {members.length === 0 ? (
          <span className="text-xs text-muted-foreground">
            {t("projectTeam.empty")}
          </span>
        ) : (
          members.map((m) => {
            const isBound = !!(
              m.agent.botConfig?.provider && m.agent.botConfig?.model
            );
            return (
              <div
                key={m.agentId}
                className={`group inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs ${
                  isBound
                    ? "border-border bg-background"
                    : "border-amber-500/40 bg-amber-500/10 text-amber-400"
                }`}
              >
                <Bot className="h-3 w-3" />
                <span>{m.agent.name}</span>
                <button
                  type="button"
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
                  disabled={remove.isPending}
                  className="opacity-0 transition group-hover:opacity-100 hover:text-destructive"
                  title={t("projectTeam.remove")}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })
        )}
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button size="sm" variant="ghost" className="h-7">
              <Plus className="h-3.5 w-3.5" />
              {t("projectTeam.add")}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-64 p-1">
            {candidates.length === 0 ? (
              <p className="px-3 py-2 text-xs text-muted-foreground">
                {t("projectTeam.allAdded")}
              </p>
            ) : (
              candidates.map((agent) => (
                <button
                  key={agent.id}
                  type="button"
                  onClick={() => {
                    attach.mutate(agent.id, {
                      onSuccess: () => setOpen(false),
                    });
                  }}
                  disabled={attach.isPending}
                  className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-accent"
                >
                  <Bot className="h-4 w-4 text-primary" />
                  <span className="flex-1">{agent.name}</span>
                  <span className="text-[10px] text-muted-foreground">
                    {agent.botConfig?.persona ?? "—"}
                  </span>
                </button>
              ))
            )}
            <div className="my-1 h-px bg-border" />
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setCreateOpen(true);
              }}
              className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm text-primary hover:bg-accent"
            >
              <Sparkles className="h-4 w-4" />
              {t("projectTeam.createNew")}
            </button>
          </PopoverContent>
        </Popover>
      </div>

      <AgentFormDialog
        mode="create"
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(agent) => {
          // Auto-attach the freshly-created agent to this project so the
          // team picker doesn't need a second step.
          attach.mutate(agent.id);
        }}
      />
    </div>
  );
}
