import { Outlet } from "react-router";
import { AlertTriangle } from "lucide-react";
import { useCallback } from "react";
import { AgentTerminal } from "@/components/agent/agent-terminal";
import { CommandPalette } from "@/components/command-palette";
import { useWsConnection, useWsSubscription } from "@/hooks/use-ws";
import { useSettings } from "@/hooks/use-settings";
import { useI18n } from "@/lib/i18n";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useAgentChangesStore } from "@/stores/agent-changes";
import { useUiStore } from "@/stores/ui";
import type { WsServerMessage } from "@liaoran/shared";
import { Header } from "./header";
import { Sidebar } from "./sidebar";

export function AppShell() {
  useWsConnection();

  // Surface agent-driven task updates to the user: stash the diff and pop
  // open the task detail dialog so they can review and Undo if needed.
  const handleWs = useCallback((msg: WsServerMessage) => {
    if (msg.type !== "task.updated.byAgent") return;
    useAgentChangesStore.getState().push({
      taskId: msg.taskId,
      agentId: msg.agentId,
      agentTaskId: msg.agentTaskId,
      changes: msg.changes,
      ts: Date.now(),
    });
    useUiStore.getState().openTaskDetail(msg.taskId);
  }, []);
  useWsSubscription(handleWs);

  useI18n();
  const { data: settings } = useSettings();
  const sandboxDisabled = settings?.sandboxEnabled === false;

  return (
    <TooltipProvider>
      <div
        className={[
          "flex h-screen flex-col",
          sandboxDisabled ? "bg-[#120909] shadow-[inset_0_0_0_1px_rgba(127,29,29,0.5)]" : "",
        ].join(" ")}
      >
        <Header sandboxDisabled={sandboxDisabled} />
        {sandboxDisabled && (
          <div className="flex items-center gap-2 border-b border-[#7f1d1d]/60 bg-[#2a0f12] px-4 py-2 text-sm text-[#fecaca]">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>Sandbox disabled — agent shell tools will run with full system access.</span>
          </div>
        )}
        <div className="flex min-w-0 flex-1 overflow-hidden">
          <Sidebar />
          <main className="min-w-0 flex-1 overflow-auto">
            <Outlet />
          </main>
        </div>
        <AgentTerminal />
        <CommandPalette />
      </div>
    </TooltipProvider>
  );
}
