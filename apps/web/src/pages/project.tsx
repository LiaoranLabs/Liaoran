import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/layout/page-header";
import { useBoards, useCreateBoard, useUpdateBoard } from "@/hooks/use-boards";
import { useProjects } from "@/hooks/use-projects";
import { useI18n } from "@/lib/i18n";
import { POSITION_GAP } from "@liaoran/shared";
import { Archive, LayoutGrid, Plus, Settings2 } from "lucide-react";
import { useUiStore } from "@/stores/ui";
import { Link, useParams } from "react-router";

function BoardsLoading() {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: 3 }).map((_, i) => (
        <Card key={i}>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Skeleton className="h-5 w-5 rounded" />
              <Skeleton className="h-5 w-28" />
            </div>
          </CardHeader>
        </Card>
      ))}
    </div>
  );
}

export default function ProjectPage() {
  const { projectId } = useParams();
  const { t } = useI18n();
  const { data: projects } = useProjects();
  const project = projects?.find((p) => p.id === projectId);
  const showArchived = useUiStore((s) => s.showArchived);
  const toggleShowArchived = useUiStore((s) => s.toggleShowArchived);
  const { data: boards, isLoading } = useBoards(projectId ?? "", showArchived);
  const createBoard = useCreateBoard();
  const updateBoard = useUpdateBoard();

  return (
    <div className="flex h-full flex-col">
      {project?.archivedAt && (
        <div className="flex items-center gap-2 border-b border-muted-foreground/30 bg-muted/50 px-6 py-2 text-sm text-muted-foreground">
          <Archive className="h-4 w-4" />
          {t("project.archivedBanner")}
        </div>
      )}
      <PageHeader
        title={project?.name ?? t("project.fallbackTitle")}
        badge={t("project.badge")}
        actions={
          <>
            <Button
              variant={showArchived ? "secondary" : "ghost"}
              size="sm"
              onClick={toggleShowArchived}
            >
              <Archive className="mr-2 h-4 w-4" />
              {showArchived ? t("project.hideArchived") : t("project.showArchived")}
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link to={`/projects/${projectId}/settings`}>
                <Settings2 className="mr-2 h-4 w-4" />
                {t("project.settings")}
              </Link>
            </Button>
          </>
        }
      />

      <div className="flex-1 overflow-auto p-6">
        {isLoading ? (
          <BoardsLoading />
        ) : boards?.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border py-12">
            <LayoutGrid className="mb-4 h-10 w-10 text-muted-foreground" />
            <p className="mb-2 text-lg font-medium">{t("project.noBoardsTitle")}</p>
            <p className="mb-4 text-sm text-muted-foreground">
              {t("project.noBoardsDescription")}
            </p>
            <Button
              onClick={() => {
                if (!projectId) return;
                createBoard.mutate({ projectId, position: POSITION_GAP });
              }}
              disabled={createBoard.isPending}
            >
              <Plus className="mr-2 h-4 w-4" />
              {t("project.newBoard")}
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {boards?.map((board) => (
              <Link
                key={board.id}
                to={`/projects/${projectId}/boards/${board.id}`}
              >
                <Card className={`group transition-all duration-150 hover:border-primary/30 hover:shadow-md hover:shadow-primary/5 ${board.archivedAt ? "opacity-50" : ""}`}>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <LayoutGrid className="h-5 w-5 text-primary/70" />
                      {board.name}
                      {board.archivedAt && (
                        <>
                          <Badge variant="outline" className="text-xs opacity-70">{t("projects.archivedBadge")}</Badge>
                          <Button
                            variant="outline"
                            size="xs"
                            className="ml-auto"
                            onClick={(e) => {
                              e.preventDefault();
                              updateBoard.mutate({ boardId: board.id, archived: false });
                            }}
                          >
                            {t("project.unarchive")}
                          </Button>
                        </>
                      )}
                    </CardTitle>
                  </CardHeader>
                </Card>
              </Link>
            ))}
            <Card
              className="cursor-pointer border-dashed transition-all duration-150 hover:border-primary/30 hover:shadow-md hover:shadow-primary/5"
              onClick={() => {
                if (!projectId) return;
                const position = (boards?.length ?? 0) * POSITION_GAP;
                createBoard.mutate({ projectId, position });
              }}
            >
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-muted-foreground">
                  <Plus className="h-5 w-5" />
                  {t("project.newBoard")}
                </CardTitle>
              </CardHeader>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
