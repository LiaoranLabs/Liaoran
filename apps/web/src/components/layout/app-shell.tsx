import { useEffect } from "react";
import { Outlet, useNavigate, useSearchParams } from "react-router";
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
import { useCurrentSpace } from "@/hooks/use-spaces";

export function AppShell() {
  const { canWrite } = useCurrentSpace();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const taskToOpen = searchParams.get("openTask");
  const openTaskDetail = useUiStore((s) => s.openTaskDetail);
  const openQuickAdd = useUiStore((s) => s.openQuickAdd);
  const openShortcuts = useUiStore((s) => s.openShortcuts);
  useWsConnection();

  const { t } = useI18n();

  useEffect(() => {
    if (!taskToOpen) return;
    openTaskDetail(taskToOpen);
    const next = new URLSearchParams(searchParams);
    next.delete("openTask");
    setSearchParams(next, { replace: true });
  }, [openTaskDetail, searchParams, setSearchParams, taskToOpen]);

  useEffect(() => {
    function runShortcutAction(action: ShortcutAction) {
      if (action.type === "navigate") {
        navigate(action.to);
      } else if (action.type === "open-quick-add") {
        if (canWrite) openQuickAdd();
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

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [navigate, openQuickAdd, openShortcuts, canWrite]);

  return (
    <TooltipProvider>
      <div className="flex h-screen flex-col">
        <Header />
        {!canWrite ? (
          <p
            role="status"
            className="border-b border-border bg-muted/50 px-4 py-2 text-xs text-muted-foreground"
          >
            {t("spaces.readOnly")}
          </p>
        ) : null}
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
