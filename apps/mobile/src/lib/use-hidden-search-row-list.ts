import { useFocusEffect } from "expo-router";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { LayoutChangeEvent } from "react-native";
import {
  FILTERABLE_LIST_SEARCH_ROW_HEIGHT,
  FILTERABLE_LIST_SEARCH_ROW_OFFSET,
} from "./filterable-list-search-row";

type ScrollResponder = {
  scrollTo: (options: { x?: number; y?: number; animated?: boolean }) => void;
};

type ScrollToOffsetList = {
  scrollToOffset: (params: { offset: number; animated?: boolean }) => void;
};

type ScrollResponderList = {
  getScrollResponder: () => ScrollResponder | undefined;
};

export type HiddenSearchRowListRef = ScrollToOffsetList | ScrollResponderList;

function hasScrollToOffset(
  list: HiddenSearchRowListRef,
): list is ScrollToOffsetList {
  return "scrollToOffset" in list;
}

export function useHiddenSearchRowList<TList extends HiddenSearchRowListRef>(
  searchActive: boolean,
) {
  const listRef = useRef<TList | null>(null);
  const [viewportHeight, setViewportHeight] = useState(0);
  const hideAppliedRef = useRef(false);
  const hideFrameRef = useRef<ReturnType<typeof requestAnimationFrame> | null>(
    null,
  );
  const searchActiveRef = useRef(searchActive);
  searchActiveRef.current = searchActive;

  const scrollToHiddenOffset = useCallback((list: HiddenSearchRowListRef) => {
    if (hasScrollToOffset(list)) {
      list.scrollToOffset({
        offset: FILTERABLE_LIST_SEARCH_ROW_HEIGHT,
        animated: false,
      });
      return true;
    }

    const scrollResponder = list.getScrollResponder();
    if (!scrollResponder) return false;

    scrollResponder.scrollTo({
      x: 0,
      y: FILTERABLE_LIST_SEARCH_ROW_HEIGHT,
      animated: false,
    });
    return true;
  }, []);

  const hideSearchRow = useCallback(() => {
    if (hideAppliedRef.current) return;
    if (searchActiveRef.current) return;
    const list = listRef.current;
    if (!list) return;

    if (hideFrameRef.current !== null) {
      cancelAnimationFrame(hideFrameRef.current);
      hideFrameRef.current = null;
    }

    const didScrollNow = scrollToHiddenOffset(list);
    hideFrameRef.current = requestAnimationFrame(() => {
      const didScrollAfterLayout =
        !searchActiveRef.current && listRef.current
          ? scrollToHiddenOffset(listRef.current)
          : false;
      hideFrameRef.current = requestAnimationFrame(() => {
        hideFrameRef.current = null;
        const didScrollAfterContent =
          !searchActiveRef.current && listRef.current
            ? scrollToHiddenOffset(listRef.current)
            : false;
        if (!searchActiveRef.current && listRef.current) {
          hideAppliedRef.current =
            didScrollNow || didScrollAfterLayout || didScrollAfterContent;
        }
      });
    });
  }, [scrollToHiddenOffset]);

  const setListRef = useCallback(
    (list: TList | null) => {
      if (listRef.current !== list) {
        hideAppliedRef.current = false;
        listRef.current = list;
      }
      if (list && !searchActiveRef.current) {
        hideSearchRow();
      }
    },
    [hideSearchRow],
  );

  useLayoutEffect(() => {
    hideAppliedRef.current = false;
    if (searchActive) {
      if (hideFrameRef.current !== null) {
        cancelAnimationFrame(hideFrameRef.current);
        hideFrameRef.current = null;
      }
      return;
    }
    hideSearchRow();
  }, [hideSearchRow, searchActive, viewportHeight]);

  useLayoutEffect(
    () => () => {
      if (hideFrameRef.current !== null) {
        cancelAnimationFrame(hideFrameRef.current);
      }
    },
    [],
  );

  const forceHide = useCallback(() => {
    hideAppliedRef.current = false;
    hideSearchRow();
  }, [hideSearchRow]);

  // Content size changes never invalidate the current offset — only the
  // FIRST measure force-applies the hidden offset. Growth (the calendar's
  // infinite day window extends on end-reached) lands below the viewport,
  // and force-hiding on it yanked the reader back to the top on every
  // extension. Shrink is just as unsafe to react to: during a fast fling
  // the virtualized list's content height is partly estimated and jitters
  // downward as real row measurements land, and force-hiding on those
  // transients snapped the scroll back to the top mid-fling. A real
  // shrink can't expose the search row either — contentContainerStyle
  // guarantees minHeight = viewport + row height, so a clamped offset
  // still ends at or below the hidden position.
  const lastContentHeightRef = useRef(0);
  const handleContentSizeChange = useCallback(
    (_width: number, height: number) => {
      const previous = lastContentHeightRef.current;
      lastContentHeightRef.current = height;
      if (previous > 0) {
        hideSearchRow();
        return;
      }
      forceHide();
    },
    [forceHide, hideSearchRow],
  );

  // Re-hide when the owning screen gains focus, not only when it blurs. On
  // web a blurred tab screen is display:none, so blur-time scroll writes are
  // dropped while hideApplied still flips true, leaving the empty search row
  // visible on return. Focus is the moment the viewport becomes live again —
  // but only roughly: react-native-screens detaches inactive tab screens'
  // native views, and a scroll command issued before the view re-attaches is
  // silently dropped. Hiding is idempotent (re-scrolling to the same offset
  // is invisible), so retry briefly until the view is real. The window stays
  // short: a late retry would yank a user who already started scrolling.
  useFocusEffect(
    useCallback(() => {
      forceHide();
      const retries = [50, 150].map((delay) =>
        setTimeout(() => {
          forceHide();
        }, delay),
      );
      return () => {
        for (const retry of retries) clearTimeout(retry);
        forceHide();
      };
    }, [forceHide]),
  );

  const maxViewportHeightRef = useRef(0);
  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const nextHeight = event.nativeEvent.layout.height;
      // Keep the LARGEST height this list has ever laid out at. The keyboard
      // squeezes the list (e.g. 643 -> 245), and the restoring layout event
      // is dropped when it lands while the screen is detached (switching
      // tabs with the keyboard up). A shrunken value would poison the
      // compensation below — minHeight ends up smaller than the real
      // viewport, short lists become unscrollable, and the hidden offset is
      // clamped back to zero, revealing the empty search row. The app is
      // portrait-locked, so the maximum is the true viewport height.
      //
      // Force-hide only when this layout sets a new max (first measure or
      // genuine viewport growth, where the minHeight compensation was
      // computed against a smaller viewport and the offset may have been
      // clamped). Layout events at or below the known max fire constantly
      // during scrolling on the mobile web (the browser toolbar collapses
      // and expands with scroll direction), and force-hiding on each one
      // yanked the reader back to the top mid-fling.
      if (nextHeight > maxViewportHeightRef.current) {
        maxViewportHeightRef.current = nextHeight;
        setViewportHeight(nextHeight);
        forceHide();
      }
    },
    [forceHide],
  );

  const contentContainerStyle = useMemo(
    () =>
      searchActive || viewportHeight <= 0
        ? undefined
        : {
            // Guarantees the list can scroll at least SEARCH_ROW_HEIGHT even
            // when its content is shorter than the viewport, so the hidden
            // offset is always reachable.
            minHeight: viewportHeight + FILTERABLE_LIST_SEARCH_ROW_HEIGHT,
          },
    [searchActive, viewportHeight],
  );

  return {
    contentContainerStyle,
    contentOffset: searchActive ? undefined : FILTERABLE_LIST_SEARCH_ROW_OFFSET,
    onContentSizeChange: handleContentSizeChange,
    onLayout: handleLayout,
    ref: setListRef,
    forceHide,
  };
}
