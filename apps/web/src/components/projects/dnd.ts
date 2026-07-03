import { Feedback, type DragDropManagerInput } from "@dnd-kit/dom";
import { SortableKeyboardPlugin } from "@dnd-kit/dom/sortable";

export const SECTION_GROUP = "kanban-sections";
export const PROJECTS_GROUP = "projects-page";

// The tint + ring applied to the section/column/bucket a dragged task will drop
// into. Shared by the calendar day zones, the Today buckets, and kanban columns
// so the drop affordance is identical everywhere.
export const DROP_TARGET_HIGHLIGHT = "bg-primary/5 ring-1 ring-primary/30";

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
