import type { AgentHistoryPage } from "@liaoran/shared/agent/history";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useProtectedSession } from "@/lib/session-context";
import { ScrollFollow, scrollMetrics } from "./scroll-follow";

interface ScrollPosition {
  top: number;
  following: boolean;
  firstId?: string;
}

interface HistoryAnchor {
  height: number;
  top: number;
  firstId?: string;
}

export function useTerminalScroll({
  agentTaskId,
  ready,
  firstId,
  isLoadingEarlier,
  loadEarlier,
}: {
  agentTaskId: string;
  ready: boolean;
  firstId: string | undefined;
  isLoadingEarlier: boolean;
  loadEarlier: () => Promise<AgentHistoryPage | undefined>;
}) {
  const queryClient = useQueryClient();
  const { user } = useProtectedSession();
  const queryKey = useMemo(
    () => ["agent-terminal-scroll", user.id, agentTaskId],
    [user.id, agentTaskId],
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [position] = useState(() => {
    const saved = queryClient.getQueryData<ScrollPosition>(queryKey);
    return {
      saved,
      follow: new ScrollFollow(saved?.following ?? true, 72),
      initialized: false,
      firstId,
      anchor: null as HistoryAnchor | null,
    };
  });
  const [isAwayFromBottom, setIsAwayFromBottom] = useState(
    () => !position.follow.active,
  );

  useLayoutEffect(() => {
    const element = scrollRef.current;
    position.firstId = firstId;
    if (!element || !ready) return;
    if (!position.initialized) {
      const saved = position.saved;
      if (saved && saved.firstId === firstId && !saved.following) {
        position.follow.jump(element, scrollMetrics(element), saved.top);
      } else {
        position.follow.toBottom(element);
      }
      position.initialized = true;
    }
    const anchor = position.anchor;
    if (anchor && firstId !== anchor.firstId) {
      position.follow.jump(
        element,
        scrollMetrics(element),
        anchor.top + element.scrollHeight - anchor.height,
      );
      position.anchor = null;
    } else if (anchor && !isLoadingEarlier) {
      position.anchor = null;
    }
    setIsAwayFromBottom(!position.follow.active);
  }, [firstId, isLoadingEarlier, position, ready]);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    const content = contentRef.current;
    if (!element || !content) return;
    const observer = new ResizeObserver(() => {
      if (position.initialized && position.follow.active && !position.anchor) {
        position.follow.toBottom(element);
      }
    });
    const settle = () =>
      setIsAwayFromBottom(!position.follow.settle(scrollMetrics(element)));
    const interrupt = () => position.follow.interrupt(element);
    observer.observe(element);
    observer.observe(content);
    element.addEventListener("scrollend", settle);
    element.addEventListener("wheel", interrupt, { passive: true });
    element.addEventListener("touchstart", interrupt, { passive: true });
    element.addEventListener("keydown", interrupt);
    return () => {
      observer.disconnect();
      element.removeEventListener("scrollend", settle);
      element.removeEventListener("wheel", interrupt);
      element.removeEventListener("touchstart", interrupt);
      element.removeEventListener("keydown", interrupt);
      if (position.initialized) {
        queryClient.setQueryData<ScrollPosition>(queryKey, {
          top: element.scrollTop,
          following: position.follow.active,
          firstId: position.firstId,
        });
      }
    };
  }, [position, queryClient, queryKey]);

  const handleScroll = useCallback(() => {
    const element = scrollRef.current;
    if (element && position.initialized && !position.anchor) {
      setIsAwayFromBottom(!position.follow.sample(scrollMetrics(element)));
    }
  }, [position]);

  const scrollToBottom = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    position.anchor = null;
    position.follow.toBottom(element, "smooth");
    setIsAwayFromBottom(false);
  }, [position]);

  const handleLoadEarlier = useCallback(async () => {
    const element = scrollRef.current;
    if (!element || isLoadingEarlier) return;
    position.follow.interrupt(element);
    position.follow.setFollowing(false);
    position.anchor = {
      height: element.scrollHeight,
      top: element.scrollTop,
      firstId,
    };
    setIsAwayFromBottom(true);
    const loaded = await loadEarlier().catch(() => undefined);
    if (!loaded || loaded.messages[0]?.id === firstId) position.anchor = null;
  }, [firstId, isLoadingEarlier, loadEarlier, position]);

  return {
    scrollRef,
    contentRef,
    isAwayFromBottom,
    handleScroll,
    scrollToBottom,
    handleLoadEarlier,
  };
}
