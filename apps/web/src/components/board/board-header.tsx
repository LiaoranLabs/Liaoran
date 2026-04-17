import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useUpdateBoard } from "@/hooks/use-boards";
import { useProjects } from "@/hooks/use-projects";
import { ActivitySparkline } from "@/components/board/activity-sparkline";
import { PageHeader } from "@/components/layout/page-header";
import { useI18n } from "@/lib/i18n";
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
  const { t } = useI18n();
  const { data: projects } = useProjects();
  const project = projects?.find((p) => p.id === projectId);
  const updateBoard = useUpdateBoard();

  function handleArchive() {
    if (!confirm(`${t("board.archiveBoardConfirmPrefix")}${board.name}${t("board.archiveBoardConfirmMiddle")}${t("board.archiveBoardConfirmSuffix")}`)) {
      return;
    }
    updateBoard.mutate({ boardId: board.id, archived: true });
    navigate(`/projects/${projectId}`);
  }

  return (
    <PageHeader
      breadcrumbs={project ? [{ label: project.name, to: `/projects/${projectId}` }] : []}
      title={board.name}
      onRename={(newName) => updateBoard.mutate({ boardId: board.id, name: newName })}
      badge={t("board.badge")}
      actions={
        <>
          {onToggleArchived && (
            <Button
              variant={showArchived ? "secondary" : "ghost"}
              size="sm"
              onClick={onToggleArchived}
            >
              <Archive className="mr-2 h-4 w-4" />
              {showArchived ? t("board.hideArchived") : t("board.showArchived")}
            </Button>
          )}
          <ActivitySparkline boardId={board.id} />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-xs">
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={handleArchive}>
                <Archive className="h-4 w-4" />
                {t("board.archiveBoard")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
    />
  );
}
