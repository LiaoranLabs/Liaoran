import { Outlet } from "react-router";
import { useWsConnection } from "@/hooks/use-ws";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AgentTerminal } from "@/components/board/agent-terminal";
import { ChatSidebar } from "@/components/chat/chat-sidebar";
import { Header } from "./header";
import { Sidebar } from "./sidebar";

export function AppShell() {
  useWsConnection();

  return (
    <TooltipProvider>
      <div className="flex h-screen flex-col">
        <Header />
        <div className="flex min-w-0 flex-1 overflow-hidden">
          <Sidebar />
          <main className="min-w-0 flex-1 overflow-auto">
            <Outlet />
          </main>
          <ChatSidebar />
        </div>
      </div>
      <AgentTerminal />
    </TooltipProvider>
  );
}
