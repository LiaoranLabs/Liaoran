import {
  createLocalTask,
  decodeTaskExport,
  prepareTaskImport,
  TASK_IMPORT_ERROR_KEYS,
  TASK_IMPORT_WARNING_KEYS,
  TaskImportExportError,
  unresolvedImportWarnings,
  type Task,
  type TaskExportPayload,
  type TaskImportWarning,
  type TaskPriority,
  type TaskRecurrence,
} from "@liaoran/shared";
import { findSecretaryAgent } from "@liaoran/shared/agent/display-name";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { randomUUID } from "@liaoran/shared/util/uuid";
import {
  type ParsedToken,
  parseTaskInput,
} from "@liaoran/shared/task-input/parse-task-input";
import { useLocalSearchParams } from "expo-router";
import {
  AtSign,
  Calendar,
  ChevronDown,
  ChevronUp,
  ChevronsUp,
  Bot,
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
import { AttachmentPickerButton } from "../src/components/attachment-pickers";
import { TaskMetaRows } from "../src/components/task-meta-rows";
import { Icon as UiIcon } from "../src/components/ui/icon";
import { useI18n } from "../src/lib/i18n";
import { useAgents } from "../src/lib/use-agents";
import { localFirstClient } from "../src/lib/local-first";
import { safeBack } from "../src/lib/navigation";
import { cn } from "../src/lib/utils";
import { MULTILINE_INPUT_ALIGN_TOP } from "../src/styles/text-metrics";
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
    ...MULTILINE_INPUT_ALIGN_TOP,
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
  const [assigneeId, setAssigneeId] = useState<string | null>(null);
  const inputRef = useRef<TextInput>(null);
  const lastParsedProjectKeyRef = useRef<string | null>(null);
  const importGenerationRef = useRef(0);
  const importingRef = useRef(false);
  const importedRef = useRef(false);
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
  const [recurrence, setRecurrence] = useState<TaskRecurrence | null>(null);
  const [labelNames, setLabelNames] = useState<string[]>([]);
  const [contexts, setContexts] = useState<string[]>([]);
  // Staged picks — the upload endpoint needs a taskId, so we hold these
  // locally and flush them after the task is created.
  const [pendingAttachments, setPendingAttachments] = useState<UploadAsset[]>(
    [],
  );
  const [taskImport, setTaskImport] = useState<{
    importing: boolean;
    imported: {
      owner: TaskExportPayload["owner"];
      status: Task["status"];
      warnings: TaskImportWarning[];
      sourceHadSchedule: boolean;
    } | null;
  }>({ importing: false, imported: null });
  const { importing, imported } = taskImport;

  const uploadAttachments = useUploadTaskAttachments();
  const agentsQuery = useAgents();
  const secretary = useMemo(
    () => findSecretaryAgent(agentsQuery.data ?? []),
    [agentsQuery.data],
  );

  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.focus(), 250);
    return () => {
      clearTimeout(t);
      importGenerationRef.current += 1;
      importingRef.current = false;
    };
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
    () => (allProjects ?? []).flatMap((p) => (p.name ? [p.name] : [])),
    [allProjects],
  );

  const captureToolbarExtras = (
    <AttachmentPickerButton
      iconOnly
      onAssetsPicked={(assets) =>
        setPendingAttachments((prev) => [...prev, ...assets])
      }
    />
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
    if (importedRef.current) return;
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
    if (importedRef.current) return;
    if (parsed.dueDate) setDueDate(parsed.dueDate);
  }, [parsedDueMs]);
  useEffect(() => {
    if (importedRef.current) return;
    setPriority(parsed.priority);
  }, [parsed.priority]);
  useEffect(() => {
    if (importedRef.current) return;
    setRecurrence(
      parsed.recurrence
        ? { rule: parsed.recurrence, strategy: "fluid" }
        : null,
    );
  }, [parsed.recurrence]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: parsedLabelKey is the stable signature for parsed.labelNames
  useEffect(() => {
    if (importedRef.current) return;
    setLabelNames([...parsed.labelNames]);
  }, [parsedLabelKey]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: parsedContextKey is the stable signature for parsed.contextNames
  useEffect(() => {
    if (importedRef.current) return;
    setContexts([...parsed.contextNames]);
  }, [parsedContextKey]);

  async function importTaskFromTitle(
    payload: TaskExportPayload,
    generation: number,
  ) {
    try {
      // Human-owned exports never wait for the agent directory. Liaoran
      // exports retry the directory once before reporting no agent.
      let importSecretary = secretary;
      if (
        payload.owner === "liaoran" &&
        (agentsQuery.data === undefined || !importSecretary)
      ) {
        try {
          const refreshed = await agentsQuery.refetch();
          importSecretary = findSecretaryAgent(refreshed.data ?? []);
        } catch {
          importSecretary = undefined;
        }
      }
      if (generation !== importGenerationRef.current) return;
      if (payload.owner === "liaoran" && !importSecretary) {
        importingRef.current = false;
        setTaskImport((current) => ({ ...current, importing: false }));
        Alert.alert(t("task.automation.import"), t("task.automation.noAgent"));
        return;
      }
      const prepared = prepareTaskImport(payload, {
        liaoranAgentId: importSecretary?.id,
      });
      if (generation !== importGenerationRef.current) return;
      const input = prepared.input;
      importingRef.current = false;
      importedRef.current = true;
      setTaskImport({
        importing: false,
        imported: {
          owner: payload.owner,
          status: input.status ?? "inbox",
          warnings: prepared.warnings,
          sourceHadSchedule: prepared.sourceHadSchedule,
        },
      });
      setText(input.title);
      setDescription(input.description ?? "");
      setAssigneeId(input.assigneeId ?? null);
      setDueDate(input.dueDate ?? null);
      setRecurrence(input.recurrence ?? null);
      setPriority(input.priority ?? null);
      setEnergyLevel(input.energyLevel ?? null);
      setProjectId(null);
      setSectionId(null);
      setLabelNames([]);
      setContexts([]);
      setPendingAttachments([]);
    } catch (caught) {
      if (generation !== importGenerationRef.current) return;
      importingRef.current = false;
      setTaskImport((current) => ({ ...current, importing: false }));
      Alert.alert(
        t("task.automation.import"),
        t(
          caught instanceof TaskImportExportError
            ? TASK_IMPORT_ERROR_KEYS[caught.code]
            : TASK_IMPORT_ERROR_KEYS.invalid,
        ),
      );
    }
  }

  function handleTitleChange(nextText: string) {
    const generation = importGenerationRef.current + 1;
    importGenerationRef.current = generation;
    let payload: TaskExportPayload;
    try {
      payload = decodeTaskExport(nextText);
    } catch {
      // Decode failures — including malformed, unsupported, and oversized
      // content — are ordinary title text, so the existing parser owns them.
      importingRef.current = false;
      setTaskImport((current) =>
        current.importing ? { ...current, importing: false } : current,
      );
      setText(nextText);
      return;
    }

    // A complete export never lands in the title field. Keep the existing
    // draft untouched until prepare succeeds, and synchronously block Save.
    importingRef.current = true;
    setTaskImport((current) => ({ ...current, importing: true }));
    void importTaskFromTitle(payload, generation);
  }

  const importWarnings = imported?.owner === "liaoran"
    ? unresolvedImportWarnings(
        imported.warnings,
        imported.sourceHadSchedule,
        dueDate,
        recurrence,
      )
    : [];
  const savedTitle = imported ? text.trim() : parsed.title.trim();
  const canSave =
    savedTitle.length > 0 &&
    !importing &&
    importWarnings.length === 0;

  function handleSave() {
    if (submittingRef.current || importingRef.current) return;
    const title = savedTitle;
    if (!title) return;
    if (imported?.owner === "liaoran") {
      const warnings = unresolvedImportWarnings(
        imported.warnings,
        imported.sourceHadSchedule,
        dueDate,
        recurrence,
        new Date(),
      );
      if (warnings.length > 0) {
        Alert.alert(
          t("task.automation.import"),
          t(TASK_IMPORT_WARNING_KEYS[warnings[0]]),
        );
        return;
      }
    }
    submittingRef.current = true;

    const id = randomUUID();
    safeBack(fallbackRoute);

    const capturedLabelNames = [...labelNames];
    const capturedContexts = [...contexts];
    const capturedAttachments = pendingAttachments;
    void (async () => {
      try {
        await createLocalTask(localFirstClient, {
          id,
          title,
          // The prepared import owns the status rule; plain captures
          // land in the inbox.
          status: imported?.status ?? "inbox",
          description: description.trim() ? description.trim() : null,
          ...(dueDate && { dueDate }),
          ...(priority && { priority }),
          ...(projectId && { projectId }),
          ...(sectionId && { sectionId }),
          ...(energyLevel && { energyLevel }),
          ...(assigneeId && { assigneeId }),
          ...(capturedContexts.length > 0 && { contexts: capturedContexts }),
          ...(capturedLabelNames.length > 0 && {
            labelNames: capturedLabelNames,
          }),
          ...(recurrence && {
            recurrence,
          }),
        });

        // Uploads need the saved task id, so flush staged picks after
        // the insert persists. Projectless tasks use the user
        // workspace; project-bound tasks use their project workspace.
        if (capturedAttachments.length > 0) {
          await uploadAttachments.mutateAsync({
            taskId: id,
            assets: capturedAttachments,
          });
        }
      } catch (err) {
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
                  onChangeText={handleTitleChange}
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
            {!imported && parsed.tokens.length > 0 && (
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
            {!imported && parsed.tokens.length === 0 && text.length > 0 && (
              <Text className="text-muted-foreground/60 text-sm mt-3">
                {t("mobile.capture.tip")}
              </Text>
            )}
          </View>

          {imported?.owner === "liaoran" && (
            <View className="mx-4 mb-2 rounded-md border border-info-border bg-info px-3 py-2.5">
              <View className="flex-row items-center gap-2">
                <UiIcon
                  as={Bot}
                  className="text-info-foreground"
                  size={16}
                />
                <Text className="text-sm font-medium text-info-foreground">
                  {t("task.automation.assignedToLiaoran")}
                </Text>
              </View>
              {importWarnings.map((warning) => (
                <Text
                  key={warning}
                  className="mt-1 text-xs text-info-foreground"
                >
                  {t(TASK_IMPORT_WARNING_KEYS[warning])}
                </Text>
              ))}
            </View>
          )}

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
            assigneeId={assigneeId}
            onAssigneeChange={
              imported?.owner === "liaoran" ? undefined : setAssigneeId
            }
            splitLabelContextRow
            chipLayout="grid"
            toolbarExtras={captureToolbarExtras}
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

          <View className="px-4 py-3.5 border-t border-border">
            <Text className="text-muted-foreground text-base mb-2">
              {t("task.detail.description")}
            </Text>
            <TextInput
              value={description}
              onChangeText={setDescription}
              placeholder={t("quickAdd.descriptionPlaceholder")}
              className="text-foreground text-lg leading-6"
              multiline
              style={{ minHeight: 80, ...MULTILINE_INPUT_ALIGN_TOP }}
            />
          </View>
        </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}
