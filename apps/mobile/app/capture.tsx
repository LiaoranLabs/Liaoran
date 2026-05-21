import type { Label, Task, TaskPriority } from "@liaoran/shared";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { buildOptimisticTask } from "@liaoran/shared/util/build-optimistic-task";
import {
  type ParsedToken,
  parseTaskInput,
} from "@liaoran/shared/task-input/parse-task-input";
import {
  attachLabelToTask,
  ensureLabel as ensureLabelRow,
} from "../src/lib/task-labels";
import * as Crypto from "expo-crypto";
import { router, useLocalSearchParams } from "expo-router";
import {
  AtSign,
  Calendar,
  ChevronDown,
  ChevronUp,
  ChevronsUp,
  FileText,
  Folder,
  Minus,
  RotateCw,
  Tag,
  X,
  type LucideIcon,
} from "lucide-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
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
import { tasksCollection } from "../src/collections/tasks";
import { AttachmentPickerButton } from "../src/components/attachment-pickers";
import type { RecurrenceRule } from "../src/components/date-sheet";
import { TaskMetaRows } from "../src/components/task-meta-rows";
import { useThemeColors } from "../src/styles/themes/use-theme-colors";
import { useTheme } from "../src/styles/themes/use-theme-colors";
import { STATUS_COLORS } from "../src/styles/themes/colors";
import {
  useUploadTaskAttachments,
  type UploadAsset,
} from "../src/lib/use-task-attachments";

type EnergyLevel = NonNullable<Task["energyLevel"]>;

function lowerKey(names: readonly string[]): string {
  return [...names].map((n) => n.toLowerCase()).sort().join("\n");
}

interface ChipDisplay {
  icon: LucideIcon;
  color: string;
  bg: string;
  label: string;
}

function priorityChip(display: string): ChipDisplay {
  switch (display) {
    case "Urgent":
      return {
        icon: ChevronsUp,
        color: STATUS_COLORS.danger.fg,
        bg: STATUS_COLORS.danger.bg,
        label: "Urgent",
      };
    case "High":
      return {
        icon: ChevronUp,
        color: STATUS_COLORS.warning.fg,
        bg: STATUS_COLORS.warning.bg,
        label: "High",
      };
    case "Medium":
      return {
        icon: Minus,
        color: STATUS_COLORS.neutral.fg,
        bg: STATUS_COLORS.neutral.bg,
        label: "Medium",
      };
    default:
      return {
        icon: ChevronDown,
        color: STATUS_COLORS.neutral.fg,
        bg: STATUS_COLORS.neutral.bg,
        label: "Low",
      };
  }
}

function chipFor(token: ParsedToken): ChipDisplay {
  if (token.kind === "date") {
    return {
      icon: Calendar,
      color: STATUS_COLORS.warning.fg,
      bg: STATUS_COLORS.warning.bg,
      label: token.display,
    };
  }
  if (token.kind === "label") {
    return {
      icon: Tag,
      color: STATUS_COLORS.accent.fg,
      bg: STATUS_COLORS.accent.bg,
      label: token.display,
    };
  }
  if (token.kind === "context") {
    return {
      icon: AtSign,
      color: STATUS_COLORS.info.fg,
      bg: STATUS_COLORS.info.bg,
      label: token.display,
    };
  }
  if (token.kind === "project") {
    return {
      icon: Folder,
      color: STATUS_COLORS.warning.fg,
      bg: STATUS_COLORS.warning.bg,
      label: token.display,
    };
  }
  if (token.kind === "recurrence") {
    return {
      icon: RotateCw,
      color: STATUS_COLORS.success.fg,
      bg: STATUS_COLORS.success.bg,
      label: token.display,
    };
  }
  return priorityChip(token.display);
}

