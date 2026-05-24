import { Tag } from "lucide-react";
import { Navigate, useParams } from "react-router";
import { FilteredTaskListView } from "@/components/filters/filtered-task-list-view";
import { useLabel, useLabelTasks } from "@/hooks/use-labels";
import { useProjects } from "@/hooks/use-projects";
import { taskOrderScope } from "@/lib/task-order-scopes";

export function LabelDetailPage() {
  const { labelName } = useParams<{ labelName: string }>();
  const { data: label, isError } = useLabel(labelName);
  const { data: tasks = [], isLoading: tasksLoading } = useLabelTasks(labelName);
  const { data: projects = [] } = useProjects();

  if (!labelName) return <Navigate to="/filters" replace />;
  if (isError) return <Navigate to="/filters" replace />;

  const title = (
    <span className="inline-flex items-center gap-2">
      <Tag
        className="h-5 w-5"
        style={label?.color ? { color: label.color } : undefined}
      />
      {label?.name ?? labelName}
    </span>
  );

  return (
    <FilteredTaskListView
      title={title}
      backTo="/filters"
      tasks={tasks}
      isLoading={tasksLoading}
      projects={projects}
      lockedScope={{ labelName }}
      orderScope={taskOrderScope.label(labelName)}
    />
  );
}
