import { useEffect } from "react";
import { Outlet, useNavigate } from "react-router";
import { AgentTerminal } from "@/components/agent/agent-terminal";
import { CommandPalette } from "@/components/command-palette";
import { KeyboardShortcutsDialog } from "@/components/keyboard-shortcuts";
import { TaskDetailDialog } from "@/components/task-detail-dialog";
import { Toaster } from "@/components/ui/sonner";
import { UploadProgress } from "@/components/upload-progress";
import { useWsConnection } from "@/hooks/use-ws";
import { useI18n } from "@/lib/i18n";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useUiStore } from "@/stores/ui";
import { Header } from "./header";
import { getShortcutAction, type ShortcutAction } from "./app-shell.shortcuts";
import { Sidebar } from "./sidebar";

export function AppShell() {
  const navigate = useNavigate();
  const openQuickAdd = useUiStore((s) => s.openQuickAdd);
  const openShortcuts = useUiStore((s) => s.openShortcuts);
  useWsConnection();

  useI18n();

  useEffect(() => {
    function runShortcutAction(action: ShortcutAction) {
      if (action.type === "navigate") {
        navigate(action.to);
      } else if (action.type === "open-quick-add") {
        openQuickAdd();
      } else if (action.type === "open-shortcuts") {
        openShortcuts();
      } else if (action.type === "toggle-command") {
        const state = useUiStore.getState();
        if (state.commandOpen) state.closeCommand();
        else state.openCommand();
      }
    }

    function onKeyDown(event: KeyboardEvent) {
      const action = getShortcutAction(event);
      if (!action) return;

      event.preventDefault();
      runShortcutAction(action);
    }

    function openAgentSettings() {
      navigate("/settings/agents");
    }

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("liaoran:open-agent-settings", openAgentSettings);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(
        "liaoran:open-agent-settings",
        openAgentSettings,
      );
    };
  }, [navigate, openQuickAdd, openShortcuts]);

  return (
    <TooltipProvider>
      <div className="flex h-screen flex-col">
        <Header />
        <div className="flex min-w-0 flex-1 overflow-hidden">
          <Sidebar />
          <main className="min-w-0 flex-1 overflow-auto">
            <Outlet />
          </main>
        </div>
        <AgentTerminal />
        <TaskDetailDialog />
        <CommandPalette />
        <KeyboardShortcutsDialog />
        <UploadProgress />
        <Toaster richColors closeButton />
      </div>
    </TooltipProvider>
  );
}
