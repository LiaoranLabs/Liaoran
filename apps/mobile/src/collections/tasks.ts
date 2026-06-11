// Must precede the createTasksCollection() call below — TanStack DB calls
// crypto.randomUUID() at construction time, but Hermes lacks globalThis.crypto.
// Importing here (not just in _layout.tsx) guarantees the polyfill runs
// regardless of which route file Metro evaluates first.
import "../lib/crypto-polyfill";

import { createTasksCollection } from "@liaoran/shared/collections/tasks";
import { api } from "../api/client";
import { offlineRuntime } from "../offline/runtime";
import { queryClient } from "../query-client";

// Re-export the filter type for mobile consumers.
export type { TasksFilter } from "@liaoran/shared/collections/tasks";

export const tasksCollection = createTasksCollection({ api, queryClient, offline: offlineRuntime });
