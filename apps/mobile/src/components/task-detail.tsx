import { useSpaceSnapshot } from "../stores/space-store";
import {
  DESCRIPTION_INPUT_MIN_HEIGHT,
  useTaskDetailEditor,
  type TaskDetailHandle,
} from "../hooks/use-task-detail-editor";
import { useTaskFieldAnimation } from "../hooks/use-task-field-animation";
import { TaskFieldHighlight } from "./task-field-highlight";
import {
  formatDueDate,
  type Locale,
  type Task,
  type TaskPriority,
} from "@liaoran/shared";
import { looksLikeMarkdown } from "@liaoran/shared/agent/markdown";
import { isAiCreditBlock } from "@liaoran/shared/agent/billing-block";
import { AiCreditBlock } from "./billing/ai-credit-block";
import { withReplyMention } from "@liaoran/shared/util/agent-mentions";
import { getTaskPillVariant } from "@liaoran/shared/util/task-pill-variant";
import { ChevronDown, Pencil } from "lucide-react-native";
import { useCallback, useState, type ReactNode, type Ref } from "react";
import {
  ActivityIndicator,
  Animated,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  KeyboardAwareScrollView,
  KeyboardStickyView,
} from "react-native-keyboard-controller";
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import {
  contextNamesFromLabels,
  filterLabelsByKind,
} from "@liaoran/shared/util/label-kind";
import { syncTaskLabels } from "../lib/task-labels";
import { CommentComposerBar, CommentsList } from "./comments-list";
import { MarkdownViewer } from "./markdown-viewer";
import { StatusPickerSheet } from "./status-picker-sheet";
import { getVariantDisplay } from "./status-picker-sheet.helpers";
import {
  AgentActivityBanner,
  TaskAgentActionSheet,
  TaskAgentTerminalButton,
  TaskAutomationLine,
} from "./task-agent-section";
import {
  TaskAttachmentPickerChip,
  TaskAttachmentsSection,
  taskHasAttachments,
} from "./task-attachments-section";
import { TaskMetaRows } from "./task-meta-rows";
import { TaskSourceSyncButton } from "./task-source-sync-button";
import { TaskStatusNotice } from "./task-status-notice";
import { Icon as UiIcon } from "./ui/icon";
import { BottomSheet } from "./bottom-sheet";
import { useI18n } from "../lib/i18n";
import {
  MULTILINE_INPUT_ALIGN_TOP,
  multilineInputStyle,
} from "../styles/text-metrics";
import { getMutedPlaceholderTextColor } from "../styles/themes/placeholders";
import { ThemeConsumer } from "../styles/themes/theme-provider";

type EnergyLevel = NonNullable<Task["energyLevel"]>;
const TITLE_INPUT_MIN_HEIGHT = 44;
const TaskDetailSafeAreaProvider =
  Platform.OS === "web" ? View : SafeAreaProvider;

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
  statusLabel: {
    flexDirection: "row",
    flexShrink: 1,
    alignItems: "center",
    marginLeft: 8,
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

export type { TaskDetailHandle } from "../hooks/use-task-detail-editor";

interface TaskDetailProps {
  taskId: string;
  modal: boolean;
  visible: boolean;
  onClose: () => void;
  ref?: Ref<TaskDetailHandle>;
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
      className="w-full min-w-0 text-foreground text-2xl leading-[34px] font-semibold"
      multiline
      numberOfLines={Platform.OS === "web" ? 1 : undefined}
      scrollEnabled={false}
      lineBreakStrategyIOS="standard"
      lineBreakModeIOS="char"
      textBreakStrategy="highQuality"
      style={[taskDetailStyles.titleInput, { minHeight: height }]}
    />
  );
}

type TaskDetailEditor = ReturnType<typeof useTaskDetailEditor>;

