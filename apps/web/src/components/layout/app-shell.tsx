import { useEffect } from "react";
import { Outlet, useNavigate } from "react-router";
import { AlertTriangle } from "lucide-react";
import { AgentTerminal } from "@/components/agent/agent-terminal";
import { CommandPalette } from "@/components/command-palette";
import { Toaster } from "@/components/ui/sonner";
import { useWsConnection } from "@/hooks/use-ws";
import { useSettings } from "@/hooks/use-settings";
import { useI18n } from "@/lib/i18n";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Header } from "./header";
import { shouldTriggerCaptureShortcut } from "./app-shell.shortcuts";
import { Sidebar } from "./sidebar";

const CAPTURE_FOCUS_EVENT = "liaoran:capture-focus";
const CAPTURE_FOCUS_PENDING_KEY = "liaoran:capture-focus-pending";

export function AppShell() {
  const navigate = useNavigate();
  useWsConnection();

  useI18n();
  const { data: settings } = useSettings();
  const sandboxDisabled = settings?.sandboxEnabled === false;

  useEffect(() => {
    function focusCapture() {
      try {
        window.sessionStorage.setItem(CAPTURE_FOCUS_PENDING_KEY, "1");
      } catch {
        // Ignore unavailable session storage.
      }
      navigate("/inbox");
      window.dispatchEvent(new Event(CAPTURE_FOCUS_EVENT));
      window.setTimeout(() => {
        window.dispatchEvent(new Event(CAPTURE_FOCUS_EVENT));
      }, 150);
    }

    function onKeyDown(event: KeyboardEvent) {
      if (!shouldTriggerCaptureShortcut(event)) return;
      event.preventDefault();
      focusCapture();
    }

    function openSettings() {
      navigate("/settings");
    }

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("liaoran:open-settings", openSettings);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("liaoran:open-settings", openSettings);
    };
  }, [navigate]);

  return (
    <TooltipProvider>
      <div
        className={[
          "flex h-screen flex-col",
          sandboxDisabled ? "bg-red-950/30 ring-1 ring-inset ring-red-900/50" : "",
        ].join(" ")}
      >
        <Header sandboxDisabled={sandboxDisabled} />
        {sandboxDisabled && (
          <div className="flex items-center gap-2 border-b border-red-900/60 bg-red-950/60 px-4 py-2 text-sm text-red-200">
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
        <Toaster richColors closeButton />
      </div>
    </TooltipProvider>
  );
}
