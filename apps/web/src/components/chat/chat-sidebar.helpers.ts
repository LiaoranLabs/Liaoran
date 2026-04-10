import {
  CHAT_SIDEBAR_MAX_WIDTH,
  CHAT_SIDEBAR_MIN_WIDTH,
  type ChatSidebarMode,
} from "@/stores/chat";

export const CHAT_SIDEBAR_COLLAPSED_WIDTH = 48;

export function clampChatSidebarWidth(width: number) {
  return Math.min(CHAT_SIDEBAR_MAX_WIDTH, Math.max(CHAT_SIDEBAR_MIN_WIDTH, width));
}

export function getResizedChatSidebarWidth(startWidth: number, deltaX: number) {
  return clampChatSidebarWidth(startWidth - deltaX);
}

export function getChatSidebarDisplayWidth(mode: ChatSidebarMode, expandedWidth: number) {
  return mode === "collapsed" ? CHAT_SIDEBAR_COLLAPSED_WIDTH : clampChatSidebarWidth(expandedWidth);
}
