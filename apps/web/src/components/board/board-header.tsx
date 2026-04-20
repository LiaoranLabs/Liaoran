import { ActivitySparkline } from "@/components/board/activity-sparkline";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useUpdateBoard } from "@/hooks/use-boards";
import { useProjects } from "@/hooks/use-projects";
import { useI18n } from "@/lib/i18n";
import type { Board } from "@liaoran/shared";
import type { BoardCardFilters } from "@/stores/ui";
import { Archive, MoreHorizontal, Search, SlidersHorizontal, X } from "lucide-react";
import { useNavigate, useParams } from "react-router";

const BOARD_STATUS_FILTERS = [
  "all",
  "draft",
  "ready",
  "in_progress",
  "discussion",
  "blocked",
  "done",
] as const;

const BOARD_STATUS_LABEL_KEYS = {
  draft: "board.status.draft",
  ready: "board.status.ready",
  in_progress: "board.status.in_progress",
  discussion: "board.status.discussion",
  blocked: "board.status.blocked",
  done: "board.status.done",
} as const;

type BoardStatusFilter = Exclude<(typeof BOARD_STATUS_FILTERS)[number], "all">;

export function BoardHeader({
  board,
  showArchived,
  onToggleArchived,
  filters,
  assigneeOptions,
  onFiltersChange,
  onResetFilters,
}: {
  board: Board;
  showArchived?: boolean;
  onToggleArchived?: () => void;
  filters: BoardCardFilters;
  assigneeOptions: Array<{ id: string; name: string }>;
  onFiltersChange: (filters: Partial<BoardCardFilters>) => void;
  onResetFilters: () => void;
}) {
  const { projectId } = useParams();
  const navigate = useNavigate();
  const { t } = useI18n();
  const { data: projects } = useProjects();
  const project = projects?.find((p) => p.id === projectId);
  const updateBoard = useUpdateBoard();

  const hasActiveFilters =
    filters.search.trim().length > 0 || filters.status !== "all" || filters.assigneeId !== "all";

  function handleArchive() {
    if (!confirm(`${t("board.archiveBoardConfirmPrefix")}${board.name}${t("board.archiveBoardConfirmMiddle")}${t("board.archiveBoardConfirmSuffix")}`)) {
      return;
    }
    updateBoard.mutate({ boardId: board.id, archived: true });
    navigate(`/projects/${projectId}`);
  }

  return (
    <div>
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

      <div className="flex flex-wrap items-center gap-2 border-b border-border px-6 py-3">
        <div className="flex min-w-[15rem] flex-1 items-center gap-2 rounded-md border border-input bg-[rgba(255,255,255,0.02)] px-3">
          <Search className="h-4 w-4 text-muted-foreground" />
          <Input
            value={filters.search}
            onChange={(event) => onFiltersChange({ search: event.target.value })}
            placeholder={t("board.filter.searchPlaceholder")}
            aria-label={t("board.filter.search")}
            className="h-8 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
          />
        </div>

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <SlidersHorizontal className="h-3.5 w-3.5" />
          {t("board.filter.label")}
        </div>

        <Select
          value={filters.status}
          onValueChange={(value) => onFiltersChange({ status: value as BoardCardFilters["status"] })}
        >
          <SelectTrigger className="h-8 w-[10.5rem] text-xs">
            <SelectValue placeholder={t("board.filter.status")} />
          </SelectTrigger>
          <SelectContent>
            {BOARD_STATUS_FILTERS.map((status) => (
              <SelectItem key={status} value={status}>
                {status === "all"
                  ? t("board.filter.statusAny")
                  : t(BOARD_STATUS_LABEL_KEYS[status as BoardStatusFilter])}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={filters.assigneeId}
          onValueChange={(value) => onFiltersChange({ assigneeId: value })}
        >
          <SelectTrigger className="h-8 w-[11rem] text-xs">
            <SelectValue placeholder={t("board.filter.assignee")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("board.filter.assigneeAny")}</SelectItem>
            <SelectItem value="none">{t("board.filter.assigneeNone")}</SelectItem>
            {assigneeOptions.map((assignee) => (
              <SelectItem key={assignee.id} value={assignee.id}>
                {assignee.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Button
          size="xs"
          variant="ghost"
          onClick={onResetFilters}
          disabled={!hasActiveFilters}
        >
          <X className="h-3.5 w-3.5" />
          {t("board.filter.reset")}
        </Button>
      </div>
    </div>
  );
}
