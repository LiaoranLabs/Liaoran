import { Brain, FileText, FolderOpen, RefreshCw, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  useAgentMemories,
  useDeleteAgentMemory,
  useOpenAgentMemoryDir,
  useRefreshAgentMemories,
  type AgentMemoryEntry,
} from "@/hooks/use-agent-memories";
import { useI18n } from "@/lib/i18n";
import type { TranslationKey } from "@/locales/schema";

const TYPE_LABEL_KEYS: Record<AgentMemoryEntry["type"], TranslationKey> = {
  project: "memory.type.project",
  feedback: "memory.type.feedback",
  reference: "memory.type.reference",
  context: "memory.type.context",
};

export function AgentMemoryPanel({ agentId }: { agentId: string }) {
  const { t } = useI18n();
  const { data, isLoading } = useAgentMemories(agentId);
  const memories = data?.memories ?? [];
  const openDir = useOpenAgentMemoryDir(agentId);
  const refresh = useRefreshAgentMemories(agentId);

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex items-center gap-2">
        <Brain className="size-4 text-primary" />
        <h3 className="text-sm font-medium">{t("agentDetail.memory")}</h3>
        <Badge variant="secondary" className="text-xs">
          {memories.length}
        </Badge>
        <div className="ml-auto flex items-center gap-1">
          <Button
            size="icon-xs"
            variant="ghost"
            title={t("memory.refresh")}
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
            title={t("memory.openDirectory")}
            onClick={() => openDir.mutate()}
          >
            <FolderOpen className="size-3.5" />
          </Button>
        </div>
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : memories.length === 0 ? (
        <div className="rounded-md border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
          {t("memory.empty")}
        </div>
      ) : (
        <div className="space-y-1">
          {memories.map((entry) => (
            <MemoryRow
              key={entry.filename}
              entry={entry}
              agentId={agentId}
              onOpenDir={() => openDir.mutate()}
              typeLabel={t(TYPE_LABEL_KEYS[entry.type])}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function MemoryRow({
  entry,
  agentId,
  onOpenDir,
  typeLabel,
}: {
  entry: AgentMemoryEntry;
  agentId: string;
  onOpenDir: () => void;
  typeLabel: string;
}) {
  const { t } = useI18n();
  const del = useDeleteAgentMemory(agentId);

  function confirmDelete() {
    if (
      window.confirm(
        t("memory.deleteConfirm").replace("{name}", entry.name),
      )
    ) {
      del.mutate(entry.filename);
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
        <div className="flex items-center gap-2 truncate font-medium">
          <span className="truncate">{entry.name}</span>
          <Badge variant="outline" className="shrink-0 text-[10px]">
            {typeLabel}
          </Badge>
        </div>
        {entry.description && (
          <div className="truncate text-xs text-muted-foreground">
            {entry.description}
          </div>
        )}
      </button>
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100"
        onClick={confirmDelete}
        disabled={del.isPending}
      >
        <Trash2 className="size-3" />
      </Button>
    </div>
  );
}
