import { Outlet } from "react-router";
import { useWsConnection } from "@/hooks/use-ws";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AgentTerminal } from "@/components/board/agent-terminal";
import { GlobalChatPanel } from "@/components/chat/chat-panel";
import { Header } from "./header";
import { Sidebar } from "./sidebar";

export function AppShell() {
  useWsConnection();

  return (
    <TooltipProvider>
      <div className="flex h-screen flex-col">
        <Header />
        <div className="flex flex-1 overflow-hidden">
          <Sidebar />
          <main className="flex-1 overflow-auto">
            <Outlet />
          </main>
        </div>
      </div>
      <AgentTerminal />
      <GlobalChatPanel />
    </TooltipProvider>
  );
}
