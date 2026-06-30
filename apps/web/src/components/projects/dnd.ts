import { Feedback, type DragDropManagerInput } from "@dnd-kit/dom";
import { SortableKeyboardPlugin } from "@dnd-kit/dom/sortable";

export const SECTION_GROUP = "kanban-sections";
export const PROJECTS_GROUP = "projects-page";

// React state owns the final placement; the default feedback drop animation
// animates back to its placeholder first, which looks like a snap-back.
export const DND_PROVIDER_PLUGINS: NonNullable<
  DragDropManagerInput["plugins"]
> = (plugins) =>
  plugins.map((plugin) =>
    plugin === Feedback ? Feedback.configure({ dropAnimation: null }) : plugin,
  );

// Drop OptimisticSortingPlugin: it physically reparents DOM nodes during
// drag (insertAdjacentElement), which races React's reconciliation when we
// update query state in onDragOver and triggers removeChild errors. Our
// state updates already drive the visual reorder, so the plugin is
// redundant. Pass these plugins explicitly on every useSortable to override
// the default plugin set.
export const SORTABLE_PLUGINS = [SortableKeyboardPlugin];
