import {
  encodeTaskExport,
  formatDueDate,
  updateLocalTask,
  type Locale,
  type Task,
  type TaskPriority,
} from "@liaoran/shared";
import { looksLikeMarkdown } from "@liaoran/shared/agent/markdown";
import { toggleMarkdownTaskCheckboxAtLine } from "@liaoran/shared/util/markdown-checkboxes";
import { useTask } from "@liaoran/shared/hooks/use-tasks";
import { getTaskPillVariant } from "@liaoran/shared/util/task-pill-variant";
import { Redirect, useLocalSearchParams } from "expo-router";
import { ChevronDown, Copy, Pencil } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  KeyboardAwareScrollView,
  KeyboardStickyView,
} from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  contextNamesFromLabels,
  filterLabelsByKind,
} from "@liaoran/shared/util/label-kind";
import { syncTaskLabels } from "../../src/lib/task-labels";
import { isLiaoranOwned } from "@liaoran/shared/agent/display-name";
import { useAgents } from "../../src/lib/use-agents";
import {
  CommentComposerBar,
  CommentsList,
} from "../../src/components/comments-list";
import { useComments } from "../../src/lib/use-comments";
import { MarkdownViewer } from "../../src/components/markdown-viewer";
import { StatusPickerSheet } from "../../src/components/status-picker-sheet";
import {
  buildStatusPatch,
  getVariantDisplay,
} from "../../src/components/status-picker-sheet.helpers";
import {
  AgentActivityBanner,
  TaskAgentActionSheet,
  TaskAutomationLine,
} from "../../src/components/task-agent-section";
import {
  TaskAttachmentPickerChip,
  TaskAttachmentsSection,
  taskHasAttachments,
} from "../../src/components/task-attachments-section";
import { TaskMetaRows } from "../../src/components/task-meta-rows";
import { TaskExportSheet } from "../../src/components/task-export-sheet";
import { Icon as UiIcon } from "../../src/components/ui/icon";
import { useI18n } from "../../src/lib/i18n";
import { localFirstClient } from "../../src/lib/local-first";
import { safeBack } from "../../src/lib/navigation";
import {
  MULTILINE_INPUT_ALIGN_TOP,
  multilineInputStyle,
} from "../../src/styles/text-metrics";
import { getMutedPlaceholderTextColor } from "../../src/styles/themes/placeholders";
import { ThemeConsumer } from "../../src/styles/themes/theme-provider";

type EnergyLevel = NonNullable<Task["energyLevel"]>;
const TITLE_INPUT_MIN_HEIGHT = 32;
const DESCRIPTION_INPUT_MIN_HEIGHT = 72;
// Checkbox taps batch locally and persist as ONE write (and one sync
// push) after the user stops tapping for this long. Flush safety nets:
// leaving the screen (close/unmount) and opening the editor (which
// hands the pending text over to the draft instead).
const CHECKBOX_FLUSH_DELAY_MS = 2000;

const taskDetailStyles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    width: "100%",
  },
  stretchWidth: {
    width: "100%",
    maxWidth: "100%",
    alignSelf: "stretch",
  },
  titleInput: {
    width: "100%",
    maxWidth: "100%",
    alignSelf: "stretch",
    flexShrink: 1,
    paddingTop: 0,
    paddingBottom: 0,
    ...MULTILINE_INPUT_ALIGN_TOP,
  },
});

function buildSuffix(
  task: Task,
  variant: ReturnType<typeof getTaskPillVariant>,
  locale: Locale,
): string {
  if (variant === "scheduled" && task.dueDate) {
    return ` · ${formatDueDate(task.dueDate, { locale })}`;
  }
  if (variant === "waiting" && task.blockerReason?.trim()) {
    const reason = task.blockerReason.trim();
    return `: ${reason.length > 32 ? `${reason.slice(0, 32)}…` : reason}`;
  }
  if (variant === "someday" && task.dueDate) {
    return ` · ${formatDueDate(task.dueDate, { locale })}`;
  }
  return "";
}

