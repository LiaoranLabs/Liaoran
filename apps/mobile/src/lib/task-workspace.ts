import { createContext, useContext } from "react";

export interface TaskWorkspaceNavigation {
  taskId: string | null;
  openTask: (taskId: string) => void;
}

export const TaskWorkspaceContext =
  createContext<TaskWorkspaceNavigation | null>(null);

export function useTaskWorkspace(): TaskWorkspaceNavigation {
  const workspace = useContext(TaskWorkspaceContext);
  if (!workspace) throw new Error("TaskWorkspace is required");
  return workspace;
}
