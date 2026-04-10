import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useProjectAgents } from "@/hooks/use-project-agents";
import { signOut, useSession } from "@/lib/auth";
import { useNotifications } from "@/hooks/use-notifications";
import { useChatStore } from "@/stores/chat";
import { Bell, Bot, LogOut, Menu, MessageSquare, PanelRightClose, PanelRightOpen, User } from "lucide-react";
import { useUiStore } from "@/stores/ui";
import { useParams } from "react-router";
import { getActiveProjectChatState } from "./header.helpers";

export function Header() {
  const { data: session } = useSession();
  const { data: notifications } = useNotifications();
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const unreadCount = notifications?.filter((n) => !n.isRead).length ?? 0;
  const { projectId } = useParams();
  const { data: projectAgents = [] } = useProjectAgents(projectId ?? "");
  const openChat = useChatStore((s) => s.openChat);
  const activeChat = useChatStore((s) => s.activeChat);
  const chatSidebarMode = useChatStore((s) => s.sidebarMode);
  const toggleChatSidebar = useChatStore((s) => s.toggleSidebar);
  const activeProjectChat = getActiveProjectChatState(projectId, activeChat, chatSidebarMode);

  return (
    <header className="flex h-12 items-center justify-between border-b border-[#1c1d1f] bg-[#0f1011] px-4">
      <div className="flex items-center gap-3">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" onClick={toggleSidebar}>
              <Menu className="h-5 w-5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Toggle sidebar</TooltipContent>
        </Tooltip>
        <div className="flex items-center gap-2">
          <img src="/logo.svg" alt="Liaoran logo" className="h-6 w-6" />
          <span className="text-[14px] font-[510] text-[#f7f8f8] tracking-[-0.18px]">Liaoran</span>
        </div>
      </div>
      <div className="flex items-center gap-2">
        {projectAgents.length > 0 && (
          <>
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant={activeProjectChat ? "secondary" : "ghost"}
                      size="sm"
                      className="max-w-[13rem]"
                    >
                      <MessageSquare className="h-4 w-4" />
                      <span className="hidden sm:inline truncate">
                        {activeProjectChat?.agentName ?? "Chat"}
                      </span>
                    </Button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent>
                  {activeProjectChat ? `Switch chat from ${activeProjectChat.agentName}` : "Chat with agent"}
                </TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>Chat with Agent</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {projectAgents.map((a) => (
                  <DropdownMenuItem
                    key={a.agentId}
                    onClick={() => openChat(projectId!, a.agentId, a.agent.name)}
                  >
                    <Bot className="h-4 w-4" />
                    {a.agent.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            {activeProjectChat && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={toggleChatSidebar}
                    aria-label={activeProjectChat.toggleLabel}
                    title={activeProjectChat.toggleTitle}
                  >
                    {chatSidebarMode === "collapsed" ? (
                      <PanelRightOpen className="h-5 w-5" />
                    ) : (
                      <PanelRightClose className="h-5 w-5" />
                    )}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{activeProjectChat.toggleTitle}</TooltipContent>
              </Tooltip>
            )}
          </>
        )}
        <Popover>
          <Tooltip>
            <TooltipTrigger asChild>
              <PopoverTrigger asChild>
                <Button variant="ghost" size="icon" className="relative">
                  <Bell className="h-5 w-5" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-destructive text-[10px] text-destructive-foreground animate-fade-in-up">
                      {unreadCount}
                    </span>
                  )}
                </Button>
              </PopoverTrigger>
            </TooltipTrigger>
            <TooltipContent>Notifications</TooltipContent>
          </Tooltip>
          <PopoverContent align="end" className="w-80 p-0">
            <div className="border-b border-border px-4 py-3">
              <p className="text-sm font-medium">Notifications</p>
            </div>
            <ScrollArea className="max-h-72">
              {notifications && notifications.length > 0 ? (
                <div className="flex flex-col">
                  {notifications.map((n) => (
                    <div
                      key={n.id}
                      className="flex items-start gap-3 border-b border-border px-4 py-3 last:border-0"
                    >
                      <div className="flex-1">
                        <p className="text-sm">{n.actionType}</p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {new Date(n.createdAt).toLocaleString()}
                        </p>
                      </div>
                      {!n.isRead && (
                        <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-primary" />
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="px-4 py-6 text-center text-sm text-muted-foreground">
                  No notifications
                </p>
              )}
            </ScrollArea>
          </PopoverContent>
        </Popover>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" className="gap-2 px-2">
              <Avatar className="h-6 w-6">
                <AvatarFallback className="text-xs">
                  {session?.user.name?.[0]?.toUpperCase() ?? <User className="h-3 w-3" />}
                </AvatarFallback>
              </Avatar>
              <span className="hidden text-sm sm:inline-block">
                {session?.user.name}
              </span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuLabel>
              <p className="text-sm font-medium">{session?.user.name}</p>
              <p className="text-xs text-muted-foreground">
                {session?.user.email}
              </p>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() =>
                signOut().then(() => window.location.assign("/login"))
              }
            >
              <LogOut className="h-4 w-4" />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