function ParsedChip({
  token,
  isUnresolved,
}: {
  token: ParsedToken;
  /** A `+project` token that didn't match an existing project. We
   *  don't auto-create projects, so render muted-red and skip linking
   *  on save. */
  isUnresolved: boolean;
}) {
  const theme = useTheme();
  const d = chipFor(token);
  const Icon = d.icon;
  if (isUnresolved) {
    return (
      <View
        className="flex-row items-center gap-1 rounded-full px-2 py-1"
        style={{
          backgroundColor: theme.status.danger.bg,
          borderWidth: 1,
          borderColor: theme.status.danger.border,
        }}
      >
        <Icon color={STATUS_COLORS.danger.fg} size={12} />
        <Text className="text-xs" style={{ color: STATUS_COLORS.danger.fg }}>
          {d.label}
        </Text>
      </View>
    );
  }
  return (
    <View
      className="flex-row items-center gap-1 rounded-full px-2 py-1"
      style={{
        backgroundColor: d.bg,
        borderWidth: 1,
        borderColor: "transparent",
      }}
    >
      <Icon color={d.color} size={12} />
      <Text className="text-xs" style={{ color: d.color }}>
        {d.label}
      </Text>
    </View>
  );
}

function parseDueDate(value: string | string[] | undefined): Date | null {
  if (typeof value !== "string") return null;
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? d : null;
}

