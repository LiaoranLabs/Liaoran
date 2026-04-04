import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useBoards, useCreateBoard, useUpdateBoard } from "@/hooks/use-boards";
import { useProjectAgents } from "@/hooks/use-project-agents";
import { useProjects, useUpdateProject } from "@/hooks/use-projects";
import { POSITION_GAP } from "@liaoran/shared";
import { useChatStore } from "@/stores/chat";
import { Archive, Bot, LayoutGrid, MessageSquare, Pencil, Plus, Settings2 } from "lucide-react";
import { useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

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
  const { data: projects } = useProjects();
  const project = projects?.find((p) => p.id === projectId);
  const [showArchived, setShowArchived] = useState(false);
  const { data: boards, isLoading } = useBoards(projectId ?? "", showArchived);
  const createBoard = useCreateBoard();
  const updateBoard = useUpdateBoard();
  const updateProject = useUpdateProject();
  const { data: agentAssignments = [] } = useProjectAgents(projectId ?? "");
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [projectName, setProjectName] = useState("");
  const nameInputRef = useRef<HTMLInputElement>(null);

  function startRename() {
    setProjectName(project?.name ?? "");
    setEditingName(true);
    requestAnimationFrame(() => {
      nameInputRef.current?.focus();
      nameInputRef.current?.select();
    });
  }

  function commitRename() {
    if (!editingName || !projectId) return;
    const trimmed = projectName.trim();
    if (trimmed && trimmed !== project?.name) {
      updateProject.mutate({ projectId, name: trimmed });
    }
    setEditingName(false);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !projectId) return;
    const position = (boards?.length ?? 0) * POSITION_GAP;
    await createBoard.mutateAsync({
      projectId,
      name: name.trim(),
      position,
    });
    setName("");
    setDialogOpen(false);
  }

  return (
    <div className="p-6">
      {project?.archivedAt && (
        <div className="mb-4 flex items-center gap-2 rounded-md border border-muted-foreground/30 bg-muted/50 px-4 py-2 text-sm text-muted-foreground">
          <Archive className="h-4 w-4" />
          This project is archived. Unarchive to make changes.
        </div>
      )}
      <div className="mb-6 flex items-center justify-between">
        {editingName ? (
          <Input
            ref={nameInputRef}
            value={projectName}
            onChange={(e) => setProjectName(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitRename();
              if (e.key === "Escape") setEditingName(false);
            }}
            className="h-9 w-64 text-2xl font-bold"
          />
        ) : (
          <h2
            className="group flex cursor-pointer items-center gap-2 text-2xl font-bold"
            onDoubleClick={startRename}
            title="Double-click to rename"
          >
            {project?.name ?? "Project"}
            <Pencil className="h-4 w-4 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
          </h2>
        )}
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <div className="flex items-center gap-2">
            {agentAssignments.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline">
                    <MessageSquare className="mr-2 h-4 w-4" />
                    Chat
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {agentAssignments.map((a) => (
                    <DropdownMenuItem
                      key={a.agentId}
                      onClick={() => useChatStore.getState().openChat(projectId!, a.agentId, a.agent.name)}
                    >
                      <Bot className="h-4 w-4" />
                      {a.agent.name}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <Button
              variant={showArchived ? "secondary" : "ghost"}
              size="sm"
              onClick={() => setShowArchived(!showArchived)}
            >
              <Archive className="mr-2 h-4 w-4" />
              {showArchived ? "Hide Archived" : "Show Archived"}
            </Button>
            <Button variant="outline" asChild>
              <Link to={`/projects/${projectId}/settings`}>
                <Settings2 className="mr-2 h-4 w-4" />
                Settings
              </Link>
            </Button>
            {project?.archivedAt ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  updateProject.mutate({ projectId: projectId!, archived: false });
                }}
              >
                <Archive className="mr-2 h-4 w-4" />
                Unarchive
              </Button>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground"
                onClick={() => {
                  if (!confirm(`Archive project "${project?.name}"? All boards, lists, and cards will be archived.`)) return;
                  updateProject.mutate({ projectId: projectId!, archived: true });
                  navigate("/projects");
                }}
              >
                <Archive className="mr-2 h-4 w-4" />
                Archive
              </Button>
            )}
            <DialogTrigger asChild>
              <Button>
                <Plus className="mr-2 h-4 w-4" />
                New Board
              </Button>
            </DialogTrigger>
          </div>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Create Board</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleCreate} className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <Label htmlFor="board-name">Board name</Label>
                <Input
                  id="board-name"
                  placeholder="My board"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoFocus
                />
              </div>
              <Button type="submit" disabled={createBoard.isPending}>
                Create
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      {isLoading ? (
        <BoardsLoading />
      ) : boards?.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border py-12">
          <LayoutGrid className="mb-4 h-10 w-10 text-muted-foreground" />
          <p className="mb-2 text-lg font-medium">No boards yet</p>
          <p className="mb-4 text-sm text-muted-foreground">
            Create your first board to start organizing tasks.
          </p>
          <Button onClick={() => setDialogOpen(true)}>
            <Plus className="mr-2 h-4 w-4" />
            New Board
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
                        <Badge variant="outline" className="text-xs opacity-70">Archived</Badge>
                        <Button
                          variant="outline"
                          size="xs"
                          className="ml-auto"
                          onClick={(e) => {
                            e.preventDefault();
                            updateBoard.mutate({ boardId: board.id, archived: false });
                          }}
                        >
                          Unarchive
                        </Button>
                      </>
                    )}
                  </CardTitle>
                </CardHeader>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
