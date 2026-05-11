import { useQueryClient } from "@tanstack/react-query";
import { FileTree } from "@/components/projects/project-file-tree";
import {
  useAgentTaskFile,
  useAgentTaskFiles,
  useDeleteAgentTaskFile,
} from "@/hooks/use-agent-task-files";
import { FileViewer } from "@/components/projects/project-file-viewer";
import { useI18n } from "@/lib/i18n";

// Agent-task-scoped wrappers around the generic FileTree / FileViewer.
// The backend routes `/agents/tasks/:id/workspace/...` RPC through the
// LiaoranTaskAgent DO's SwitchableWorkspace, so when the run is bound
// to a project these views reflect the project workspace; otherwise
// they reflect the per-task scratch.

export function AgentTaskFileTree({
  agentTaskId,
  selectedPath,
  onSelectFile,
  showHeader = true,
  headerLabel,
}: {
  agentTaskId: string;
  selectedPath: string | null;
  onSelectFile: (path: string) => void;
  showHeader?: boolean;
  headerLabel?: string;
}) {
  const qc = useQueryClient();
  return (
    <FileTree
      useFiles={(dir) => useAgentTaskFiles(agentTaskId, dir)}
      onRefresh={() => {
        qc.invalidateQueries({ queryKey: ["agent-task-files", agentTaskId] });
        qc.invalidateQueries({ queryKey: ["agent-task-file", agentTaskId] });
      }}
      selectedPath={selectedPath}
      onSelectFile={onSelectFile}
      showHeader={showHeader}
      headerLabel={headerLabel}
    />
  );
}

export function AgentTaskFileViewer({
  agentTaskId,
  path,
  onClose,
}: {
  agentTaskId: string;
  path: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const query = useAgentTaskFile(agentTaskId, path);
  const del = useDeleteAgentTaskFile();
  function handleDelete() {
    if (del.isPending) return;
    if (!window.confirm(t("projectFiles.deleteConfirm"))) return;
    del.mutate({ agentTaskId, path }, { onSuccess: onClose });
  }
  return (
    <FileViewer
      path={path}
      query={query}
      onClose={onClose}
      onDelete={handleDelete}
    />
  );
}
