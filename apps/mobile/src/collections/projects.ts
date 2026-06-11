import "../lib/crypto-polyfill";

import { createProjectsCollection } from "@liaoran/shared/collections/projects";
import { api } from "../api/client";
import { offlineRuntime } from "../offline/runtime";
import { queryClient } from "../query-client";

export type { ProjectWithRole } from "@liaoran/shared/collections/projects";

export const projectsCollection = createProjectsCollection({ api, queryClient, offline: offlineRuntime });
