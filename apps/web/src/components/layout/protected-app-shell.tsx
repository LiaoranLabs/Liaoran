import { CollectionProvider } from "@liaoran/shared";
import { setAgentResolvers } from "@liaoran/shared/agent/tool-format";

import {
  getAgentName,
  getProjectName,
  getTaskTitle,
} from "@/components/agent/tools/resolve-names";
import { commentsCollection, loadCommentsForTask } from "@/collections/comments";
import { labelsCollection } from "@/collections/labels";
import { projectsCollection } from "@/collections/projects";
import { sectionsCollection } from "@/collections/sections";
import { tasksCollection } from "@/collections/tasks";
import { AppShell } from "./app-shell";

setAgentResolvers({ getTaskTitle, getProjectName, getAgentName });

const collectionContext = {
  tasks: tasksCollection,
  projects: projectsCollection,
  sections: sectionsCollection,
  labels: labelsCollection,
  comments: commentsCollection,
  loaders: { loadCommentsForTask },
};

export function ProtectedAppShell() {
  return (
    <CollectionProvider value={collectionContext}>
      <AppShell />
    </CollectionProvider>
  );
}
