import {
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
import { ChevronDown, Pencil } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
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
  type ReplyRequest,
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
import { TaskSourceSyncButton } from "../../src/components/task-source-sync-button";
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
    return ` · ${formatDueDate(task.dueDate, { locale, schedule: task })}`;
  }
  if (variant === "waiting" && task.blockerReason?.trim()) {
    const reason = task.blockerReason.trim();
    return `: ${reason.length > 32 ? `${reason.slice(0, 32)}…` : reason}`;
  }
  if (variant === "someday" && task.dueDate) {
    return ` · ${formatDueDate(task.dueDate, { locale, schedule: task })}`;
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

  const { data: task, isLoading, isDeleted } = useTask(taskId);
  const [agentActionOpen, setAgentActionOpen] = useState(false);
  const [dueSheetOpen, setDueSheetOpen] = useState(false);
  const { data: ownerAgents = [] } = useAgents();

  const liaoranOwned = isLiaoranOwned(task?.assigneeId, ownerAgents);

  const [titleDraft, setTitleDraft] = useState<string | null>(null);

  const [titleFocused, setTitleFocused] = useState(false);
  const [descriptionDraft, setDescriptionDraft] = useState<string | null>(null);
  const [descriptionOpen, setDescriptionOpen] = useState(false);
  const [replyTo, setReplyTo] = useState<ReplyRequest | null>(null);
  const handleReplyApplied = useCallback((request: ReplyRequest) => {
    setReplyTo((current) => (current === request ? null : current));
  }, []);
  const [descriptionHeight, setDescriptionHeight] = useState(
    DESCRIPTION_INPUT_MIN_HEIGHT,
  );

  const [activityToggled, setActivityToggled] = useState<boolean | null>(null);
  const { data: taskComments } = useComments(taskId ?? "");
  const descriptionRef = useRef<TextInput>(null);
  const scrollRef =
    useRef<React.ComponentRef<typeof KeyboardAwareScrollView>>(null);
  const [statusSheetOpen, setStatusSheetOpen] = useState(false);
  const { t, locale } = useI18n();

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
    if (
      pending !== null &&
      pending !== lastFlushedDescriptionRef.current &&
      id
    ) {
      lastFlushedDescriptionRef.current = pending;
      void updateLocalTask(localFirstClient, id, { description: pending });
    }
  }, [id]);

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
          {t(isDeleted ? "task.detail.deleted.title" : "task.detail.missing.title")}
        </Text>
        <Text className="text-muted-foreground text-sm mt-2 text-center">
          {t(
            isDeleted
              ? "task.detail.deleted.description"
              : "task.detail.missing.description",
          )}
        </Text>
        <Pressable
          onPress={closeTaskDetail}
          className="mt-6 border border-border rounded-md px-4 py-2"
        >
          <Text className="text-muted-foreground text-sm">
            {t("task.detail.close")}
          </Text>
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

  const commentCount = taskComments?.length ?? 0;
  const activityDefaultOpen = commentCount > 0;
  const activityOpen = activityToggled ?? activityDefaultOpen;
  const displayTitle = titleDraft ?? task.title;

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
      <View className="flex-row items-center justify-end px-4 py-3.5 border-b border-hairline">
        <TaskSourceSyncButton
          taskId={task.id}
          disabled={titleFocused || descriptionOpen}
          onBeforeSync={flushPendingDescription}
        />
        <Pressable onPress={handleSave} hitSlop={8} accessibilityRole="button">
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
          onProjectChange={(next) =>
            patch({ projectId: next, sectionId: null })
          }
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
          schedule={task}
          onScheduleChange={(next) =>
            patch({
              ...next,
              ...(task.status === "someday"
                ? { recurrence: null, reviewAt: null }
                : {}),
            })
          }
          dueSheetOpen={dueSheetOpen}
          onDueSheetOpenChange={setDueSheetOpen}
          recurrence={supportsDueRecurrence ? (task.recurrence ?? null) : null}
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

              onBlur={() => endDescriptionEditRef.current()}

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
            onReply={(agentName) => setReplyTo({ agentName })}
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

      {!descriptionOpen && !titleFocused && (
        <KeyboardStickyView>
          <CommentComposerBar
            task={task}
            replyTo={replyTo}
            onReplyApplied={handleReplyApplied}
          />
        </KeyboardStickyView>
      )}

      <StatusPickerSheet
        open={statusSheetOpen}
        value={task.status}
        onSelect={handleStatusSelect}
        onClose={() => setStatusSheetOpen(false)}
      />
    </SafeAreaView>
  );
}

interface BlockerReasonBannerProps {
  value: string | null | undefined;
  onChange: (next: string) => void;
}

const BLOCKER_INPUT_MIN_HEIGHT = 22;

function BlockerReasonBanner({ value, onChange }: BlockerReasonBannerProps) {
  const [draft, setDraft] = useState(value ?? "");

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
          setHeight((current) =>
            current === nextHeight ? current : nextHeight,
          );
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
