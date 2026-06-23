import {
  formatDueDate,
  type Locale,
  type Task,
  type TaskPriority,
} from "@liaoran/shared";
import { looksLikeMarkdown } from "@liaoran/shared/agent/markdown";
import { useTask } from "@liaoran/shared/hooks/use-tasks";
import { getTaskPillVariant } from "@liaoran/shared/util/task-pill-variant";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { Check, ChevronDown, Sparkles, X } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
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
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";
import { filterLabelsByKind } from "@liaoran/shared/util/label-kind";
import { tasksCollection } from "../../src/collections/tasks";
import { syncTaskLabels } from "../../src/lib/task-labels";
import { CommentsList } from "../../src/components/comments-list";
import { DescriptionChip } from "../../src/components/description-chip";
import { MarkdownViewer } from "../../src/components/markdown-viewer";
import { StatusPickerSheet } from "../../src/components/status-picker-sheet";
import {
  buildStatusPatch,
  getVariantDisplay,
} from "../../src/components/status-picker-sheet.helpers";
import {
  AgentActivityBanner,
  AgentRunsList,
} from "../../src/components/task-agent-section";
import {
  TaskAttachmentPickerChip,
  TaskAttachmentsSection,
} from "../../src/components/task-attachments-section";
import { TaskMetaRows } from "../../src/components/task-meta-rows";
import { Icon as UiIcon } from "../../src/components/ui/icon";
import { useAgentTasks } from "../../src/lib/use-agents";
import { useAutoLiaoranCopy } from "../../src/lib/auto-liaoran-copy";
import { useI18n } from "../../src/lib/i18n";
import { normalizeTaskContexts } from "../../src/lib/normalize-task-contexts";
import { useTaskDetailLiaoran } from "../../src/lib/use-auto-liaoran";
import { getMutedPlaceholderTextColor } from "../../src/styles/themes/placeholders";
import { ThemeConsumer } from "../../src/styles/themes/theme-provider";

type EnergyLevel = NonNullable<Task["energyLevel"]>;
const TITLE_INPUT_MIN_HEIGHT = 32;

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
    textAlignVertical: "top",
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
  if (variant === "someday" && task.reviewAt) {
    return ` · ${formatDueDate(task.reviewAt, { locale })}`;
  }
  return "";
}

function closeTaskDetail() {
  if (router.canGoBack()) {
    router.back();
    return;
  }

  router.replace("/(tabs)/today");
}

interface AutoGrowingTitleInputProps {
  value: string;
  onChangeText: (value: string) => void;
  onBlur: () => void;
  placeholderTextColor: string;
}