function closeTaskDetail() {
  safeBack("/(tabs)/today");
}

interface AutoGrowingTitleInputProps {
  value: string;
  onChangeText: (value: string) => void;
  onFocus: () => void;
  onBlur: () => void;
  placeholder: string;
  placeholderTextColor: string;
}

function AutoGrowingTitleInput({
  value,
  onChangeText,
  onFocus,
  onBlur,
  placeholder,
  placeholderTextColor,
}: AutoGrowingTitleInputProps) {
  const [height, setHeight] = useState(TITLE_INPUT_MIN_HEIGHT);

  return (
    <TextInput
      value={value}
      onChangeText={onChangeText}
      onContentSizeChange={(event) => {
        const nextHeight = Math.max(
          TITLE_INPUT_MIN_HEIGHT,
          event.nativeEvent.contentSize.height,
        );
        setHeight((current) => (current === nextHeight ? current : nextHeight));
      }}
      onFocus={onFocus}
      onBlur={onBlur}
      placeholder={placeholder}
      placeholderTextColor={placeholderTextColor}
      returnKeyType="done"
      submitBehavior="blurAndSubmit"
      onSubmitEditing={Keyboard.dismiss}
      className="w-full min-w-0 text-foreground text-2xl leading-8 font-semibold"
      multiline
      scrollEnabled={false}
      lineBreakStrategyIOS="standard"
      lineBreakModeIOS="char"
      textBreakStrategy="highQuality"
      style={[taskDetailStyles.titleInput, { minHeight: height }]}
    />
  );
}

