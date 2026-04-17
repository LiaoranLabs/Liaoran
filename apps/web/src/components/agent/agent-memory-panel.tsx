import { useState, useEffect } from "react";
import { Brain, Plus, Trash2, Pencil, FileText, FolderOpen, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useI18n } from "@/lib/i18n";
import {
  useAgentMemories,
  useAgentMemory,
  useCreateAgentMemory,
  useUpdateAgentMemory,
  useDeleteAgentMemory,
  useOpenAgentMemoryDir,
  useRefreshAgentMemories,
  type AgentMemoryEntry,
} from "@/hooks/use-agent-memories";

const TYPE_COLORS: Record<string, string> = {
  project: "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200",
  feedback: "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200",
  reference: "bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200",
  context: "bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-200",
};

function getMemoryTypeLabel(t: (key: "memory.filterProject" | "memory.filterFeedback" | "memory.filterReference" | "memory.filterContext") => string, type: string) {
  switch (type) {
    case "project":
      return t("memory.filterProject");
    case "feedback":
      return t("memory.filterFeedback");
    case "reference":
      return t("memory.filterReference");
    case "context":
      return t("memory.filterContext");
    default:
      return type;
  }
}

interface AgentMemoryPanelProps {
  agentId: string;
  projectId?: string;
}

export function AgentMemoryPanel({ agentId, projectId }: AgentMemoryPanelProps) {
  const { t } = useI18n();
  const [showCreate, setShowCreate] = useState(false);
  const [editingMemory, setEditingMemory] = useState<AgentMemoryEntry | null>(null);
  const [typeFilter, setTypeFilter] = useState<string>("all");

  const { data, isLoading } = useAgentMemories(agentId, projectId);
  const memories = data?.memories ?? [];
  const filtered =
    typeFilter === "all"
      ? memories
      : memories.filter((m) => m.type === typeFilter);
  const openDir = useOpenAgentMemoryDir(agentId, projectId);
  const refreshMemories = useRefreshAgentMemories(agentId, projectId);

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Brain className="size-4" />
          <h3 className="text-sm font-medium">{t("memory.title")}</h3>
          <Badge variant="secondary" className="text-xs">
            {memories.length}
          </Badge>
          <Button
            size="icon-xs"
            variant="ghost"
            title={t("memory.refresh")}
            disabled={refreshMemories.isPending}
            onClick={() => refreshMemories.mutate()}
          >
            <RefreshCw className={`size-3.5 ${refreshMemories.isPending ? "animate-spin" : ""}`} />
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
        <div className="flex flex-wrap items-center gap-2">
          <Select value={typeFilter} onValueChange={setTypeFilter}>
            <SelectTrigger className="h-7 w-28 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("memory.filterAll")}</SelectItem>
              <SelectItem value="project">{t("memory.filterProject")}</SelectItem>
              <SelectItem value="feedback">{t("memory.filterFeedback")}</SelectItem>
              <SelectItem value="reference">{t("memory.filterReference")}</SelectItem>
              <SelectItem value="context">{t("memory.filterContext")}</SelectItem>
            </SelectContent>
          </Select>
          <Button size="xs" variant="outline" onClick={() => setShowCreate(true)}>
            <Plus className="size-3" />
            {t("memory.add")}
          </Button>
        </div>
      </div>

      {isLoading ? (
        <div className="text-sm text-muted-foreground">{t("memory.loading")}</div>
      ) : filtered.length === 0 ? (
        <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
          {t("memory.empty")}
        </div>
      ) : (
        <div className="space-y-1">
          {filtered.map((memory) => (
            <MemoryRow
              key={memory.filename}
              memory={memory}
              agentId={agentId}
              projectId={projectId}
              onOpenDir={() => openDir.mutate()}
              onEdit={() => setEditingMemory(memory)}
            />
          ))}
        </div>
      )}

      {showCreate && (
        <MemoryFormDialog
          agentId={agentId}
          projectId={projectId}
          onClose={() => setShowCreate(false)}
        />
      )}

      {editingMemory && (
        <MemoryFormDialog
          agentId={agentId}
          projectId={projectId}
          existing={editingMemory}
          onClose={() => setEditingMemory(null)}
        />
      )}
    </div>
  );
}

