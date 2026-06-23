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
import { useLocalSearchParams } from "expo-router";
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
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";
import { tasksCollection } from "../src/collections/tasks";
import { AutoLiaoranBadge } from "../src/components/auto-liaoran-badge";
import { AttachmentPickerButton } from "../src/components/attachment-pickers";
import { DescriptionChip } from "../src/components/description-chip";
import type { RecurrenceRule } from "../src/components/date-sheet";
import { TaskMetaRows } from "../src/components/task-meta-rows";
import { Icon as UiIcon } from "../src/components/ui/icon";
import { useAutoLiaoranCopy } from "../src/lib/auto-liaoran-copy";
import { useAutoLiaoran } from "../src/lib/use-auto-liaoran";
import { useI18n } from "../src/lib/i18n";
import { safeBack } from "../src/lib/navigation";
import { cn } from "../src/lib/utils";
import { PRIORITY_CLASSES, TONE_CLASSES } from "../src/styles/themes/classes";
import { getMutedPlaceholderTextColor } from "../src/styles/themes/placeholders";
import { ThemeConsumer } from "../src/styles/themes/theme-provider";
import {
  useUploadTaskAttachments,
  type UploadAsset,
} from "../src/lib/use-task-attachments";
import type { TranslationKey } from "../src/locales";

type EnergyLevel = NonNullable<Task["energyLevel"]>;

const captureStyles = StyleSheet.create({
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
    minHeight: 72,
    textAlignVertical: "top",
  },
});

function lowerKey(names: readonly string[]): string {
  return [...names].map((n) => n.toLowerCase()).sort().join("\n");
}

interface ChipDisplay {
  icon: LucideIcon;
  textClassName: string;
  bgClassName: string;
  label: string;
}

function priorityChip(
  display: string,
  t: (key: TranslationKey) => string,
): ChipDisplay {
  switch (display) {
    case "Urgent":
      return {
        icon: ChevronsUp,
        textClassName: PRIORITY_CLASSES.urgent.text,
        bgClassName: PRIORITY_CLASSES.urgent.bg,
        label: t("task.priority.urgent"),
      };
    case "High":
      return {
        icon: ChevronUp,
        textClassName: PRIORITY_CLASSES.high.text,
        bgClassName: PRIORITY_CLASSES.high.bg,
        label: t("task.priority.high"),
      };
    case "Medium":
      return {
        icon: Minus,
        textClassName: PRIORITY_CLASSES.medium.text,
        bgClassName: PRIORITY_CLASSES.medium.bg,
        label: t("task.priority.medium"),
      };
    default:
      return {
        icon: ChevronDown,
        textClassName: PRIORITY_CLASSES.low.text,
        bgClassName: PRIORITY_CLASSES.low.bg,
        label: t("task.priority.low"),
      };
  }
}

