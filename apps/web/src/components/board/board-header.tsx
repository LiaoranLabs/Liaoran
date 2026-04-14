import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useUpdateBoard } from "@/hooks/use-boards";
import { useProjects } from "@/hooks/use-projects";
import { ProposalInbox } from "@/components/proposals/proposal-inbox";
import { ActivitySparkline } from "@/components/board/activity-sparkline";
import { PageHeader } from "@/components/layout/page-header";
import type { Board } from "@liaoran/shared";
import { Archive, MoreHorizontal } from "lucide-react";
import { useNavigate, useParams } from "react-router";

export function BoardHeader({
  board,
  showArchived,
  onToggleArchived,
}: {
  board: Board;
  showArchived?: boolean;
  onToggleArchived?: () => void;
}) {
  const { projectId } = useParams();
  const navigate = useNavigate();
  const { data: projects } = useProjects();
  const project = projects?.find((p) => p.id === projectId);
  const updateBoard = useUpdateBoard();

  function handleArchive() {
    if (!confirm(`Archive board "${board.name}" and all its lists and cards?`)) return;
    updateBoard.mutate({ boardId: board.id, archived: true });
    navigate(`/projects/${projectId}`);
  }

  return (
    <PageHeader
      breadcrumbs={project ? [{ label: project.name, to: `/projects/${projectId}` }] : []}
      title={board.name}
      onRename={(newName) => updateBoard.mutate({ boardId: board.id, name: newName })}
      badge="Board"
      actions={
        <>
          {onToggleArchived && (
            <Button
              variant={showArchived ? "secondary" : "ghost"}
              size="sm"
              onClick={onToggleArchived}
            >
              <Archive className="mr-2 h-4 w-4" />
              {showArchived ? "Hide Archived" : "Show Archived"}
            </Button>
          )}
          <ActivitySparkline boardId={board.id} />
          {projectId && <ProposalInbox projectId={projectId} />}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-xs">
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={handleArchive}>
                <Archive className="h-4 w-4" />
                Archive Board
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
    />
  );
}