export default function CaptureRoute() {

  const c = useThemeColors();
  const params = useLocalSearchParams<{ dueDate?: string }>();
  const seedDue = parseDueDate(params.dueDate);

  const [text, setText] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const inputRef = useRef<TextInput>(null);

  // Form fields below the title. The title's parser mirrors into
  // these via per-field effects, so editing the title re-asserts the
  // parsed value while a manual picker tweak survives until the
  // corresponding token in the title changes again.
  const [priority, setPriority] = useState<TaskPriority | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [sectionId, setSectionId] = useState<string | null>(null);
  const [energyLevel, setEnergyLevel] = useState<EnergyLevel | null>(null);
  const [dueDate, setDueDate] = useState<Date | null>(seedDue);
  const [recurrence, setRecurrence] = useState<RecurrenceRule | null>(null);
  const [labelNames, setLabelNames] = useState<string[]>([]);
  const [contexts, setContexts] = useState<string[]>([]);
  // Staged picks — the upload endpoint needs a taskId, so we hold these
  // locally and flush them after the task is created.
  const [pendingAttachments, setPendingAttachments] = useState<UploadAsset[]>(
    [],
  );

  const uploadAttachments = useUploadTaskAttachments();

  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.focus(), 250);
    return () => clearTimeout(t);
  }, []);

  // Capture uses projects for the parser's name→id resolver and the
  // chip-resolution UI; archived projects matter because users may
  // still reference them by name. Match the inline query's "all rows"
  // semantics.
  const { data: allProjects } = useProjects(true);
  const projectByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of allProjects ?? []) {
      if (!p?.name) continue;
      map.set(p.name.toLowerCase(), p.id);
    }
    return map;
  }, [allProjects]);
  const knownProjectNames = useMemo(
    () => (allProjects ?? []).map((p) => p.name).filter(Boolean),
    [allProjects],
  );

  // Reparse on every keystroke. The parser is pure + cheap (a few
  // regex passes + chrono); throttling would just add latency. We
  // hand the parser the workspace's project names so it can resolve
  // a bare "Finish Work report" to project=Work without an explicit
  // `+marker`.
  const parsed = useMemo(
    () => parseTaskInput(text, { knownProjects: knownProjectNames }),
    [text, knownProjectNames],
  );

  const parsedProjectId = parsed.projectName
    ? (projectByName.get(parsed.projectName.toLowerCase()) ?? null)
    : null;
  const parsedDueMs = parsed.dueDate ? parsed.dueDate.getTime() : null;
  const parsedLabelKey = lowerKey(parsed.labelNames);
  const parsedContextKey = lowerKey(parsed.contextNames);

  // biome-ignore lint/correctness/useExhaustiveDependencies: project map is read fresh from latest render
  useEffect(() => {
    setProjectId(parsedProjectId);
  }, [parsedProjectId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: parsedDueMs is the stable signature for parsed.dueDate
  useEffect(() => {
    if (parsed.dueDate) setDueDate(parsed.dueDate);
  }, [parsedDueMs]);
  useEffect(() => {
    setPriority(parsed.priority);
  }, [parsed.priority]);
  useEffect(() => {
    setRecurrence(parsed.recurrence);
  }, [parsed.recurrence]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: parsedLabelKey is the stable signature for parsed.labelNames
  useEffect(() => {
    setLabelNames([...parsed.labelNames]);
  }, [parsedLabelKey]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: parsedContextKey is the stable signature for parsed.contextNames
  useEffect(() => {
    setContexts([...parsed.contextNames]);
  }, [parsedContextKey]);

  const canSave = parsed.title.trim().length > 0 && !saving;

  async function handleSave() {
    const title = parsed.title.trim();
    if (!title) return;
    setSaving(true);
    setSaveError(null);
    try {
      // Ensure rows for every #label / @context (idempotent server-side).
      // Returns the canonical Label objects we need for the attach +
      // writeUpsert steps below — server normalizes names (contexts
      // get a leading `@`), so we mirror those rather than the raw
      // parser/form values.
      const labelCount = labelNames.length;
      const ensured = await Promise.all([
        ...labelNames.map((n) => ensureLabelRow(n, "label")),
        ...contexts.map((n) => ensureLabelRow(n, "context")),
      ]);
      const labelObjs = ensured.slice(0, labelCount);
      const contextObjs = ensured.slice(labelCount);

      const id = Crypto.randomUUID();
      const tx = tasksCollection.insert(
        buildOptimisticTask(id, {
          title,
          status: "inbox",
          description: description.trim() ? description.trim() : null,
          ...(dueDate && { dueDate }),
          ...(priority && { priority }),
          ...(projectId && { projectId }),
          ...(sectionId && { sectionId }),
          ...(energyLevel && { energyLevel }),
          ...(recurrence && {
            recurrence: { rule: recurrence, strategy: "fluid" as const },
          }),
        }),
      );
      await tx.isPersisted.promise;

      // Labels (any kind) attach via POST /labels/:name/tasks/:taskId
      // — the PATCH /tasks/:id schema doesn't accept `labels`, so
      // writing draft.labels alone disappears on the next sync. For
      // kind=context the server re-derives task.contexts from the join.
      const attached: Label[] = [...labelObjs, ...contextObjs];
      await Promise.all(
        attached.map((l) => attachLabelToTask(id, l.name)),
      );
      if (attached.length > 0) {
        // Mirror the attached labels + contexts onto the local task
        // row via writeUpsert. tasksCollection.update would queue a
        // PATCH /tasks/:id whose body schema strips `labels`, and the
        // server's no-label response would clobber our optimistic
        // chips. Server-returned names — the labels service prefixes
        // contexts with `@`, so writing the parser's raw "phone" here
        // would flicker to "@phone" on the next refetch.
        const contextNames = contextObjs.map((l) => l.name);
        const current = tasksCollection.get(id);
        if (current) {
          tasksCollection.utils.writeUpsert({
            ...current,
            labels: labelObjs,
            contexts: contextNames.length > 0 ? contextNames : null,
          });
        }
        // Refetch in the background so the canonical row (with the
        // server-derived joined labels) replaces the optimistic
        // mirror. Fire-and-forget — we don't block the navigation.
        void tasksCollection.utils.refetch();
      }

      // Flush staged attachments now that the task exists. Uploads
      // need projectId on the server side, so we only attempt this
      // when the task is bound to a project — otherwise we hop back
      // immediately and let the user re-attach from task detail later.
      if (pendingAttachments.length > 0 && projectId) {
        try {
          await uploadAttachments.mutateAsync({
            taskId: id,
            assets: pendingAttachments,
          });
        } catch (err) {
          // Don't block the navigation on upload failure — the task
          // is saved either way. Surface a non-blocking alert.
          Alert.alert(
            "Some attachments failed to upload",
            err instanceof Error ? err.message : String(err),
          );
        }
      }

      router.back();
    } catch (e) {
      setSaveError((e as Error).message || "Couldn't save. Try again.");
      setSaving(false);
    }
  }

  function handleCancel() {
    if (text.trim().length > 0 && !saving) {
      Alert.alert("Discard?", "Your draft will be lost.", [
        { text: "Keep editing", style: "cancel" },
        { text: "Discard", style: "destructive", onPress: () => router.back() },
      ]);
      return;
    }
    router.back();
  }

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["bottom"]}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ flex: 1 }}
      >
        <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
          <Pressable onPress={handleCancel} hitSlop={8}>
            <Text className="text-muted-foreground text-base">Cancel</Text>
          </Pressable>
          <Text className="text-foreground text-base font-semibold">
            New task
          </Text>
          <Pressable
            onPress={() => void handleSave()}
            disabled={!canSave}
            hitSlop={8}
          >
            <Text
              className={
                canSave
                  ? "text-primary text-base font-medium"
                  : "text-muted text-base"
              }
            >
              {saving ? "Saving…" : "Save"}
            </Text>
          </Pressable>
        </View>

        <ScrollView
          style={{ flex: 1 }}
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="flex-grow"
        >
          {saveError && (
            <View className="bg-destructive/10 border border-destructive/40 mx-4 mt-3 rounded-md px-3 py-2">
              <Text className="text-destructive text-sm">{saveError}</Text>
            </View>
          )}

          <View className="px-4 py-3">
            <TextInput
              ref={inputRef}
              value={text}
              onChangeText={setText}
              multiline
              placeholder="What needs doing? Try 'Call mom tomorrow 3pm #personal @phone p1'"
              placeholderTextColor={c.mutedForeground}
              autoCorrect
              className="text-foreground text-lg"
              style={{ minHeight: 56, textAlignVertical: "top" }}
            />
            {parsed.tokens.length > 0 && (
              <View className="flex-row flex-wrap gap-1.5 mt-3">
                {parsed.tokens.map((token) => {
                  const lower = token.display.toLowerCase();
                  // Projects aren't auto-created — if the name didn't
                  // resolve, render the chip muted-red and skip the
                  // projectId on save.
                  const isUnresolved =
                    token.kind === "project" && !projectByName.has(lower);
                  return (
                    <ParsedChip
                      key={`${token.kind}:${token.start}`}
                      token={token}
                      isUnresolved={isUnresolved}
                    />
                  );
                })}
              </View>
            )}
            {parsed.tokens.length === 0 && text.length > 0 && (
              <Text className="text-muted-foreground/60 text-xs mt-3">
                Tip: tomorrow · friday 3pm · #label · @context · +project ·
                p1–p4 · every monday · 明天 · 每周一
              </Text>
            )}
          </View>

          {/* Field pickers — the title parser mirrors into these
              live; manual tweaks survive until the corresponding
              title token changes. */}
          <TaskMetaRows
            priority={priority}
            onPriorityChange={setPriority}
            projectId={projectId}
            onProjectChange={setProjectId}
            sectionId={sectionId}
            onSectionChange={setSectionId}
            energyLevel={energyLevel}
            onEnergyChange={setEnergyLevel}
            dueDate={dueDate}
            onDueDateChange={setDueDate}
            recurrence={recurrence}
            onRecurrenceChange={setRecurrence}
            contexts={contexts}
            onContextsChange={setContexts}
            labelNames={labelNames}
            onLabelNamesChange={setLabelNames}
          />

          {/* Attachments — picks are staged locally and uploaded
              after the task is created (the upload endpoint needs a
              taskId + a project binding). */}
          <View className="border-t border-border">
            <View className="flex-row items-center justify-between px-4 py-2">
              <Text className="text-muted-foreground text-sm">Attachments</Text>
              {projectId ? (
                <AttachmentPickerButton
                  onAssetsPicked={(assets) =>
                    setPendingAttachments((prev) => [...prev, ...assets])
                  }
                />
              ) : (
                <Text className="text-muted-foreground text-xs">
                  Needs a project
                </Text>
              )}
            </View>
            {pendingAttachments.map((a, i) => (
              <View
                key={`${a.uri}:${i}`}
                className="flex-row items-center px-4 py-2 border-t border-border/60"
              >
                <FileText color={c.mutedForeground} size={14} />
                <Text
                  className="text-foreground text-sm flex-1 ml-3"
                  numberOfLines={1}
                >
                  {a.name}
                </Text>
                <Pressable
                  onPress={() =>
                    setPendingAttachments((prev) =>
                      prev.filter((_, idx) => idx !== i),
                    )
                  }
                  hitSlop={8}
                >
                  <X color={c.mutedForeground} size={14} />
                </Pressable>
              </View>
            ))}
          </View>

          {/* Notes — separate field so multi-line content doesn't
              run through the parser. */}
          <View className="px-4 py-3 border-t border-border">
            <Text className="text-muted-foreground text-sm mb-2">Notes</Text>
            <TextInput
              value={description}
              onChangeText={setDescription}
              placeholder="Anything else?"
              placeholderTextColor={c.mutedForeground}
              className="text-foreground text-base"
              multiline
              style={{ minHeight: 80, textAlignVertical: "top" }}
            />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
