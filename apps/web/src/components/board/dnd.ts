import { SortableKeyboardPlugin } from "@dnd-kit/dom/sortable";

export const LIST_GROUP = "lists";

// Drop OptimisticSortingPlugin: it physically reparents DOM nodes during drag
// (insertAdjacentElement), which races React's reconciliation when we update
// React Query state from onDragOver and triggers removeChild errors. Our state
// updates already drive the visual reorder, so the plugin is redundant.
export const SORTABLE_PLUGINS = [SortableKeyboardPlugin];