export function TaskDetail({
  taskId,
  modal,
  visible,
  onClose,
  ref,
}: TaskDetailProps) {
  const { space } = useSpaceSnapshot();
  const readOnly = space?.role === "viewer";
  const editor = useTaskDetailEditor(taskId, ref, onClose);
  const { bottom } = useSafeAreaInsets();
  return (
    <TaskDetailFrame
      modal={modal}
      visible={visible}
      onClose={readOnly ? onClose : editor.handleSave}
    >
      {editor.isLoading ? (
        <View className="flex-1 bg-background items-center justify-center">
          <ActivityIndicator />
        </View>
      ) : editor.task && readOnly ? (
        <ReadOnlyTask task={editor.task} editor={editor} onClose={onClose} />
      ) : editor.task ? (
        <TaskDetailContent
          task={editor.task}
          editor={editor}
          visible={visible}
          bottomInset={bottom}
        />
      ) : (
        <MissingTask isDeleted={editor.isDeleted} onClose={onClose} />
      )}
    </TaskDetailFrame>
  );
}

function MissingTask({
  isDeleted,
  onClose,
}: {
  isDeleted: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <View className="flex-1 bg-background items-center justify-center px-6">
      <Text className="text-foreground text-base font-semibold">
        {t(
          isDeleted ? "task.detail.deleted.title" : "task.detail.missing.title",
        )}
      </Text>
      <Text className="text-muted-foreground text-sm mt-2 text-center">
        {t(
          isDeleted
            ? "task.detail.deleted.description"
            : "task.detail.missing.description",
        )}
      </Text>
      <Pressable
        onPress={onClose}
        className="mt-6 border border-border rounded-md px-4 py-2"
      >
        <Text className="text-muted-foreground text-sm">
          {t("task.detail.close")}
        </Text>
      </Pressable>
    </View>
  );
}

