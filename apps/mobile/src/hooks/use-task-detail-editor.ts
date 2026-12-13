import { updateLocalTask, type Task } from "@liaoran/shared";
import { useTask } from "@liaoran/shared/hooks/use-tasks";
import { isLiaoranOwned } from "@liaoran/shared/agent/display-name";
import { toggleMarkdownTaskCheckboxAtLine } from "@liaoran/shared/util/markdown-checkboxes";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
} from "react";
import { Keyboard, type TextInputInstance } from "react-native";
import type { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import type { ReplyRequest } from "../components/comments-list";
import { useAgents, useRunAgent } from "../lib/use-agents";
import { useComments, useCreateComment } from "../lib/use-comments";
import { useSpaceLocalFirstClient } from "../lib/local-first";
import { createCommentDraft } from "../lib/comment-draft";
import { useTaskStatusChange } from "./use-task-status-change";

export const DESCRIPTION_INPUT_MIN_HEIGHT = 72;
const CHECKBOX_FLUSH_DELAY_MS = 2000;

export interface TaskDetailHandle {
  save: () => void;
}

export function useTaskDetailEditor(
  taskId: string,
  ref: Ref<TaskDetailHandle> | undefined,
  onClose: () => void,
) {
  const localFirstClient = useSpaceLocalFirstClient();
  const { data: task, isLoading, isDeleted } = useTask(taskId);
  const { notice: statusNotice, updateStatus } = useTaskStatusChange();
  const [agentActionOpen, setAgentActionOpen] = useState(false);
  const [dueSheetOpen, setDueSheetOpen] = useState(false);
  const { data: ownerAgents = [] } = useAgents();

  const liaoranOwned = isLiaoranOwned(task?.assigneeId, ownerAgents);

  const [titleDraft, setTitleDraft] = useState<string | null>(null);

  const [descriptionDraft, setDescriptionDraft] = useState<string | null>(null);
  const [descriptionOpen, setDescriptionOpen] = useState(false);
  const [replyTo, setReplyTo] = useState<ReplyRequest | null>(null);
  const [commentDraft] = useState(createCommentDraft);
  const createComment = useCreateComment();
  const runCommentAgent = useRunAgent();
  const handleReplyApplied = useCallback((request: ReplyRequest) => {
    setReplyTo((current) => (current === request ? null : current));
  }, []);
  const [descriptionHeight, setDescriptionHeight] = useState(
    DESCRIPTION_INPUT_MIN_HEIGHT,
  );

  const [activityToggled, setActivityToggled] = useState<boolean | null>(null);
  const { data: taskComments } = useComments(taskId);
  const descriptionRef = useRef<TextInputInstance>(null);
  const scrollRef =
    useRef<React.ComponentRef<typeof KeyboardAwareScrollView>>(null);
  const [statusSheetOpen, setStatusSheetOpen] = useState(false);

  const [descriptionSelection, setDescriptionSelection] = useState<
    { start: number; end: number } | undefined
  >(undefined);
  useEffect(() => {
    if (!descriptionOpen) return;
    const timer = setTimeout(() => descriptionRef.current?.focus(), 50);
    return () => clearTimeout(timer);
  }, [descriptionOpen]);

  const endDescriptionEditRef = useRef(() => {});
  useEffect(() => {
    if (!descriptionOpen) return;
    const sub = Keyboard.addListener("keyboardDidHide", () => {
      endDescriptionEditRef.current();
    });
    return () => sub.remove();
  }, [descriptionOpen]);
  useEffect(() => {
    endDescriptionEditRef.current = () => {
      commitDescriptionDraft();
      setDescriptionOpen(false);
    };
  });

  const pendingDescriptionRef = useRef<string | null>(null);
  const pendingFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const frozenViewerTextRef = useRef<string | null>(null);

  const taskDescriptionRef = useRef(task?.description ?? null);
  useEffect(() => {
    taskDescriptionRef.current = task?.description ?? null;
    if (task?.description === pendingDescriptionRef.current) {
      pendingDescriptionRef.current = null;
      frozenViewerTextRef.current = null;
    }
  }, [task?.description]);

  const lastFlushedDescriptionRef = useRef<string | null>(null);
  const flushPendingDescription = useCallback(() => {
    if (pendingFlushTimerRef.current) {
      clearTimeout(pendingFlushTimerRef.current);
      pendingFlushTimerRef.current = null;
    }
    const pending = pendingDescriptionRef.current;
    if (pending !== null && pending !== lastFlushedDescriptionRef.current) {
      lastFlushedDescriptionRef.current = pending;
      void updateLocalTask(localFirstClient, taskId, {
        description: pending,
      }).catch(() => undefined);
    }
  }, [taskId, localFirstClient]);

  useEffect(() => () => flushPendingDescription(), [flushPendingDescription]);

  const toggleDescriptionCheckbox = useCallback(
    (sourceLine: number) => {
      const base =
        pendingDescriptionRef.current ?? taskDescriptionRef.current ?? "";
      const next = toggleMarkdownTaskCheckboxAtLine(base, sourceLine);
      if (next === null) return;

      frozenViewerTextRef.current ??= taskDescriptionRef.current ?? "";
      pendingDescriptionRef.current = next;
      if (pendingFlushTimerRef.current) {
        clearTimeout(pendingFlushTimerRef.current);
      }
      pendingFlushTimerRef.current = setTimeout(
        flushPendingDescription,
        CHECKBOX_FLUSH_DELAY_MS,
      );
    },
    [flushPendingDescription],
  );

  function openDescriptionEditor() {
    const pending = pendingDescriptionRef.current;
    if (pending !== null) {
      if (pendingFlushTimerRef.current) {
        clearTimeout(pendingFlushTimerRef.current);
        pendingFlushTimerRef.current = null;
      }
      pendingDescriptionRef.current = null;
      frozenViewerTextRef.current = null;
      setDescriptionDraft(pending);
    }

    setDescriptionSelection({ start: 0, end: 0 });
    setDescriptionOpen(true);
  }

  const displayDescription = descriptionDraft ?? task?.description ?? "";

  const readViewText = frozenViewerTextRef.current ?? task?.description ?? "";
  const hasDescriptionText = displayDescription.trim().length > 0;

  function patch(body: Partial<Task>) {
    if (task) void updateLocalTask(localFirstClient, task.id, body);
  }

  function commitTitleDraft() {
    if (titleDraft == null || !task) return;
    const nextTitle = titleDraft.trim();
    if (nextTitle !== task.title) {
      patch({ title: nextTitle });
    }
    setTitleDraft(null);
  }

  function commitDescriptionDraft() {
    if (!task) return;
    const currentDescription = task.description ?? "";
    const nextDescription = descriptionDraft ?? currentDescription;
    if (descriptionDraft != null && descriptionDraft !== currentDescription) {
      patch({
        description:
          descriptionDraft.trim().length > 0 ? descriptionDraft : null,
      });
    }
    if (nextDescription.trim().length === 0) {
      setDescriptionOpen(false);
    }
    setDescriptionDraft(null);
  }

  function saveDrafts() {
    if (!task) return;
    Keyboard.dismiss();
    flushPendingDescription();
    commitTitleDraft();
    commitDescriptionDraft();
  }

  function handleSave() {
    saveDrafts();
    onClose();
  }

  function handleStatusSelect(next: Task["status"]) {
    if (task) void updateStatus(task.id, next);
  }

  useImperativeHandle(ref, () => ({ save: saveDrafts }));

  return {
    task,
    isLoading,
    isDeleted,
    liaoranOwned,
    agentActionOpen,
    setAgentActionOpen,
    dueSheetOpen,
    setDueSheetOpen,
    titleDraft,
    setTitleDraft,
    setDescriptionDraft,
    descriptionOpen,
    setDescriptionOpen,
    descriptionHeight,
    setDescriptionHeight,
    replyTo,
    setReplyTo,
    commentDraft,
    createComment,
    runCommentAgent,
    handleReplyApplied,
    activityToggled,
    setActivityToggled,
    taskComments,
    descriptionRef,
    scrollRef,
    statusSheetOpen,
    statusNotice,
    setStatusSheetOpen,
    descriptionSelection,
    setDescriptionSelection,
    endDescriptionEditRef,
    flushPendingDescription,
    toggleDescriptionCheckbox,
    openDescriptionEditor,
    displayDescription,
    readViewText,
    hasDescriptionText,
    patch,
    commitTitleDraft,
    saveDrafts,
    handleSave,
    handleStatusSelect,
  };
}
