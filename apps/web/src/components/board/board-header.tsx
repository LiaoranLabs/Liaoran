import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { useUpdateBoard } from "@/hooks/use-boards";
import { useProjects } from "@/hooks/use-projects";
import { ProposalInbox } from "@/components/proposals/proposal-inbox";
import { ActivitySparkline } from "@/components/board/activity-sparkline";
import type { Board } from "@liaoran/shared";
import { Archive, ChevronRight, MoreHorizontal, Pencil } from "lucide-react";
import { useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

export function BoardHeader({ board }: { board: Board }) {
  const { projectId } = useParams();
  const navigate = useNavigate();
  const { data: projects } = useProjects();
  const project = projects?.find((p) => p.id === projectId);
  const updateBoard = useUpdateBoard();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(board.name);
  const inputRef = useRef<HTMLInputElement>(null);

  function startEditing() {
    setName(board.name);
    setEditing(true);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  }

  function commitRename() {
    if (!editing) return;
    const trimmed = name.trim();
    if (trimmed && trimmed !== board.name) {
      updateBoard.mutate({ boardId: board.id, name: trimmed });
    }
    setEditing(false);
  }

  function handleArchive() {
    if (!confirm(`Archive board "${board.name}" and all its lists and cards?`)) return;
    updateBoard.mutate({ boardId: board.id, archived: true });
    navigate(`/projects/${projectId}`);
  }

  return (
    <div className="flex flex-1 items-center gap-2 border-b border-border px-6 py-3">
      {project && (
        <>
          <Link
            to={`/projects/${projectId}`}
            className="text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            {project.name}
          </Link>
          <ChevronRight className="h-3 w-3 text-muted-foreground" />
        </>
      )}
      {editing ? (
        <Input
          ref={inputRef}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitRename}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitRename();
            if (e.key === "Escape") setEditing(false);
          }}
          className="h-7 w-48 text-sm font-semibold"
        />
      ) : (
        <h2
          className="group flex cursor-pointer items-center gap-1.5 text-sm font-semibold"
          onDoubleClick={startEditing}
          title="Double-click to rename"
        >
          {board.name}
          <Pencil className="h-3 w-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
        </h2>
      )}
      <Separator orientation="vertical" className="mx-2 h-4" />
      <span className="text-xs text-muted-foreground">Board</span>

      <div className="ml-auto flex items-center gap-2">
        <ActivitySparkline boardId={board.id} />
        {projectId && <ProposalInbox projectId={projectId} />}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-xs">
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={startEditing}>
              <Pencil className="h-4 w-4" />
              Rename
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={handleArchive}>
              <Archive className="h-4 w-4" />
              Archive Board
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}
