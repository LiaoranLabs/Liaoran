import {
  addLocalTaskLabel,
  createLocalLabel,
  deleteLocalLabel,
  removeLocalTaskLabel,
  renameLocalLabel,
  setLocalLabelColor,
  type Label,
  type LabelKind,
} from "@liaoran/shared";
import { localFirstClient } from "@/lib/local-first";
import { useLocalMutation } from "@/lib/local-mutation";

// Read hooks live in @liaoran/shared so web + mobile share the
// local-db implementation. useLabelTasks and useLabelsWithCounts are
// client-derived from the shared local DB
// (no more /labels/with-counts or /labels/:name/tasks round-trips).
export {
  useLabels,
  useLabel,
  useTaskLabels,
  useLabelTasks,
  useLabelsWithCounts,
  type LabelWithCount,
} from "@liaoran/shared/hooks/use-labels";

interface CreateLabelData {
  kind?: LabelKind;
  name: string;
  color?: string;
}

export const useCreateLabel = () =>
  useLocalMutation<CreateLabelData, Label>({
    run: async (data) => {
      return createLocalLabel(localFirstClient, data);
    },
    errorToast: "Couldn't create label.",
  });

interface DeleteLabelVars {
  name: string;
}

export const useDeleteLabel = () =>
  useLocalMutation<DeleteLabelVars>({
    run: async (vars) => {
      await deleteLocalLabel(localFirstClient, vars.name);
    },
    errorToast: "Couldn't delete label.",
  });

interface RenameLabelVars {
  oldName: string;
  newName: string;
}

export const useRenameLabel = () =>
  useLocalMutation<RenameLabelVars>({
    run: async (vars) => {
      await renameLocalLabel(localFirstClient, vars.oldName, vars.newName);
    },
    errorToast: "Couldn't rename label.",
  });

interface SetLabelColorVars {
  name: string;
  color: string | null;
}

export const useSetLabelColor = () =>
  useLocalMutation<SetLabelColorVars>({
    run: async (vars) => {
      await setLocalLabelColor(localFirstClient, vars.name, vars.color);
    },
    errorToast: "Couldn't change label color.",
  });

interface AddTaskLabelVars {
  labelName: string;
  taskId: string;
  kind?: LabelKind;
}

async function attachLabelAndRefresh({
  labelName,
  taskId,
  kind,
}: AddTaskLabelVars) {
  await addLocalTaskLabel(localFirstClient, { taskId, labelName, kind });
}

async function detachLabelAndRefresh({
  kind,
  labelName,
  taskId,
}: RemoveTaskLabelVars) {
  await removeLocalTaskLabel(localFirstClient, { taskId, labelName, kind });
}

export const useAddTaskLabel = () =>
  useLocalMutation<AddTaskLabelVars>({
    run: attachLabelAndRefresh,
    errorToast: "Couldn't add label.",
  });

interface RemoveTaskLabelVars {
  labelName: string;
  taskId: string;
  kind?: LabelKind;
}

export const useRemoveTaskLabel = () =>
  useLocalMutation<RemoveTaskLabelVars>({
    run: detachLabelAndRefresh,
    errorToast: "Couldn't remove label.",
  });

const LABEL_COLOR_CLASSES: Record<string, string> = {
  red: "bg-label-red text-label-red-foreground border-label-red-border",
  orange: "bg-label-orange text-label-orange-foreground border-label-orange-border",
  amber: "bg-label-amber text-label-amber-foreground border-label-amber-border",
  yellow: "bg-label-yellow text-label-yellow-foreground border-label-yellow-border",
  green: "bg-label-green text-label-green-foreground border-label-green-border",
  blue: "bg-label-blue text-label-blue-foreground border-label-blue-border",
  violet: "bg-label-violet text-label-violet-foreground border-label-violet-border",
  pink: "bg-label-pink text-label-pink-foreground border-label-pink-border",
  gray: "bg-label-gray text-label-gray-foreground border-label-gray-border",
};

export function getLabelClasses(color: string | null | undefined): string {
  if (!color) return LABEL_COLOR_CLASSES.gray;
  return LABEL_COLOR_CLASSES[color] ?? LABEL_COLOR_CLASSES.gray;
}

export const LABEL_COLOR_OPTIONS = Object.keys(LABEL_COLOR_CLASSES);