function AutoGrowingTitleInput({
  value,
  onChangeText,
  onBlur,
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
      onBlur={onBlur}
      placeholder="Task title"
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

  // Local drafts so typing doesn't fire a mutation per keystroke. Commit on blur.
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const [descriptionDraft, setDescriptionDraft] = useState<string | null>(null);
  const [descriptionOpen, setDescriptionOpen] = useState(false);
  const descriptionRef = useRef<TextInput>(null);
  const [statusSheetOpen, setStatusSheetOpen] = useState(false);
  const { t, locale } = useI18n();

  useEffect(() => {
    if (!descriptionOpen) return;
    const timer = setTimeout(() => descriptionRef.current?.focus(), 50);
    return () => clearTimeout(timer);
  }, [descriptionOpen]);

  const displayDescription = descriptionDraft ?? task?.description ?? "";
  const descriptionLooksLikeMarkdown = looksLikeMarkdown(displayDescription);
  const showDescriptionEditor =
    descriptionOpen || displayDescription.trim().length > 0;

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
    tasksCollection.update(task!.id, (draft) => {
      Object.assign(draft, body);
    });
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
    commitTitleDraft();
    commitDescriptionDraft();
    closeTaskDetail();
  }

  function handleStatusSelect(next: Task["status"]) {
    patch(buildStatusPatch(task!, next));
  }

  const displayTitle = titleDraft ?? task.title;
  const taskMetaExtraChips = [
    <DescriptionChip
      key="description"
      label={t("task.detail.description")}
      onPress={() => setDescriptionOpen(true)}
    />,
    <TaskAttachmentPickerChip key="attach" task={task} />,
  ];

  // Contexts come through task.contexts; filter task.labels (which
  // now carries both kinds) so only label-kind names land in the chip
  // strip.
  const taskLabelNames = filterLabelsByKind(task.labels, "label").map(
    (l) => l.name,
  );
  const taskContexts = normalizeTaskContexts(task.contexts);

  const variant = getTaskPillVariant(task);
  const variantDisplay = getVariantDisplay(variant);
  const VariantIcon = variantDisplay.icon;
  const suffix = buildSuffix(task, variant, locale);
  const supportsDueRecurrence = task.status !== "someday";

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
        <View className="flex-row items-center justify-between px-4 py-3.5 border-b border-border">
          <Pressable onPress={closeTaskDetail} hitSlop={8}>
            <UiIcon as={X} className="text-muted-foreground" size={22}  />
          </Pressable>
          <View className="flex-row items-center gap-2">
            <TaskDetailLiaoranButton task={task} />
            <Pressable
              onPress={handleSave}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t("common.save")}
            >
              <Text className="text-primary text-base font-medium">
                {t("common.save")}
              </Text>
            </Pressable>
          </View>
        </View>

        <KeyboardAwareScrollView
          bottomOffset={24}
          style={taskDetailStyles.fill}
          contentContainerStyle={taskDetailStyles.scrollContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          onScrollBeginDrag={Keyboard.dismiss}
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
                  onBlur={commitTitleDraft}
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
            className="flex-row items-center border-t border-b border-border px-4 py-3.5 active:bg-muted/20"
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

          <AgentActivityBanner task={task} />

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
            // Someday tasks don't have a due date — they have a
            // review-at reminder. Swap the row's binding so the same
            // calendar UI edits `reviewAt` while the status sits in
            // someday (mirrors web's separate "Someday…" popover that
            // binds InlineCalendar to reviewAt).
            duePlaceholder={
              task.status === "someday"
                ? t("task.status.someday")
                : t("mobile.meta.addDue")
            }
            dueDate={
              task.status === "someday"
                ? task.reviewAt ?? null
                : task.dueDate ?? null
            }
            onDueDateChange={(next) => {
              if (task.status === "someday") {
                patch({ reviewAt: next, recurrence: null });
                return;
              }
              const body: Partial<Task> = { dueDate: next };
              // Setting a due date on an inbox task drops it into the
              // "scheduled" variant — mirror web by promoting status
              // (web's InlineCalendar handler does the same).
              if (next != null && task.status === "inbox") {
                body.status = "next";
                body.reviewAt = null;
              }
              patch(body);
            }}
            recurrence={
              supportsDueRecurrence ? (task.recurrence?.rule ?? null) : null
            }
            onRecurrenceChange={(rule) =>
              patch({
                recurrence:
                  rule === null ? null : { rule, strategy: "fluid" },
              })
            }
            supportsRecurrence={supportsDueRecurrence}
            contexts={taskContexts}
            onContextsChange={(names) => {
              // The label JOIN is the canonical source for both
              // labels and contexts. Going through syncTaskLabels
              // diffs against the current set and fires attach /
              // detach requests — PATCH /tasks/:id with labels
              // would be silently stripped by the body schema.
              void syncTaskLabels(task!.id, names, "context");
            }}
            labelNames={taskLabelNames}
            onLabelNamesChange={(names) => {
              void syncTaskLabels(task!.id, names, "label");
            }}
            assigneeId={task.assigneeId ?? null}
            onAssigneeChange={(next) => patch({ assigneeId: next })}
            extraChips={taskMetaExtraChips}
            splitLabelContextRow
            chipLayout="grid"
          />

          {showDescriptionEditor && (
            <View className="px-4 py-3.5 border-b border-border">
              <Text className="text-muted-foreground text-base mb-2">
                {t("task.detail.description")}
              </Text>
              {descriptionOpen ? (
                <TextInput
                  ref={descriptionRef}
                  value={displayDescription}
                  onChangeText={setDescriptionDraft}
                  onBlur={commitDescriptionDraft}
                  placeholder={t("task.detail.descriptionPlaceholder")}
                  className="text-foreground text-lg leading-6"
                  multiline
                  style={{ minHeight: 80, textAlignVertical: "top" }}
                />
              ) : (
                <Pressable
                  onPress={() => setDescriptionOpen(true)}
                  className="rounded-lg border border-border bg-card px-3.5 py-3 active:bg-muted/20"
                >
                  {descriptionLooksLikeMarkdown ? (
                    <MarkdownViewer
                      text={displayDescription}
                      textClassName="text-foreground text-base leading-6"
                    />
                  ) : (
                    <Text
                      selectable
                      className="text-foreground text-base leading-6"
                    >
                      {displayDescription}
                    </Text>
                  )}
                </Pressable>
              )}
            </View>
          )}

          <TaskAttachmentsSection task={task} />

          <AgentRunsList task={task} />

          <View className="px-4 py-2.5 border-b border-border">
            <Text className="text-muted-foreground text-base">Comments</Text>
          </View>
          <CommentsList task={task} />

          <View className="h-12" />
        </KeyboardAwareScrollView>

        <StatusPickerSheet
          open={statusSheetOpen}
          value={task.status}
          onSelect={handleStatusSelect}
          onClose={() => setStatusSheetOpen(false)}
        />
    </SafeAreaView>
  );
}