function chipFor(
  token: ParsedToken,
  t: (key: TranslationKey) => string,
): ChipDisplay {
  if (token.kind === "date") {
    return {
      icon: Calendar,
      textClassName: TONE_CLASSES.warning.text,
      bgClassName: TONE_CLASSES.warning.bg,
      label: token.display,
    };
  }
  if (token.kind === "label") {
    return {
      icon: Tag,
      textClassName: TONE_CLASSES.thinking.text,
      bgClassName: TONE_CLASSES.thinking.bg,
      label: token.display,
    };
  }
  if (token.kind === "context") {
    return {
      icon: AtSign,
      textClassName: TONE_CLASSES.info.text,
      bgClassName: TONE_CLASSES.info.bg,
      label: token.display,
    };
  }
  if (token.kind === "project") {
    return {
      icon: Folder,
      textClassName: TONE_CLASSES.warning.text,
      bgClassName: TONE_CLASSES.warning.bg,
      label: token.display,
    };
  }
  if (token.kind === "recurrence") {
    return {
      icon: RotateCw,
      textClassName: "text-recurrence-foreground",
      bgClassName: "bg-recurrence",
      label: token.display,
    };
  }
  return priorityChip(token.display, t);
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
  const { t } = useI18n();
  const d = chipFor(token, t);
  const textClassName = isUnresolved ? TONE_CLASSES.danger.text : d.textClassName;
  return (
    <View
      className={cn(
        "flex-row items-center gap-1.5 rounded-full border px-2.5 py-1.5",
        isUnresolved
          ? `${TONE_CLASSES.danger.bg} ${TONE_CLASSES.danger.border}`
          : `${d.bgClassName} border-transparent`,
      )}
    >
      <UiIcon as={d.icon} className={textClassName} size={14} />
      <Text className={cn("text-sm", textClassName)}>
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

function parseProjectId(value: string | string[] | undefined): string | null {
  if (typeof value !== "string") return null;
  return value.length > 0 ? value : null;
}

export default function CaptureRoute() {
  const { t } = useI18n();
  const params = useLocalSearchParams<{ dueDate?: string; projectId?: string }>();
  const seedDue = parseDueDate(params.dueDate);
  const seedProjectId = parseProjectId(params.projectId);
  const fallbackRoute = seedDue ? "/(tabs)/today" : "/(tabs)/tasks";

  const [text, setText] = useState("");
  const [description, setDescription] = useState("");
  const [descriptionOpen, setDescriptionOpen] = useState(false);
  const inputRef = useRef<TextInput>(null);
  const descriptionRef = useRef<TextInput>(null);
  const lastParsedProjectKeyRef = useRef<string | null>(null);
  // Guards against a double Save tap during the back navigation transition.
  // Pressable can fire onPress again while the screen is unmounting if
  // the user taps fast; without this each tap would generate a fresh
  // UUID + POST /tasks and duplicate the row.
  const submittingRef = useRef(false);

  // Form fields below the title. The title's parser mirrors into
  // these via per-field effects, so editing the title re-asserts the
  // parsed value while a manual picker tweak survives until the
  // corresponding token in the title changes again.
  const [priority, setPriority] = useState<TaskPriority | null>(null);
  const [projectId, setProjectId] = useState<string | null>(seedProjectId);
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

  const autoLiaoranQueue = useAutoLiaoran();
  const autoLiaoranCopy = useAutoLiaoranCopy();
  const [autoLiaoran, setAutoLiaoran] = useState(false);
  const uploadAttachments = useUploadTaskAttachments();

  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.focus(), 250);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!descriptionOpen) return;
    const timer = setTimeout(() => descriptionRef.current?.focus(), 50);
    return () => clearTimeout(timer);
  }, [descriptionOpen]);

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
    () => (allProjects ?? []).flatMap((p) => (p.name ? [p.name] : [])),
    [allProjects],
  );
  const showDescriptionEditor =
    descriptionOpen || description.trim().length > 0;
  const captureExtraChips = useMemo(
    () =>
      [
        <DescriptionChip
          key="description"
          label={t("task.detail.description")}
          onPress={() => setDescriptionOpen(true)}
        />,
        <AttachmentPickerButton
          key="attach"
          onAssetsPicked={(assets) =>
            setPendingAttachments((prev) => [...prev, ...assets])
          }
        />,
      ],
    [t],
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
  const parsedProjectKey = parsed.projectName?.toLowerCase() ?? null;
  const parsedDueMs = parsed.dueDate ? parsed.dueDate.getTime() : null;
  const parsedLabelKey = lowerKey(parsed.labelNames);
  const parsedContextKey = lowerKey(parsed.contextNames);

  useEffect(() => {
    if (
      parsedProjectKey === null &&
      lastParsedProjectKeyRef.current === null
    ) {
      return;
    }
    lastParsedProjectKeyRef.current = parsedProjectKey;
    setProjectId(parsedProjectId);
  }, [parsedProjectKey, parsedProjectId]);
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

  const canSave = parsed.title.trim().length > 0;

  function handleSave() {
    if (submittingRef.current) return;
    const title = parsed.title.trim();
    if (!title) return;
    submittingRef.current = true;
    const shouldAutoLiaoran = autoLiaoran;

    const id = Crypto.randomUUID();
    // Optimistic insert lands in the collection synchronously, so the
    // row shows up in lists before the radio round-trip completes.
    // Linear-style — no spinner, no waiting on the network.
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
    safeBack(fallbackRoute);
    setAutoLiaoran(false);

    // Persist labels, server round-trip, and attachments in the
    // background. The user is already on the previous screen with
    // the optimistic row visible; failures surface via Alert.
    const capturedLabelNames = [...labelNames];
    const capturedContexts = [...contexts];
    const capturedAttachments = pendingAttachments;
    void (async () => {
      try {
        // Ensure rows for every #label / @context (idempotent server-
        // side). Returns the canonical Label objects we need for the
        // attach + writeUpsert steps — server normalizes names
        // (contexts get a leading `@`).
        const labelCount = capturedLabelNames.length;
        const ensured = await Promise.all([
          ...capturedLabelNames.map((n) => ensureLabelRow(n, "label")),
          ...capturedContexts.map((n) => ensureLabelRow(n, "context")),
        ]);
        const labelObjs = ensured.slice(0, labelCount);
        const contextObjs = ensured.slice(labelCount);

        // attachLabelToTask hits POST /labels/:name/tasks/:taskId,
        // which 404s if the task doesn't exist server-side yet.
        await tx.isPersisted.promise;

        const attached: Label[] = [...labelObjs, ...contextObjs];
        if (attached.length > 0) {
          await Promise.all(
            attached.map((l) => attachLabelToTask(id, l.name)),
          );
          // Mirror the attached labels + contexts onto the local task
          // row via writeUpsert. tasksCollection.update would queue a
          // PATCH whose body schema strips `labels`, so the server's
          // no-label response would clobber our optimistic chips.
          const ctxNames = contextObjs.map((l) => l.name);
          const current = tasksCollection.get(id);
          if (current) {
            tasksCollection.utils.writeUpsert({
              ...current,
              labels: labelObjs,
              contexts: ctxNames.length > 0 ? ctxNames : null,
            });
          }
          void tasksCollection.utils.refetch();
        }

        // Uploads need the saved task id, so flush staged picks after
        // the insert persists. Projectless tasks use the user
        // workspace; project-bound tasks use their project workspace.
        if (capturedAttachments.length > 0) {
          await uploadAttachments.mutateAsync({
            taskId: id,
            assets: capturedAttachments,
          });
        }

        if (shouldAutoLiaoran) {
          try {
            await autoLiaoranQueue.mutateAsync(id);
          } catch {
            Alert.alert(autoLiaoranCopy.badge, autoLiaoranCopy.failed);
          }
        }
      } catch (err) {
        // The optimistic row is rolled back by the tx on insert
        // failure; for label/attachment failures the task itself is
        // saved either way. Either way, surface a non-blocking alert.
        Alert.alert(
          t("mobile.capture.saveFailed"),
          err instanceof Error ? err.message : String(err),
        );
      }
    })();
  }

  function handleCancel() {
    if (text.trim().length > 0) {
      Alert.alert(t("mobile.capture.discardTitle"), t("mobile.capture.discardMessage"), [
        { text: t("mobile.capture.keepEditing"), style: "cancel" },
        {
          text: t("mobile.common.discard"),
          style: "destructive",
          onPress: () => safeBack(fallbackRoute),
        },
      ]);
      return;
    }
    safeBack(fallbackRoute);
  }

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["bottom"]}>
        <View className="flex-row items-center justify-between px-4 py-3.5 border-b border-border">
          <Pressable onPress={handleCancel} hitSlop={8} className="w-16">
            <Text className="text-muted-foreground text-base">
              {t("common.cancel")}
            </Text>
          </Pressable>
          <View className="flex-1 items-center px-2">
            <Text
              className="text-foreground text-base font-semibold"
              numberOfLines={1}
            >
              {t("mobile.capture.title")}
            </Text>
          </View>
          <View className="flex-row items-center justify-end gap-2">
            <AutoLiaoranBadge
              pressed={autoLiaoran}
              onPressedChange={setAutoLiaoran}
              size="compact"
            />
            <Pressable
              onPress={handleSave}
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
                {t("common.save")}
              </Text>
            </Pressable>
          </View>
        </View>

        <KeyboardAwareScrollView
          bottomOffset={24}
          style={captureStyles.fill}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          onScrollBeginDrag={Keyboard.dismiss}
          contentContainerStyle={captureStyles.scrollContent}
        >
          <View
            className="w-full min-w-0 px-4 py-3"
            style={captureStyles.stretchWidth}
          >
            <ThemeConsumer>
              {(themeContext) => (
                <TextInput
                  ref={inputRef}
                  value={text}
                  onChangeText={setText}
                  multiline
                  placeholder={t("mobile.capture.placeholder")}
                  placeholderTextColor={getMutedPlaceholderTextColor(
                    themeContext?.theme.colors.mutedForeground,
                  )}
                  autoCorrect
                  returnKeyType="done"
                  submitBehavior="blurAndSubmit"
                  onSubmitEditing={Keyboard.dismiss}
                  className="w-full min-w-0 text-foreground text-xl leading-7"
                  scrollEnabled={false}
                  lineBreakStrategyIOS="standard"
                  lineBreakModeIOS="char"
                  textBreakStrategy="highQuality"
                  style={captureStyles.titleInput}
                />
              )}
            </ThemeConsumer>
            {parsed.tokens.length > 0 && (
              <View className="flex-row flex-wrap gap-2 mt-3.5">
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
              <Text className="text-muted-foreground/60 text-sm mt-3">
                {t("mobile.capture.tip")}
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
            splitLabelContextRow
            chipLayout="grid"
            extraChips={captureExtraChips}
          />

          {/* Attachments are staged locally and uploaded after the task
              is created because the endpoint needs taskId. */}
          {pendingAttachments.length > 0 && (
            <View className="border-t border-border">
              <View className="flex-row items-center justify-between px-4 py-2.5">
                <Text className="text-muted-foreground text-base">
                  {t("mobile.capture.attachments")}
                </Text>
              </View>
              {pendingAttachments.map((a, i) => (
                <View
                  key={`${a.uri}:${i}`}
                  className="flex-row items-center px-4 py-3 border-t border-border/60"
                >
                  <UiIcon
                    as={FileText}
                    className="text-muted-foreground"
                    size={16}
                  />
                  <Text
                    className="text-foreground text-base flex-1 ml-3"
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
                    <UiIcon
                      as={X}
                      className="text-muted-foreground"
                      size={16}
                    />
                  </Pressable>
                </View>
              ))}
            </View>
          )}

          {showDescriptionEditor && (
            <View className="px-4 py-3.5 border-t border-border">
              <Text className="text-muted-foreground text-base mb-2">
                {t("task.detail.description")}
              </Text>
              <TextInput
                ref={descriptionRef}
                value={description}
                onChangeText={setDescription}
                onBlur={() => {
                  if (description.trim().length === 0) {
                    setDescription("");
                    setDescriptionOpen(false);
                  }
                }}
                placeholder={t("quickAdd.descriptionPlaceholder")}
                className="text-foreground text-lg leading-6"
                multiline
                style={{ minHeight: 80, textAlignVertical: "top" }}
              />
            </View>
          )}
        </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}
