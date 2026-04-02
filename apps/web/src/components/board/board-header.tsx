import { Separator } from "@/components/ui/separator";
import { useProjects } from "@/hooks/use-projects";
import type { Board } from "@liaoran/shared";
import { ChevronRight } from "lucide-react";
import { Link, useParams } from "react-router";

export function BoardHeader({ board }: { board: Board }) {
  const { projectId } = useParams();
  const { data: projects } = useProjects();
  const project = projects?.find((p) => p.id === projectId);

  return (
    <div className="flex items-center gap-2 border-b border-border px-6 py-3">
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
      <h2 className="text-sm font-semibold">{board.name}</h2>
      <Separator orientation="vertical" className="mx-2 h-4" />
      <span className="text-xs text-muted-foreground">Board</span>
    </div>
  );
}
