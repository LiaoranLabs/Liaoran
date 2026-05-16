import { createTasksCollection } from "@liaoran/shared/collections/tasks";
import { api } from "../api/client";
import { queryClient } from "../query-client";

// Re-export the filter type for mobile consumers.
export type { TasksFilter } from "@liaoran/shared/collections/tasks";

export const tasksCollection = createTasksCollection({ api, queryClient });
