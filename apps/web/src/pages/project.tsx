import { Button } from "@/components/ui/button";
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
import { useBoards, useCreateBoard } from "@/hooks/use-boards";
import { useProjects } from "@/hooks/use-projects";
import { POSITION_GAP } from "@liaoran/shared";
import { LayoutGrid, Plus } from "lucide-react";
import { useState } from "react";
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
  const { data: projects } = useProjects();
  const project = projects?.find((p) => p.id === projectId);
  const { data: boards, isLoading } = useBoards(projectId ?? "");
  const createBoard = useCreateBoard();
  const [name, setName] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);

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
      <div className="mb-6 flex items-center justify-between">
        <h2 className="text-2xl font-bold">{project?.name ?? "Project"}</h2>
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger asChild>
            <Button>
              <Plus className="mr-2 h-4 w-4" />
              New Board
            </Button>
          </DialogTrigger>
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
              <Card className="group transition-all duration-150 hover:border-primary/30 hover:shadow-md hover:shadow-primary/5">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <LayoutGrid className="h-5 w-5 text-primary/70" />
                    {board.name}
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