function MemoryRow({
  memory,
  agentId,
  projectId,
  onOpenDir,
  onEdit,
}: {
  memory: AgentMemoryEntry;
  agentId: string;
  projectId?: string;
  onOpenDir: () => void;
  onEdit: () => void;
}) {
  const { t } = useI18n();
  const deleteMutation = useDeleteAgentMemory(agentId, projectId);

  return (
    <div className="group flex min-w-0 items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted/50">
      <FileText className="size-3.5 shrink-0 text-muted-foreground" />
      <button
        className="min-w-0 flex-1 text-left"
        onClick={onOpenDir}
      >
        <div className="truncate font-medium">{memory.name}</div>
        <div className="truncate text-muted-foreground">{memory.description}</div>
      </button>
      <Badge
        variant="secondary"
        className={`max-w-[7rem] truncate text-[10px] shrink-0 ${TYPE_COLORS[memory.type] ?? ""}`}
      >
        {getMemoryTypeLabel(t, memory.type)}
      </Badge>
      <div className="flex shrink-0 gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
        <Button size="icon-xs" variant="ghost" onClick={onEdit}>
          <Pencil className="size-3" />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          onClick={() => {
            if (confirm(`${t("memory.deleteConfirmPrefix")}${memory.name}${t("memory.deleteConfirmMiddle")}${t("memory.deleteConfirmSuffix")}`)) {
              deleteMutation.mutate(memory.filename);
            }
          }}
        >
          <Trash2 className="size-3" />
        </Button>
      </div>
    </div>
  );
}

function MemoryFormDialog({
  agentId,
  projectId,
  existing,
  onClose,
}: {
  agentId: string;
  projectId?: string;
  existing?: AgentMemoryEntry;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(existing?.name ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [type, setType] = useState<string>(existing?.type ?? "project");
  const [content, setContent] = useState("");

  const createMutation = useCreateAgentMemory(agentId, projectId);
  const updateMutation = useUpdateAgentMemory(agentId, projectId);

  // If editing, load full content
  const { data: fullMemory } = useAgentMemory(
    agentId,
    existing?.filename ?? "",
    projectId
  );

  // Set content when full memory loads
  const [contentLoaded, setContentLoaded] = useState(!existing);

  useEffect(() => {
    if (fullMemory && !contentLoaded) {
      setContent(fullMemory.content);
      setContentLoaded(true);
    }
  }, [fullMemory, contentLoaded]);

  const handleSubmit = () => {
    const data = { name, description, type, content };
    if (existing) {
      updateMutation.mutate(
        { filename: existing.filename, ...data },
        { onSuccess: onClose }
      );
    } else {
      createMutation.mutate(data, { onSuccess: onClose });
    }
  };

  const isPending = createMutation.isPending || updateMutation.isPending;

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {existing ? t("memory.editTitle") : t("memory.addTitle")}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <Input
            placeholder={t("memory.namePlaceholder")}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Input
            placeholder={t("memory.descriptionPlaceholder")}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <Select value={type} onValueChange={setType}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="project">{t("memory.filterProject")}</SelectItem>
              <SelectItem value="feedback">{t("memory.filterFeedback")}</SelectItem>
              <SelectItem value="reference">{t("memory.filterReference")}</SelectItem>
              <SelectItem value="context">{t("memory.filterContext")}</SelectItem>
            </SelectContent>
          </Select>
          <Textarea
            placeholder={t("memory.contentPlaceholder")}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={8}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("memory.cancel")}
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={!name || !description || !content || isPending}
          >
            {isPending ? t("agent.saving") : existing ? t("memory.update") : t("memory.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
