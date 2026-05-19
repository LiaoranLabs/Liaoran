import type { Label } from "@liaoran/shared";
import { buildOptimisticTask } from "@liaoran/shared/util/build-optimistic-task";
import {
  type ParsedToken,
  parseTaskInput,
} from "@liaoran/shared/task-input/parse-task-input";
import { useLiveQuery } from "@tanstack/react-db";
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
  Folder,
  Minus,
  RotateCw,
  Tag,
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
import { projectsCollection } from "../src/collections/projects";
import { tasksCollection } from "../src/collections/tasks";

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
        color: "#f87171",
        bg: "rgba(248,113,113,0.12)",
        label: "Urgent",
      };
    case "High":
      return {
        icon: ChevronUp,
        color: "#fbbf24",
        bg: "rgba(251,191,36,0.12)",
        label: "High",
      };
    case "Medium":
      return {
        icon: Minus,
        color: "#8a8f98",
        bg: "rgba(138,143,152,0.12)",
        label: "Medium",
      };
    default:
      return {
        icon: ChevronDown,
        color: "#94a3b8",
        bg: "rgba(148,163,184,0.12)",
        label: "Low",
      };
  }
}

function chipFor(token: ParsedToken): ChipDisplay {
  if (token.kind === "date") {
    return {
      icon: Calendar,
      color: "#fcd34d",
      bg: "rgba(245,158,11,0.12)",
      label: token.display,
    };
  }
  if (token.kind === "label") {
    return {
      icon: Tag,
      color: "#a5b4fc",
      bg: "rgba(99,102,241,0.12)",
      label: token.display,
    };
  }
  if (token.kind === "context") {
    return {
      icon: AtSign,
      color: "#93c5fd",
      bg: "rgba(59,130,246,0.12)",
      label: token.display,
    };
  }
  if (token.kind === "project") {
    return {
      icon: Folder,
      color: "#fb923c",
      bg: "rgba(249,115,22,0.12)",
      label: token.display,
    };
  }
  if (token.kind === "recurrence") {
    return {
      icon: RotateCw,
      color: "#34d399",
      bg: "rgba(16,185,129,0.12)",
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
  const d = chipFor(token);
  const Icon = d.icon;
  if (isUnresolved) {
    return (
      <View
        className="flex-row items-center gap-1 rounded-full px-2 py-1"
        style={{
          backgroundColor: "rgba(248,113,113,0.10)",
          borderWidth: 1,
          borderColor: "rgba(248,113,113,0.30)",
        }}
      >
        <Icon color="#fca5a5" size={12} />
        <Text className="text-xs" style={{ color: "#fca5a5" }}>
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
  const params = useLocalSearchParams<{ dueDate?: string }>();
  const seedDue = parseDueDate(params.dueDate);

  const [text, setText] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const inputRef = useRef<TextInput>(null);

  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.focus(), 250);
    return () => clearTimeout(t);
  }, []);

  const { data: allProjects } = useLiveQuery((q) =>
    q.from({ project: projectsCollection }),
  );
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

  const resolvedProjectId = parsed.projectName
    ? (projectByName.get(parsed.projectName.toLowerCase()) ?? null)
    : null;

  const canSave = parsed.title.trim().length > 0 && !saving;

  async function handleSave() {
    const title = parsed.title.trim();
    if (!title) return;
    setSaving(true);
    setSaveError(null);
    try {
      // Create any #label / @context rows the user typed but didn't
      // pick from autocomplete — both kinds in parallel.
      const labelCount = parsed.labelNames.length;
      const ensured = await Promise.all([
        ...parsed.labelNames.map((n) => ensureLabelRow(n, "label")),
        ...parsed.contextNames.map((n) => ensureLabelRow(n, "context")),
      ]);
      const labelObjs = ensured.slice(0, labelCount);
      const contextObjs = ensured.slice(labelCount);

      const id = Crypto.randomUUID();
      const dueDate = parsed.dueDate ?? seedDue;
      const tx = tasksCollection.insert(
        buildOptimisticTask(id, {
          title,
          status: "inbox",
          description: description.trim() ? description.trim() : null,
          ...(dueDate && { dueDate }),
          ...(parsed.priority && { priority: parsed.priority }),
          ...(resolvedProjectId && { projectId: resolvedProjectId }),
          ...(parsed.recurrence && {
            recurrence: {
              rule: parsed.recurrence,
              strategy: "fluid" as const,
            },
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
              placeholderTextColor="#8a8f98"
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

          {/* Notes — separate field so multi-line content doesn't
              run through the parser. */}
          <View className="px-4 py-3 border-t border-border">
            <Text className="text-muted-foreground text-sm mb-2">Notes</Text>
            <TextInput
              value={description}
              onChangeText={setDescription}
              placeholder="Anything else?"
              placeholderTextColor="#8a8f98"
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