function TaskDetailLiaoranButton({ task }: { task: Task }) {
  const ask = useTaskDetailLiaoran();
  const autoLiaoranCopy = useAutoLiaoranCopy();
  const { data: rows = [] } = useAgentTasks(task.id);
  const label = autoLiaoranCopy.badge;
  const activeRun = rows.find(
    (row) =>
      row.kind === "gtd-task-triage" &&
      (row.status === "pending" || row.status === "running"),
  );
  const busy = ask.isPending || !!activeRun;
  const active = busy;

  async function handlePress() {
    if (activeRun) {
      router.push({
        pathname: "/agents/tasks/[agentTaskId]/terminal",
        params: { agentTaskId: activeRun.id },
      });
      return;
    }
    if (ask.isPending) return;
    try {
      await ask.mutateAsync(task.id);
    } catch (err) {
      Alert.alert(
        label,
        err instanceof Error ? err.message : autoLiaoranCopy.detailFailed,
      );
    }
  }

  return (
    <Pressable
      onPress={handlePress}
      disabled={ask.isPending}
      accessibilityRole="button"
      accessibilityState={{ busy: ask.isPending, selected: active }}
      accessibilityLabel={autoLiaoranCopy.detailA11y}
      hitSlop={8}
      className={
        active
          ? "relative h-8 w-8 shrink-0 items-center justify-center rounded-full border border-primary bg-primary active:opacity-80"
          : "relative h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border bg-card active:opacity-80"
      }
      style={{ opacity: ask.isPending ? 0.6 : 1 }}
    >
      {busy ? (
        <ActivityIndicator size="small" color="white" />
      ) : (
        <UiIcon as={Sparkles} className="text-muted-foreground" size={15} />
      )}
      {active && (
        <View className="absolute bottom-0 right-0 size-3 items-center justify-center rounded-full bg-primary-foreground">
          <UiIcon as={Check} className="text-primary" size={8} />
        </View>
      )}
    </Pressable>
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
function BlockerReasonBanner({ value, onChange }: BlockerReasonBannerProps) {
  const [draft, setDraft] = useState(value ?? "");

  return (
    <View className="mx-4 mt-3 mb-1 rounded-lg border border-danger-border bg-danger px-3.5 py-3">
      <Text className="text-danger-foreground text-sm font-semibold uppercase mb-1.5">
        Blocked
      </Text>
      <TextInput
        value={draft}
        onChangeText={setDraft}
        onBlur={() => {
          if (draft !== (value ?? "")) onChange(draft.trim());
        }}
        placeholder="What's blocking this task?"
        className="text-danger-foreground text-base"
        style={{
          fontSize: 16,
          lineHeight: 22,
          padding: 0,
          textAlignVertical: "center",
          includeFontPadding: false,
        }}
      />
    </View>
  );
}
