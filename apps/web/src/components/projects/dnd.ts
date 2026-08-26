import { Feedback, type DragDropManagerInput } from "@dnd-kit/dom";
import { SortableKeyboardPlugin } from "@dnd-kit/dom/sortable";

export const SECTION_GROUP = "kanban-sections";
export const PROJECTS_GROUP = "projects-page";




export const DROP_TARGET_HIGHLIGHT = "bg-primary/5 ring-1 ring-primary/30";



export const DND_PROVIDER_PLUGINS: NonNullable<
  DragDropManagerInput["plugins"]
> = (plugins) =>
  plugins.map((plugin) =>
    plugin === Feedback ? Feedback.configure({ dropAnimation: null }) : plugin,
  );







export const SORTABLE_PLUGINS = [SortableKeyboardPlugin];