function TaskDetailContent({
  task,
  editor,
  visible,
  bottomInset,
}: {
  task: Task;
  editor: TaskDetailEditor;
  visible: boolean;
  bottomInset: number;
}) {
  const { t, locale } = useI18n();
  const [titleFocused, setTitleFocused] = useState(false);
  const {
    activityToggled,
    agentActionOpen,
    commentDraft,
    commitTitleDraft,
    createComment,
    descriptionOpen,
    flushPendingDescription,
    handleReplyApplied,
    handleSave,
    handleStatusSelect,
    liaoranOwned,
    replyTo,
    runCommentAgent,
    saveDrafts,
    scrollRef,
    setActivityToggled,
    setAgentActionOpen,
    setDueSheetOpen,
    setReplyTo,
    setStatusSheetOpen,
    setTitleDraft,
    statusSheetOpen,
    statusNotice,
    taskComments,
    titleDraft,
    patch,
  } = editor;
  const handleReply = useCallback(
    (agentName: string) => {
      commentDraft.set(withReplyMention(commentDraft.getSnapshot(), agentName));
      setReplyTo({ agentName });
    },
    [commentDraft, setReplyTo],
  );
  const jumpToLatest = useCallback(
    () => scrollRef.current?.scrollToEnd({ animated: true }),
    [scrollRef],
  );
  const jumpToTop = useCallback(
    () => scrollRef.current?.scrollTo({ y: 0, animated: true }),
    [scrollRef],
  );
  const commentCount = taskComments?.length ?? 0;
  const activityDefaultOpen = commentCount > 0;
  const activityOpen = activityToggled ?? activityDefaultOpen;
  const displayTitle = titleDraft ?? task.title;

  const variant = getTaskPillVariant(task, { agentOwned: liaoranOwned });
  const variantDisplay = getVariantDisplay(variant);
  const VariantIcon = variantDisplay.icon;
  const suffix = buildSuffix(task, variant, locale);
  const statusAnimation = useTaskFieldAnimation(`${task.status}${suffix}`);

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <View className="flex-row items-center justify-end gap-3 border-b border-hairline px-5 py-2">
        <TaskSourceSyncButton
          taskId={task.id}
          disabled={titleFocused || descriptionOpen}
          onBeforeSync={flushPendingDescription}
        />
        <TaskAgentTerminalButton task={task} onBeforeOpen={saveDrafts} />
        <Pressable
          onPress={handleSave}
          hitSlop={8}
          accessibilityRole="button"
          className="min-h-9 justify-center rounded-xl bg-primary-action px-3.5 py-1.5 active:opacity-80"
        >
          <Text className="text-[15px] font-semibold text-primary-action-foreground">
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
          className="w-full min-w-0 px-5 pt-4 pb-1"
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
          className={`mx-5 min-h-[42px] flex-row items-center self-start rounded-xl border px-3 py-2 active:opacity-70 ${variantDisplay.surfaceClassName}`}
        >
          <UiIcon
            as={VariantIcon}
            className={variantDisplay.textClassName}
            size={22}
          />
          <Animated.View
            style={[statusAnimation.motionStyle, taskDetailStyles.statusLabel]}
          >
            <TaskFieldHighlight
              animation={statusAnimation}
              haloClassName={variantDisplay.haloClassName}
            />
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
          </Animated.View>
          <UiIcon
            as={ChevronDown}
            className="ml-1.5 text-muted-foreground"
            size={18}
          />
        </Pressable>

        {task.status === "blocked" &&
          (isAiCreditBlock(task.blockerReason) ? (
            <View className="mx-4 mt-3 mb-1">
              <AiCreditBlock onOpenBilling={handleSave} />
            </View>
          ) : (
            <BlockerReasonBanner
              key={`${task.id}:${task.blockerReason ?? ""}`}
              value={task.blockerReason}
              onChange={(reason) =>
                patch({ blockerReason: reason.length > 0 ? reason : null })
              }
            />
          ))}

        <AgentActivityBanner
          task={task}
          onBeforeOpen={saveDrafts}
          onReplyPress={() => {
            setActivityToggled(true);
            requestAnimationFrame(() =>
              scrollRef.current?.scrollToEnd({ animated: true }),
            );
          }}
        />
        <TaskAutomationLine
          task={task}
          liaoranOwned={liaoranOwned}
          enabled={visible}
        />
        <TaskAgentActionSheet
          task={task}
          open={agentActionOpen}
          onClose={() => setAgentActionOpen(false)}
          onPatch={patch}
          onSchedule={() => setDueSheetOpen(true)}
        />

        <TaskDetailMetadata task={task} editor={editor} />
        <TaskDescription editor={editor} />

        <TaskAttachmentsSection task={task} />

        <Pressable
          onPress={() =>
            setActivityToggled((open) => !(open ?? activityDefaultOpen))
          }
          accessibilityRole="button"
          accessibilityState={{ expanded: activityOpen }}
          className="mx-5 mt-1 flex-row items-center justify-between border-t border-hairline py-3.5 active:bg-muted"
        >
          <Text className="text-base font-semibold text-foreground">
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
            onReply={handleReply}
            onJumpToLatest={jumpToLatest}
            onJumpToTop={jumpToTop}
          />
        )}

        <View className="h-12" />
      </KeyboardAwareScrollView>

      {!descriptionOpen && !titleFocused && (
        <KeyboardStickyView offset={{ closed: 0, opened: bottomInset }}>
          <CommentComposerBar
            task={task}
            draftStore={commentDraft}
            create={createComment}
            runAgent={runCommentAgent}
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
      <TaskStatusNotice notice={statusNotice} />
    </SafeAreaView>
  );
}

function TaskDetailMetadata({
  task,
  editor,
}: {
  task: Task;
  editor: TaskDetailEditor;
}) {
  const { t } = useI18n();
  const {
    liaoranOwned,
    patch,
    dueSheetOpen,
    setDueSheetOpen,
    setAgentActionOpen,
  } = editor;
  const taskMetaToolbarExtras = taskHasAttachments(task) ? null : (
    <TaskAttachmentPickerChip key="attach" task={task} iconOnly />
  );

  const taskLabelNames = filterLabelsByKind(task.labels, "label").map(
    (l) => l.name,
  );
  const taskContexts = contextNamesFromLabels(task.labels);

  const supportsDueRecurrence = task.status !== "someday";
  return (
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
      supportsTaskEvents={liaoranOwned}
      contexts={taskContexts}
      onContextsChange={(names) => {
        void syncTaskLabels(task.id, names, "context");
      }}
      labelNames={taskLabelNames}
      onLabelNamesChange={(names) => {
        void syncTaskLabels(task.id, names, "label");
      }}
      assigneeId={task.assigneeId ?? null}
      onAssigneeChange={(next) => patch({ assigneeId: next })}
      onAssigneePress={() => setAgentActionOpen(true)}
      toolbarExtras={taskMetaToolbarExtras}
      splitLabelContextRow
      chipLayout="grid"
    />
  );
}

