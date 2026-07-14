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

  // Re-hide when the owning screen gains focus, not only when it blurs. On
  // web a blurred tab screen is display:none, so blur-time scroll writes are
  // dropped while hideApplied still flips true, leaving the empty search row
  // visible on return. Focus is the moment the viewport is live again.
  useFocusEffect(
    useCallback(() => {
      forceHide();
      return () => {
        forceHide();
      };
    }, [forceHide]),
  );

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const nextHeight = event.nativeEvent.layout.height;
      setViewportHeight((current) =>
        Math.abs(current - nextHeight) < 1 ? current : nextHeight,
      );
      forceHide();
    },
    [forceHide],
  );

  const contentContainerStyle = useMemo(
    () =>
      searchActive || viewportHeight <= 0
        ? undefined
        : {
            minHeight: viewportHeight + FILTERABLE_LIST_SEARCH_ROW_HEIGHT,
          },
    [searchActive, viewportHeight],
  );

  return {
    contentContainerStyle,
    contentOffset: searchActive ? undefined : FILTERABLE_LIST_SEARCH_ROW_OFFSET,
    onContentSizeChange: forceHide,
    onLayout: handleLayout,
    ref: setListRef,
    forceHide,
  };
}
