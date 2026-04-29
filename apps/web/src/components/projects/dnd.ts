import { SortableKeyboardPlugin } from "@dnd-kit/dom/sortable";

export const SECTION_GROUP = "kanban-sections";

// OptimisticSortingPlugin physically reparents DOM nodes during drag, which
// races React's reconciliation when we update query state in onDragOver. Our
// state updates already drive the visual reorder, so we leave the plugin off.
export const SORTABLE_PLUGINS = [SortableKeyboardPlugin];