export default function TaskDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const taskId = typeof id === "string" ? id : undefined;

  const { data: task, isLoading } = useTask(taskId);
  const [agentActionOpen, setAgentActionOpen] = useState(false);
  const [dueSheetOpen, setDueSheetOpen] = useState(false);
  const ownerAgentsQuery = useAgents();
  const ownerAgents = ownerAgentsQuery.data ?? [];
  // Binary owner model: a bot assignee = Liaoran owns this task, and
  // the due field reads as "next run" instead of a human deadline.
  const liaoranOwned = isLiaoranOwned(task?.assigneeId, ownerAgents);
  // Local drafts so typing doesn't fire a mutation per keystroke. Commit on blur.
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  // Tracked so the comment composer can hide while the title owns the
  // keyboard (same as the description editor below).
  const [titleFocused, setTitleFocused] = useState(false);
  const [descriptionDraft, setDescriptionDraft] = useState<string | null>(null);
  const [descriptionOpen, setDescriptionOpen] = useState(false);
  const [descriptionHeight, setDescriptionHeight] = useState(
    DESCRIPTION_INPUT_MIN_HEIGHT,
  );
  // Comments are demoted below the content: collapsed unless there IS
  // activity (agent replies must stay discoverable) or the user opens it.
  const [activityToggled, setActivityToggled] = useState<boolean | null>(null);
  const { data: taskComments } = useComments(taskId ?? "");
  const descriptionRef = useRef<TextInput>(null);
  const scrollRef = useRef<React.ComponentRef<typeof KeyboardAwareScrollView>>(null);
  const [statusSheetOpen, setStatusSheetOpen] = useState(false);
  const [taskExportText, setTaskExportText] = useState<string | null>(null);
  const { t, locale } = useI18n();

  // Open the caret at the START of the text (not the end): the
  // keyboard-aware scroll follows the caret, so an end-caret would make
  // it jump to the bottom of a long description. Cleared once the user
  // moves the cursor (onSelectionChange) so editing stays natural.
  const [descriptionSelection, setDescriptionSelection] = useState<
    { start: number; end: number } | undefined
  >(undefined);
  useEffect(() => {
    if (!descriptionOpen) return;
    const timer = setTimeout(() => descriptionRef.current?.focus(), 50);
    return () => clearTimeout(timer);
  }, [descriptionOpen]);

  // Descriptions commit as you go (blur -> patch -> coalesced push):
  // dismissing the keyboard ENDS the edit session, and the header Save
  // button is just an explicit early trigger for the same commit. The
  // ref keeps the commit closure fresh for the listener without
  // re-subscribing on every keystroke.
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

  // Pending checkbox toggles chain off this ref SYNCHRONOUSLY, so
  // rapid taps compose instead of both computing from the
  // not-yet-synced store text (which made the second tap silently undo
  // the first). Deliberately a ref, NOT state — and the store write is
  // DEBOUNCED: applying the local mutation fires live-query listeners
  // on the same JS thread, re-rendering the screen and re-parsing the
  // markdown per tap, which old devices can't keep up with. While the
  // user taps, only the checkbox's own local state changes; one write
  // lands after the taps settle. Toggles never add/remove lines, so
  // source line numbers stay valid against the still-displayed text.
  const pendingDescriptionRef = useRef<string | null>(null);
  const pendingFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  // While a toggle is pending (unflushed or awaiting the sync echo),
  // the viewer keeps showing THIS frozen text: our own store write and
  // its echo change `task.description`, and letting that reach the
  // viewer would re-parse + remount the tree mid-interaction (the
  // checkbox's local flip already shows the correct state). The swap
  // to store text happens silently on a later render, after settle.
  const frozenViewerTextRef = useRef<string | null>(null);
  // Mirror for the toggle callback so it can read the latest text
  // without depending on it — the callback identity must stay stable
  // or every flush busts the viewer's memo right when the user taps.
  const taskDescriptionRef = useRef(task?.description ?? null);
  useEffect(() => {
    taskDescriptionRef.current = task?.description ?? null;
    if (task?.description === pendingDescriptionRef.current) {
      pendingDescriptionRef.current = null;
      frozenViewerTextRef.current = null;
    }
  }, [task?.description]);
  // The ONE flush path (timer, unmount) — idempotent via
  // lastFlushedDescriptionRef, because pendingDescriptionRef must stay
  // set until the store echo lands (the freeze depends on it) and a
  // close right after the timer fired would otherwise write (and sync)
  // the identical text again.
  const lastFlushedDescriptionRef = useRef<string | null>(null);
  const flushPendingDescription = useCallback(() => {
    if (pendingFlushTimerRef.current) {
      clearTimeout(pendingFlushTimerRef.current);
      pendingFlushTimerRef.current = null;
    }
    const pending = pendingDescriptionRef.current;
    if (
      pending !== null &&
      pending !== lastFlushedDescriptionRef.current &&
      id
    ) {
      lastFlushedDescriptionRef.current = pending;
      void updateLocalTask(localFirstClient, id, { description: pending });
    }
  }, [id]);
  // Unmount: persist whatever is still pending so navigating away
  // never drops a toggle.
  useEffect(
    () => () => flushPendingDescription(),
    [flushPendingDescription],
  );

  const toggleDescriptionCheckbox = useCallback(
    (sourceLine: number) => {
      const base =
        pendingDescriptionRef.current ?? taskDescriptionRef.current ?? "";
      const next = toggleMarkdownTaskCheckboxAtLine(base, sourceLine);
      if (next === null) return;
      // Freeze what the viewer currently shows before the store text
      // starts moving underneath it.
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
    // Hand un-flushed toggles over to the draft so the editor never
    // opens on stale text — and cancel the flush so it can't later
    // overwrite what the editor commits.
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
    // Caret to the top so auto-focus doesn't scroll to the text's end.
    setDescriptionSelection({ start: 0, end: 0 });
    setDescriptionOpen(true);
  }

  const displayDescription = descriptionDraft ?? task?.description ?? "";
  // What the read-only viewer renders: frozen while toggles are in
  // flight (tree stability beats freshness — the flips already show
  // the correct state), the store text otherwise.
  const readViewText = frozenViewerTextRef.current ?? task?.description ?? "";
  const hasDescriptionText = displayDescription.trim().length > 0;

  if (!taskId) {
    return <Redirect href="/" />;
  }

  if (isLoading) {
    return (
      <View className="flex-1 bg-background items-center justify-center">
        <ActivityIndicator />
      </View>
    );
  }

  if (!task) {
    return (
      <View className="flex-1 bg-background items-center justify-center px-6">
        <Text className="text-foreground text-base font-semibold">
          Task not found
        </Text>
        <Text className="text-muted-foreground text-sm mt-2 text-center">
          It may have been deleted on another device.
        </Text>
        <Pressable
          onPress={closeTaskDetail}
          className="mt-6 border border-border rounded-md px-4 py-2"
        >
          <Text className="text-muted-foreground text-sm">Close</Text>
        </Pressable>
      </View>
    );
  }

  function patch(body: Partial<Task>) {
    void updateLocalTask(localFirstClient, task!.id, body);
  }

  function commitTitleDraft() {
    if (titleDraft == null) return;
    const nextTitle = titleDraft.trim();
    if (nextTitle !== task!.title) {
      patch({ title: nextTitle });
    }
    setTitleDraft(null);
  }

  function commitDescriptionDraft() {
    const currentDescription = task!.description ?? "";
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

  // Save = commit everything and leave. Auto-save (blur, keyboard-hide,
  // unmount flush) still covers the back-gesture path, so nothing is
  // lost when the user never taps it.
  function handleSave() {
    Keyboard.dismiss();
    flushPendingDescription();
    commitTitleDraft();
    commitDescriptionDraft();
    closeTaskDetail();
  }

  function handleStatusSelect(next: Task["status"]) {
    patch(buildStatusPatch(task!, next));
  }

  function handleExportTask() {
    Keyboard.dismiss();
    try {
      // Export what the user can currently see, including edits that have not
      // reached the local-first store yet. Export must never lag one blur
      // behind the task detail UI.
      const visibleTask: Task = {
        ...task!,
        title: titleDraft == null ? task!.title : titleDraft.trim(),
        description:
          descriptionDraft ??
          pendingDescriptionRef.current ??
          task!.description ??
          null,
      };
      // Before the agent directory loads, omit `owner` — the encoder's
      // own assigneeId-based default covers that case.
      setTaskExportText(
        encodeTaskExport(
          visibleTask,
          ownerAgentsQuery.data === undefined
            ? {}
            : { owner: liaoranOwned ? "liaoran" : "user" },
        ),
      );
    } catch {
      Alert.alert(
        t("task.automation.export"),
        t("task.automation.exportFailed"),
      );
    }
  }

  const commentCount = taskComments?.length ?? 0;
  const activityDefaultOpen = commentCount > 0;
  const activityOpen = activityToggled ?? activityDefaultOpen;
  const displayTitle = titleDraft ?? task.title;
  // With attachments present the section header carries its own add
  // affordance — the toolbar badge would be a duplicate.
  const taskMetaToolbarExtras = taskHasAttachments(task) ? null : (
    <TaskAttachmentPickerChip key="attach" task={task} iconOnly />
  );

  const taskLabelNames = filterLabelsByKind(task.labels, "label").map(
    (l) => l.name,
  );
  const taskContexts = contextNamesFromLabels(task.labels);

  const variant = getTaskPillVariant(task, { agentOwned: liaoranOwned });
  const variantDisplay = getVariantDisplay(variant);
  const VariantIcon = variantDisplay.icon;
  const suffix = buildSuffix(task, variant, locale);
  const supportsDueRecurrence = task.status !== "someday";

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
        <View className="flex-row items-center justify-between px-4 py-3.5 border-b border-hairline">
          <Pressable
            onPress={handleExportTask}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t("task.automation.export")}
            className="size-8 items-center justify-center rounded-md active:bg-muted/20"
          >
              <UiIcon
                as={Copy}
                className="text-muted-foreground"
                size={19}
            />
          </Pressable>
          <Pressable
            onPress={handleSave}
            hitSlop={8}
            accessibilityRole="button"
          >
            <Text className="text-primary text-base font-medium">
              {t("common.save")}
            </Text>
          </Pressable>
        </View>

        <KeyboardAwareScrollView
          ref={scrollRef}
          bottomOffset={76}
          style={taskDetailStyles.fill}
          contentContainerStyle={taskDetailStyles.scrollContent}
          keyboardShouldPersistTaps="handled"
          // No onScrollBeginDrag=Keyboard.dismiss: while the description
          // editor is open, dismissing the keyboard blurs it and ends
          // the edit session (keyboardDidHide), so scrolling to read
          // would kick you out of editing. Deliberate dismissal (tap
          // outside, iOS interactive drag-down, Done) still ends it.
          keyboardDismissMode="interactive"
        >
          <View
            className="w-full min-w-0 p-4"
            style={taskDetailStyles.stretchWidth}
          >
            <ThemeConsumer>
              {(themeContext) => (
                <AutoGrowingTitleInput
                  value={displayTitle}
                  onChangeText={setTitleDraft}
                  onFocus={() => setTitleFocused(true)}
                  onBlur={() => {
                    setTitleFocused(false);
                    commitTitleDraft();
                  }}
                  placeholder={t("task.detail.titlePlaceholder")}
                  placeholderTextColor={getMutedPlaceholderTextColor(
                    themeContext?.theme.colors.mutedForeground,
                  )}
                />
              )}
            </ThemeConsumer>
          </View>

          {liaoranOwned && (
            <Pressable
              onPress={() => setStatusSheetOpen(true)}
              accessibilityRole="button"
              accessibilityState={{ expanded: statusSheetOpen }}
              className="flex-row items-center border-b border-hairline px-4 py-3.5 active:bg-muted/20"
            >
              <UiIcon
                as={VariantIcon}
                className={variantDisplay.textClassName}
                size={20}
              />
              <View className="ml-2 min-w-0 flex-1 flex-row items-center">
                <Text
                  className={`${variantDisplay.textClassName} min-w-0 shrink text-base font-semibold`}
                  numberOfLines={1}
                >
                  {t(variantDisplay.labelKey)}
                </Text>
                {suffix ? (
                  <Text
                    className="min-w-0 shrink text-muted-foreground text-base"
                    numberOfLines={1}
                  >
                    {suffix}
                  </Text>
                ) : null}
              </View>
              <UiIcon
                as={ChevronDown}
                className="ml-3 text-muted-foreground"
                size={18}
              />
            </Pressable>
          )}

          {task.status === "blocked" && (
            <BlockerReasonBanner
              key={`${task.id}:${task.blockerReason ?? ""}`}
              value={task.blockerReason}
              onChange={(reason) =>
                patch({ blockerReason: reason.length > 0 ? reason : null })
              }
            />
          )}

          <AgentActivityBanner
            task={task}
            onReplyPress={() => {
              setActivityToggled(true);
              requestAnimationFrame(() =>
                scrollRef.current?.scrollToEnd({ animated: true }),
              );
            }}
          />
          <TaskAutomationLine task={task} liaoranOwned={liaoranOwned} />
          <TaskAgentActionSheet
            task={task}
            open={agentActionOpen}
            onClose={() => setAgentActionOpen(false)}
            onPatch={patch}
            onSchedule={() => setDueSheetOpen(true)}
          />

          <TaskMetaRows
            priority={task.priority ?? null}
            onPriorityChange={(next: TaskPriority | null) =>
              patch({ priority: next })
            }
            projectId={task.projectId ?? null}
            onProjectChange={(next) => patch({ projectId: next, sectionId: null })}
            sectionId={task.sectionId ?? null}
            onSectionChange={(next) => patch({ sectionId: next })}
            energyLevel={task.energyLevel ?? null}
            onEnergyChange={(next: EnergyLevel | null) =>
              patch({ energyLevel: next })
            }
            duePlaceholder={
              liaoranOwned
                ? t("task.detail.nextRunAt")
                : task.status === "someday"
                  ? t("task.detail.reviewLater")
                  : t("mobile.meta.addDue")
            }
            dueDate={task.dueDate ?? null}
            dueSheetOpen={dueSheetOpen}
            onDueSheetOpenChange={setDueSheetOpen}
            onDueDateChange={(next) => {
              const body: Partial<Task> = { dueDate: next };
              if (task.status === "someday") {
                body.recurrence = null;
                body.reviewAt = null;
              }
              // Setting a due date on an inbox task drops it into the
              // "scheduled" variant — mirror web by promoting status
              // (web's InlineCalendar handler does the same).
              if (next != null && task.status === "inbox") {
                body.status = "next";
                body.reviewAt = null;
              }
              patch(body);
            }}
            recurrence={supportsDueRecurrence ? (task.recurrence ?? null) : null}
            onRecurrenceChange={(next) => patch({ recurrence: next })}
            supportsRecurrence={supportsDueRecurrence}
            contexts={taskContexts}
            onContextsChange={(names) => {
              void syncTaskLabels(task!.id, names, "context");
            }}
            labelNames={taskLabelNames}
            onLabelNamesChange={(names) => {
              void syncTaskLabels(task!.id, names, "label");
            }}
            assigneeId={task.assigneeId ?? null}
            onAssigneeChange={(next) => patch({ assigneeId: next })}
            onAssigneePress={() => setAgentActionOpen(true)}
            toolbarExtras={taskMetaToolbarExtras}
            splitLabelContextRow
            chipLayout="grid"
          />
          <View className="px-4 py-3.5">
            <View className="mb-2 flex-row items-center justify-between">
              <Text className="text-muted-foreground text-base">
                {t("task.detail.description")}
              </Text>
              {/* Edits still commit on blur / keyboard-hide; the header
                  Save button is an explicit early-commit on top. */}
              {!descriptionOpen && hasDescriptionText && (
                <Pressable
                  onPress={openDescriptionEditor}
                  hitSlop={8}
                  accessibilityLabel={t("common.edit")}
                  className="flex-row items-center gap-1 active:opacity-70"
                >
                  <UiIcon
                    as={Pencil}
                    className="text-muted-foreground"
                    size={14}
                  />
                  <Text className="text-muted-foreground text-sm">
                    {t("common.edit")}
                  </Text>
                </Pressable>
              )}
            </View>
            {descriptionOpen || !hasDescriptionText ? (
              <TextInput
                ref={descriptionRef}
                value={displayDescription}
                selection={descriptionSelection}
                onSelectionChange={(event) =>
                  setDescriptionSelection(event.nativeEvent.selection)
                }
                onFocus={() => setDescriptionOpen(true)}
                onChangeText={setDescriptionDraft}
                // Blur = the edit session is over: commit AND leave
                // edit mode (same as keyboardDidHide), so moving focus
                // elsewhere doesn't leave a lingering editor.
                onBlur={() => endDescriptionEditRef.current()}
                // Native multiline auto-grows, but RNW keeps the initial
                // height and scrolls internally — drive height from the
                // measured content (same as the title/blocker inputs).
                onContentSizeChange={(event) => {
                  const nextHeight = Math.max(
                    DESCRIPTION_INPUT_MIN_HEIGHT,
                    event.nativeEvent.contentSize.height,
                  );
                  setDescriptionHeight((current) =>
                    current === nextHeight ? current : nextHeight,
                  );
                }}
                className="rounded-lg border border-border bg-card px-3.5 py-3 text-foreground text-base leading-6"
                multiline
                scrollEnabled={false}
                style={{
                  minHeight: descriptionHeight,
                  ...MULTILINE_INPUT_ALIGN_TOP,
                }}
              />
            ) : (
              // Read-only surface: checkbox taps toggle in place; use
              // the explicit Edit affordance above to open the editor.
              <View className="rounded-lg border border-border bg-card px-3.5 py-3">
                {looksLikeMarkdown(readViewText) ? (
                  <MarkdownViewer
                    text={readViewText}
                    textClassName="text-foreground text-base leading-6"
                    onToggleCheckbox={toggleDescriptionCheckbox}
                  />
                ) : (
                  <Text
                    selectable
                    className="text-foreground text-base leading-6"
                  >
                    {readViewText}
                  </Text>
                )}
              </View>
            )}
          </View>

          <TaskAttachmentsSection task={task} />

          <Pressable
            onPress={() =>
              setActivityToggled((open) => !(open ?? activityDefaultOpen))
            }
            accessibilityRole="button"
            accessibilityState={{ expanded: activityOpen }}
            className="flex-row items-center justify-between px-4 py-2.5 active:bg-muted/20"
          >
            <Text className="text-muted-foreground text-base">
              {t("task.detail.activity")}
              {commentCount > 0 ? ` (${commentCount})` : ""}
            </Text>
            <UiIcon
              as={ChevronDown}
              className="text-muted-foreground"
              size={16}
              style={{
                transform: [{ rotate: activityOpen ? "180deg" : "0deg" }],
              }}
            />
          </Pressable>
          {activityOpen && (
            <CommentsList
              task={task}
              onJumpToLatest={() =>
                scrollRef.current?.scrollToEnd({ animated: true })
              }
              onJumpToTop={() =>
                scrollRef.current?.scrollTo({ y: 0, animated: true })
              }
            />
          )}

          <View className="h-12" />
        </KeyboardAwareScrollView>

        {/* Comments are demoted to a chat-style single-line bar pinned
            above the keyboard at the bottom of the screen. Hidden while
            the description editor or the title input owns the keyboard —
            the composer would otherwise sit on top of it. */}
        {!descriptionOpen && !titleFocused && (
          <KeyboardStickyView>
            <CommentComposerBar task={task} />
          </KeyboardStickyView>
        )}


        <StatusPickerSheet
          open={statusSheetOpen}
          value={task.status}
          onSelect={handleStatusSelect}
          onClose={() => setStatusSheetOpen(false)}
        />
        <TaskExportSheet
          open={taskExportText !== null}
          value={taskExportText ?? ""}
          onClose={() => setTaskExportText(null)}
        />
    </SafeAreaView>
  );
}

