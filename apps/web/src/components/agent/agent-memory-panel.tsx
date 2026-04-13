import { useState, useEffect } from "react";
import { Brain, Plus, Trash2, Pencil, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { MarkdownViewer } from "@/components/ui/markdown-viewer";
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
import {
  useAgentMemories,
  useAgentMemory,
  useCreateAgentMemory,
  useUpdateAgentMemory,
  useDeleteAgentMemory,
  type AgentMemoryEntry,
} from "@/hooks/use-agent-memories";

const TYPE_COLORS: Record<string, string> = {
  project: "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200",
  feedback: "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200",
  reference: "bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200",
  context: "bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-200",
};

interface AgentMemoryPanelProps {
  agentId: string;
  projectId?: string;
}

export function AgentMemoryPanel({ agentId, projectId }: AgentMemoryPanelProps) {
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [editingMemory, setEditingMemory] = useState<AgentMemoryEntry | null>(null);
  const [typeFilter, setTypeFilter] = useState<string>("all");

  const { data, isLoading } = useAgentMemories(agentId, projectId);
  const memories = data?.memories ?? [];
  const filtered =
    typeFilter === "all"
      ? memories
      : memories.filter((m) => m.type === typeFilter);

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Brain className="size-4" />
          <h3 className="text-sm font-medium">Agent Memory</h3>
          <Badge variant="secondary" className="text-xs">
            {memories.length}
          </Badge>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={typeFilter} onValueChange={setTypeFilter}>
            <SelectTrigger className="h-7 w-28 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All types</SelectItem>
              <SelectItem value="project">Project</SelectItem>
              <SelectItem value="feedback">Feedback</SelectItem>
              <SelectItem value="reference">Reference</SelectItem>
              <SelectItem value="context">Context</SelectItem>
            </SelectContent>
          </Select>
          <Button size="xs" variant="outline" onClick={() => setShowCreate(true)}>
            <Plus className="size-3" />
            Add
          </Button>
        </div>
      </div>

      {isLoading ? (
        <div className="text-sm text-muted-foreground">Loading memories...</div>
      ) : filtered.length === 0 ? (
        <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
          No memories yet. Agents will save memories as they work, or you can add them manually.
        </div>
      ) : (
        <div className="space-y-1">
          {filtered.map((memory) => (
            <MemoryRow
              key={memory.filename}
              memory={memory}
              agentId={agentId}
              projectId={projectId}
              onSelect={() => setSelectedFile(memory.filename)}
              onEdit={() => setEditingMemory(memory)}
            />
          ))}
        </div>
      )}

      {selectedFile && (
        <MemoryDetailDialog
          agentId={agentId}
          projectId={projectId}
          filename={selectedFile}
          onClose={() => setSelectedFile(null)}
        />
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
  onSelect,
  onEdit,
}: {
  memory: AgentMemoryEntry;
  agentId: string;
  projectId?: string;
  onSelect: () => void;
  onEdit: () => void;
}) {
  const deleteMutation = useDeleteAgentMemory(agentId, projectId);

  return (
    <div className="group flex min-w-0 items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted/50">
      <FileText className="size-3.5 shrink-0 text-muted-foreground" />
      <button
        className="min-w-0 flex-1 text-left"
        onClick={onSelect}
      >
        <div className="truncate font-medium">{memory.name}</div>
        <div className="truncate text-muted-foreground">{memory.description}</div>
      </button>
      <Badge
        variant="secondary"
        className={`max-w-[7rem] truncate text-[10px] shrink-0 ${TYPE_COLORS[memory.type] ?? ""}`}
      >
        {memory.type}
      </Badge>
      <div className="flex shrink-0 gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
        <Button size="icon-xs" variant="ghost" onClick={onEdit}>
          <Pencil className="size-3" />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          onClick={() => {
            if (confirm(`Delete memory "${memory.name}"?`)) {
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

function MemoryDetailDialog({
  agentId,
  projectId,
  filename,
  onClose,
}: {
  agentId: string;
  projectId?: string;
  filename: string;
  onClose: () => void;
}) {
  const { data: memory, isLoading } = useAgentMemory(agentId, filename, projectId);

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="flex max-h-[90vh] max-w-[calc(100%-1rem)] flex-col overflow-hidden p-4 sm:max-w-3xl sm:p-6 lg:max-w-4xl">
        <DialogHeader className="shrink-0 pr-8">
          <DialogTitle>{memory?.name ?? filename}</DialogTitle>
        </DialogHeader>
        {isLoading ? (
          <div className="text-sm text-muted-foreground">Loading...</div>
        ) : memory ? (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Badge
                variant="secondary"
                className={TYPE_COLORS[memory.type] ?? ""}
              >
                {memory.type}
              </Badge>
              <span className="min-w-0 break-words text-xs text-muted-foreground">
                {memory.description}
              </span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden rounded-md border bg-muted/30 p-3 sm:p-4">
              <MarkdownViewer
                content={memory.content}
                className="break-words text-sm"
              />
            </div>
          </div>
        ) : (
          <div className="text-sm text-muted-foreground">Memory not found.</div>
        )}
      </DialogContent>
    </Dialog>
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
  const [name, setName] = useState(existing?.name ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [type, setType] = useState(existing?.type ?? "project");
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
            {existing ? "Edit Memory" : "Add Memory"}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <Input
            placeholder="Memory name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Input
            placeholder="Short description (for the index)"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <Select value={type} onValueChange={setType}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="project">Project</SelectItem>
              <SelectItem value="feedback">Feedback</SelectItem>
              <SelectItem value="reference">Reference</SelectItem>
              <SelectItem value="context">Context</SelectItem>
            </SelectContent>
          </Select>
          <Textarea
            placeholder="Memory content (markdown)"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={8}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={!name || !description || !content || isPending}
          >
            {isPending ? "Saving..." : existing ? "Update" : "Create"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
