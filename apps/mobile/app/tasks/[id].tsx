import type { Task, TaskPriority } from "@liaoran/shared";
import { getTaskPillVariant } from "@liaoran/shared/util/task-pill-variant";
import { eq } from "@tanstack/db";
import { useLiveQuery } from "@tanstack/react-db";
import { router, useLocalSearchParams } from "expo-router";
import { Trash2, X } from "lucide-react-native";
import { useEffect, useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { filterLabelsByKind } from "@liaoran/shared/util/label-kind";
import { tasksCollection } from "../../src/collections/tasks";
import { syncTaskLabels } from "../../src/lib/task-labels";
import { CommentsList } from "../../src/components/comments-list";
import {
  StatusPickerSheet,
  buildStatusPatch,
  getVariantDisplay,
} from "../../src/components/status-picker-sheet";
import {
  AgentActivityBanner,
  AgentRunsList,
} from "../../src/components/task-agent-section";
import { TaskAttachmentsSection } from "../../src/components/task-attachments-section";
import { TaskMetaRows } from "../../src/components/task-meta-rows";
import { useThemeColors, useTheme } from "../../src/styles/themes/use-theme-colors";
import { STATUS_COLORS } from "../../src/styles/themes/colors";

type EnergyLevel = NonNullable<Task["energyLevel"]>;

function formatScheduled(value: Date | string | null | undefined): string {
  if (!value) return "";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function buildSuffix(task: Task, variant: ReturnType<typeof getTaskPillVariant>): string {
  if (variant === "scheduled" && task.dueDate) {
    return ` · ${formatScheduled(task.dueDate)}`;
  }
  if (variant === "waiting" && task.blockerReason?.trim()) {
    const reason = task.blockerReason.trim();
    return `: ${reason.length > 32 ? `${reason.slice(0, 32)}…` : reason}`;
  }
  if (variant === "someday" && task.reviewAt) {
    return ` · ${formatScheduled(task.reviewAt)}`;
  }
  return "";
}

export default function TaskDetail() {
  const theme = useTheme();

  const c = useThemeColors();
  const { id } = useLocalSearchParams<{ id: string }>();

  const { data: matches } = useLiveQuery((q) =>
    q.from({ task: tasksCollection }).where(({ task }) => eq(task.id, id as string)),
  );
  const task = matches?.[0];

  // Local drafts so typing doesn't fire a mutation per keystroke. Commit on blur.
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState<string | null>(null);
  const [statusSheetOpen, setStatusSheetOpen] = useState(false);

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
          onPress={() => router.back()}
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

  function handleStatusSelect(next: Task["status"]) {
    patch(buildStatusPatch(task!, next));
  }

  function handleDelete() {
    Alert.alert("Delete task?", "This cannot be undone.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          tasksCollection.delete(task!.id);
          router.back();
        },
      },
    ]);
  }

  const displayTitle = titleDraft ?? task.title;
  const displayNotes = notesDraft ?? task.description ?? "";

  // Contexts come through task.contexts; filter task.labels (which
  // now carries both kinds) so only label-kind names land in the chip
  // strip.
  const taskLabelNames = filterLabelsByKind(task.labels, "label").map(
    (l) => l.name,
  );

  const variant = getTaskPillVariant(task);
  const variantDisplay = getVariantDisplay(variant);
  const VariantIcon = variantDisplay.icon;
  const suffix = buildSuffix(task, variant);

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        className="flex-1"
      >
        <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
          <Pressable onPress={() => router.back()} hitSlop={8}>
            <X color={c.mutedForeground} size={22} />
          </Pressable>
          <Pressable onPress={handleDelete} hitSlop={8}>
            <Trash2 color={theme.colors.destructive} size={20} />
          </Pressable>
        </View>

        <ScrollView className="flex-1" keyboardShouldPersistTaps="handled">
          <View className="px-4 py-3">
            <TextInput
              value={displayTitle}
              onChangeText={setTitleDraft}
              onBlur={() => {
                if (titleDraft != null && titleDraft.trim() !== task.title) {
                  patch({ title: titleDraft.trim() });
                }
                setTitleDraft(null);
              }}
              placeholder="Task title"
              placeholderTextColor={c.mutedForeground}
              className="text-foreground text-xl font-semibold"
              multiline
            />
          </View>

          <Pressable
            onPress={() => setStatusSheetOpen(true)}
            className="flex-row items-center px-4 py-3 border-b border-border active:bg-muted/20"
          >
            <VariantIcon color={variantDisplay.tone} size={18} />
            <Text className="text-muted-foreground text-sm ml-3 w-20">
              Status
            </Text>
            <Text
              className="text-foreground text-base flex-1"
              numberOfLines={1}
            >
              <Text style={{ color: variantDisplay.tone, fontWeight: "600" }}>
                {variantDisplay.label}
              </Text>
              {suffix}
            </Text>
          </Pressable>

          {task.status === "blocked" && (
            <BlockerReasonBanner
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
            dueLabel={task.status === "someday" ? "Someday" : "Due"}
            dueDate={
              task.status === "someday"
                ? task.reviewAt ?? null
                : task.dueDate ?? null
            }
            onDueDateChange={(next) => {
              if (task.status === "someday") {
                patch({ reviewAt: next });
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
            recurrence={task.recurrence?.rule ?? null}
            onRecurrenceChange={(rule) =>
              patch({
                recurrence:
                  rule === null ? null : { rule, strategy: "fluid" },
              })
            }
            contexts={task.contexts ?? []}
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
          />

          <View className="px-4 py-3 border-b border-border">
            <Text className="text-muted-foreground text-sm mb-2">Notes</Text>
            <TextInput
              value={displayNotes}
              onChangeText={setNotesDraft}
              onBlur={() => {
                if (notesDraft != null && notesDraft !== (task.description ?? "")) {
                  patch({
                    description: notesDraft.length > 0 ? notesDraft : null,
                  });
                }
                setNotesDraft(null);
              }}
              placeholder="Anything else?"
              placeholderTextColor={c.mutedForeground}
              className="text-foreground text-base"
              multiline
              style={{ minHeight: 80, textAlignVertical: "top" }}
            />
          </View>

          <TaskAttachmentsSection task={task} />

          <AgentRunsList task={task} />

          <View className="px-4 py-2 border-b border-border">
            <Text className="text-muted-foreground text-sm">Comments</Text>
          </View>
          <CommentsList taskId={task.id} />

          <View className="h-12" />
        </ScrollView>

        <StatusPickerSheet
          open={statusSheetOpen}
          value={task.status}
          onSelect={handleStatusSelect}
          onClose={() => setStatusSheetOpen(false)}
        />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

interface BlockerReasonBannerProps {
  value: string | null | undefined;
  onChange: (next: string) => void;
}

/**
 * Mirrors web's BlockerBanner (apps/web/src/components/task-state-row.tsx):
 * a red inline editor that appears whenever status === "blocked", so the
 * "what's blocking you?" detail stays one tap away.
 */
function BlockerReasonBanner({ value, onChange }: BlockerReasonBannerProps) {
  const [draft, setDraft] = useState(value ?? "");

  useEffect(() => {
    setDraft(value ?? "");
  }, [value]);

  return (
    <View className="mx-4 mt-3 mb-1 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2">
      <Text className="text-red-300 text-xs font-semibold uppercase mb-1">
        Blocked
      </Text>
      <TextInput
        value={draft}
        onChangeText={setDraft}
        onBlur={() => {
          if (draft !== (value ?? "")) onChange(draft.trim());
        }}
        placeholder="What's blocking this task?"
        placeholderTextColor={STATUS_COLORS.danger.fg}
        className="text-red-200 text-sm"
        style={{
          fontSize: 14,
          lineHeight: 20,
          padding: 0,
          textAlignVertical: "center",
          includeFontPadding: false,
        }}
      />
    </View>
  );
}
