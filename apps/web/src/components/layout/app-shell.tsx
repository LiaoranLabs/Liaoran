import { useEffect } from "react";
import { Outlet, useNavigate } from "react-router";
import { AgentTerminal } from "@/components/agent/agent-terminal";
import { CommandPalette } from "@/components/command-palette";
import { Toaster } from "@/components/ui/sonner";
import { useWsConnection } from "@/hooks/use-ws";
import { useI18n } from "@/lib/i18n";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Header } from "./header";
import {
  shouldTriggerCaptureShortcut,
  shouldTriggerInboxShortcut,
} from "./app-shell.shortcuts";
import { Sidebar } from "./sidebar";

const CAPTURE_FOCUS_EVENT = "liaoran:capture-focus";
const CAPTURE_FOCUS_PENDING_KEY = "liaoran:capture-focus-pending";

export function AppShell() {
  const navigate = useNavigate();
  useWsConnection();

  useI18n();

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
      if (shouldTriggerCaptureShortcut(event)) {
        event.preventDefault();
        focusCapture();
        return;
      }
      if (shouldTriggerInboxShortcut(event)) {
        event.preventDefault();
        navigate("/inbox");
      }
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
      <div className="flex h-screen flex-col">
        <Header />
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
