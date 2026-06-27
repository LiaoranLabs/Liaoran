import { useCallback, useLayoutEffect, useRef } from "react";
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
    if (searchActive) {
      hideAppliedRef.current = false;
      if (hideFrameRef.current !== null) {
        cancelAnimationFrame(hideFrameRef.current);
        hideFrameRef.current = null;
      }
      return;
    }
    hideSearchRow();
  }, [hideSearchRow, searchActive]);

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

  return {
    contentOffset: searchActive ? undefined : FILTERABLE_LIST_SEARCH_ROW_OFFSET,
    onContentSizeChange: hideSearchRow,
    onLayout: hideSearchRow,
    ref: setListRef,
    forceHide,
  };
}
