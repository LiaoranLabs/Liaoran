import { LocalFirstProvider } from "@liaoran/shared";
import { setAgentResolvers } from "@liaoran/shared/agent/name-resolvers";

import {
  getAgentName,
  getProjectName,
  getTaskTitle,
} from "@/components/agent/tools/resolve-names";
import { localDb, offlineRuntime } from "@/offline/runtime";
import { AppShell } from "./app-shell";
import { SpaceBoundary } from "./space-boundary";

setAgentResolvers({ getTaskTitle, getProjectName, getAgentName });

const localFirstContext = { db: localDb, sync: offlineRuntime };

export function ProtectedAppShell() {
  return (
    <SpaceBoundary>
      <LocalFirstProvider value={localFirstContext}>
        <AppShell />
      </LocalFirstProvider>
    </SpaceBoundary>
  );
}