function TaskDescription({ editor }: { editor: TaskDetailEditor }) {
  const { t } = useI18n();
  const {
    descriptionOpen,
    hasDescriptionText,
    openDescriptionEditor,
    descriptionRef,
    displayDescription,
    descriptionSelection,
    setDescriptionSelection,
    setDescriptionOpen,
    setDescriptionDraft,
    endDescriptionEditRef,
    setDescriptionHeight,
    descriptionHeight,
    readViewText,
    toggleDescriptionCheckbox,
  } = editor;
  return (
    <View className="px-5 pt-5 pb-4">
      <View className="mb-3 flex-row items-center justify-between">
        <Text className="text-base font-semibold text-foreground">
          {t("task.detail.description")}
        </Text>
        {!descriptionOpen && hasDescriptionText && (
          <Pressable
            onPress={openDescriptionEditor}
            hitSlop={8}
            accessibilityLabel={t("common.edit")}
            className="flex-row items-center gap-1 active:opacity-70"
          >
            <UiIcon as={Pencil} className="text-accent-foreground" size={14} />
            <Text className="text-sm text-accent-foreground">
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
          className="rounded-2xl border border-hairline bg-card p-4 text-foreground text-base leading-6"
          multiline
          scrollEnabled={false}
          style={{
            minHeight: descriptionHeight,
            ...MULTILINE_INPUT_ALIGN_TOP,
          }}
        />
      ) : (
        <View className="rounded-2xl border border-hairline bg-card p-4">
          {looksLikeMarkdown(readViewText) ? (
            <MarkdownViewer
              text={readViewText}
              textClassName="text-foreground text-base leading-6"
              onToggleCheckbox={toggleDescriptionCheckbox}
            />
          ) : (
            <Text selectable className="text-foreground text-base leading-6">
              {readViewText}
            </Text>
          )}
        </View>
      )}
    </View>
  );
}

function TaskDetailFrame({
  modal,
  visible,
  onClose,
  children,
}: {
  modal: boolean;
  visible: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!modal) return children;
  return (
    <BottomSheet
      open={visible}
      nativeSheet
      fullHeight
      maxHeightRatio={1}
      avoidKeyboard={false}
      onClose={onClose}
    >
      <TaskDetailSafeAreaProvider style={taskDetailStyles.fill}>
        <SafeAreaView style={taskDetailStyles.fill} edges={["left", "right"]}>
          {children}
        </SafeAreaView>
      </TaskDetailSafeAreaProvider>
    </BottomSheet>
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

function ReadOnlyTask({
  task,
  editor,
  onClose,
}: {
  task: Task;
  editor: TaskDetailEditor;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="pb-8"
    >
      <View className="flex-row flex-wrap items-center justify-between gap-2 border-b border-border p-4">
        <Text className="text-muted-foreground text-sm">
          {t("spaces.readOnly")}
        </Text>
        <View className="flex-row items-center gap-2">
          <TaskAgentTerminalButton task={task} showRunning />
          <Pressable
            accessibilityRole="button"
            onPress={onClose}
            className="min-h-11 justify-center px-3"
          >
            <Text className="text-foreground">{t("task.detail.close")}</Text>
          </Pressable>
        </View>
      </View>
      <View className="gap-4 p-4">
        <Text selectable className="text-foreground text-2xl font-semibold">
          {task.title}
        </Text>
        {task.description ? (
          <MarkdownViewer
            text={task.description}
            textClassName="text-foreground text-base leading-6"
          />
        ) : null}
      </View>
      <View pointerEvents="none">
        <TaskDetailMetadata task={task} editor={editor} />
      </View>
      <TaskAttachmentsSection task={task} />
      <CommentsList task={task} />
    </ScrollView>
  );
}
