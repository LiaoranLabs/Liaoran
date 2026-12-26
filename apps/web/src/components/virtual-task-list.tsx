import {
  getScrollableAncestors,
  getVisibleBoundingRectangle,
} from "@dnd-kit/dom/utilities";
import { useDragOperation } from "@dnd-kit/react";
import type { Task } from "@liaoran/shared";
import {
  defaultRangeExtractor,
  useVirtualizer,
  type Range,
} from "@tanstack/react-virtual";
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";

const PRELOAD = 360;

function useTaskViewport(pinned: boolean) {
  const listRef = useRef<HTMLUListElement>(null);
  const [root, setRoot] = useState<Element | null>(null);
  const [visible, setVisible] = useState(false);
  const [scrollMargin, setScrollMargin] = useState<number | null>(null);

  useLayoutEffect(() => {
    const list = listRef.current!;
    const [scroller, outer] = getScrollableAncestors(list, { limit: 2 });
    setRoot(scroller);
    const { width, height } = getVisibleBoundingRectangle(list);
    setVisible(width > 0 && height > 0);
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(entry.isIntersecting),
      {
        root: scroller === list.parentElement ? outer : scroller,
        rootMargin: `${PRELOAD}px`,
      },
    );
    observer.observe(list);
    return () => observer.disconnect();
  }, []);

  const scrollElement = visible || pinned ? root : null;
  useLayoutEffect(() => {
    if (!scrollElement) {
      setScrollMargin(null);
      return;
    }
    const list = listRef.current!;
    const measure = () => {
      setScrollMargin(
        list.getBoundingClientRect().top -
          scrollElement.getBoundingClientRect().top +
          scrollElement.scrollTop,
      );
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(scrollElement);
    resize.observe(list);
    for (const child of scrollElement.children) resize.observe(child);
    return () => resize.disconnect();
  }, [scrollElement]);

  return {
    listRef,
    scrollElement: scrollMargin === null ? null : scrollElement,
    scrollMargin: scrollMargin ?? 0,
    visible,
  };
}

export function VirtualTaskList({
  tasks,
  estimateSize,
  focusTaskId,
  gap = 0,
  children,
}: {
  tasks: Task[];
  estimateSize: number;
  focusTaskId?: string | null;
  gap?: number;
  children: (task: Task, index: number) => ReactNode;
}) {
  const [focused, setFocused] = useState<string | null>(null);
  const { source } = useDragOperation();
  const pinned = source?.id ?? focusTaskId ?? focused;
  const pinnedIndex = useMemo(
    () => (pinned == null ? -1 : tasks.findIndex((t) => t.id === pinned)),
    [tasks, pinned],
  );
  const { listRef, scrollElement, scrollMargin, visible } = useTaskViewport(
    pinnedIndex >= 0,
  );

  const rangeExtractor = useCallback(
    (range: Range) => {
      const indices = defaultRangeExtractor(range);
      if (pinnedIndex < 0 || indices.includes(pinnedIndex)) return indices;
      return [...indices, pinnedIndex].sort((a, b) => a - b);
    },
    [pinnedIndex],
  );
  const virtualizer = useVirtualizer({
    count: tasks.length,
    getScrollElement: () => scrollElement,
    getItemKey: useCallback((index: number) => tasks[index].id, [tasks]),
    estimateSize: () => estimateSize,
    gap,
    scrollMargin,
    overscan: 6,
    rangeExtractor,
  });

  useLayoutEffect(() => {
    if (scrollElement && focusTaskId === pinned && pinnedIndex >= 0) {
      virtualizer.scrollToIndex(pinnedIndex);
    }
  }, [focusTaskId, pinned, pinnedIndex, scrollElement, virtualizer]);

  const items = scrollElement ? virtualizer.getVirtualItems() : [];
  const totalSize = virtualizer.getTotalSize();
  const top = (virtualizer.scrollOffset ?? 0) - scrollMargin;
  const inRange =
    visible &&
    top <= totalSize + PRELOAD &&
    top + (virtualizer.scrollRect?.height ?? 0) >= -PRELOAD;
  const rows = inRange
    ? items
    : items.filter(({ index }) => index === pinnedIndex);

  return (
    <ul
      ref={listRef}
      className="relative shrink-0 rounded-[inherit] [overflow-anchor:none]"
      style={{ height: totalSize }}
    >
      {rows.map(({ index, key, start }) => (
        <li
          key={key}
          ref={virtualizer.measureElement}
          data-index={index}
          aria-posinset={index + 1}
          aria-setsize={tasks.length}
          className={cn(
            "absolute inset-x-0",
            index === 0 && "rounded-t-[inherit]",
            index === tasks.length - 1 && "rounded-b-[inherit]",
          )}
          style={{ top: start - scrollMargin }}
          onFocusCapture={() => setFocused(tasks[index].id)}
          onBlurCapture={() => setFocused(null)}
        >
          {children(tasks[index], index)}
        </li>
      ))}
    </ul>
  );
}