interface BlockerReasonBannerProps {
  value: string | null | undefined;
  onChange: (next: string) => void;
}

/**
 * Mirrors web's BlockerBanner (apps/web/src/components/task-state-row.tsx):
 * an inline danger editor that appears whenever status === "blocked", so the
 * "what's blocking you?" detail stays one tap away.
 */
const BLOCKER_INPUT_MIN_HEIGHT = 22;

function BlockerReasonBanner({ value, onChange }: BlockerReasonBannerProps) {
  const [draft, setDraft] = useState(value ?? "");
  // Native's multiline TextInput auto-grows on its own, but RNW renders
  // a plain <textarea> that keeps its initial single-row height and
  // scrolls internally unless height is driven explicitly — same
  // onContentSizeChange measurement AutoGrowingTitleInput uses above.
  const [height, setHeight] = useState(BLOCKER_INPUT_MIN_HEIGHT);

  return (
    <View className="mx-4 mt-3 mb-1 rounded-lg border border-danger-border bg-danger px-3.5 py-3">
      <Text className="text-danger-foreground text-sm font-semibold uppercase mb-1.5">
        Blocked
      </Text>
      <TextInput
        value={draft}
        onChangeText={setDraft}
        onContentSizeChange={(event) => {
          const nextHeight = Math.max(
            BLOCKER_INPUT_MIN_HEIGHT,
            event.nativeEvent.contentSize.height,
          );
          setHeight((current) => (current === nextHeight ? current : nextHeight));
        }}
        onBlur={() => {
          if (draft !== (value ?? "")) onChange(draft.trim());
        }}
        placeholder="What's blocking this task?"
        multiline
        scrollEnabled={false}
        className="text-danger-foreground text-base"
        style={{
          ...multilineInputStyle({ fontSize: 16, lineHeight: 22 }),
          padding: 0,
          height,
        }}
      />
    </View>
  );
}
