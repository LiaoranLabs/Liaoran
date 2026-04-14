import { Outlet } from "react-router";
import { useWsConnection } from "@/hooks/use-ws";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AgentTerminal } from "@/components/board/agent-terminal";
import { Header } from "./header";
import { Sidebar } from "./sidebar";

const isElectron = typeof navigator !== "undefined" && navigator.userAgent.includes("Electron");

export function AppShell() {
  useWsConnection();

  return (
    <TooltipProvider>
      <div className="flex h-screen flex-col">
        {isElectron && (
          <div
            className="h-7 shrink-0 bg-[#0f1011]"
            style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
          />
        )}
        <Header />
        <div className="flex min-w-0 flex-1 overflow-hidden">
          <Sidebar />
          <main className="min-w-0 flex-1 overflow-auto">
            <Outlet />
          </main>
        </div>
      </div>
      <AgentTerminal />
    </TooltipProvider>
  );
}
