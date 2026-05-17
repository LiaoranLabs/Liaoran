import type { TaskPriority } from "@liaoran/shared";
import { buildOptimisticTask } from "@liaoran/shared/util/build-optimistic-task";
import { useLiveQuery } from "@tanstack/react-db";
import * as Crypto from "expo-crypto";
import { router, useLocalSearchParams } from "expo-router";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Folder,
  Inbox,
} from "lucide-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  FlatList,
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
import { Chip } from "../src/components/chip";
import { PRIORITY_OPTIONS } from "../src/lib/task-filters";
import { useStableArray } from "../src/lib/use-stable-array";

function parseDueDate(value: string | string[] | undefined): Date | null {
  if (typeof value !== "string") return null;
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? d : null;
}

interface DuePreset {
  id: string;
  label: string;
  build: () => Date;
}

function endOfDayFrom(base: Date, dayOffset = 0): Date {
  const d = new Date(base);
  d.setDate(d.getDate() + dayOffset);
  d.setHours(23, 59, 59, 999);
  return d;
}

const DUE_PRESETS: DuePreset[] = [
  { id: "today", label: "Today", build: () => endOfDayFrom(new Date(), 0) },
  {
    id: "tomorrow",
    label: "Tomorrow",
    build: () => endOfDayFrom(new Date(), 1),
  },
  {
    id: "next-week",
    label: "+1 week",
    build: () => endOfDayFrom(new Date(), 7),
  },
];

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function matchesPreset(due: Date | null, preset: DuePreset): boolean {
  if (!due) return false;
  return sameDay(due, preset.build());
}

export default function CaptureRoute() {
  const params = useLocalSearchParams<{ dueDate?: string }>();

  const [text, setText] = useState("");
  const [dueDate, setDueDate] = useState<Date | null>(() =>
    parseDueDate(params.dueDate),
  );
  const [priority, setPriority] = useState<TaskPriority | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [mode, setMode] = useState<"main" | "project">("main");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const inputRef = useRef<TextInput>(null);

  const { data: rawProjects } = useLiveQuery((q) =>
    q.from({ project: projectsCollection }),
  );
  const projects = useStableArray(rawProjects);

  const projectName = useMemo(() => {
    if (projectId == null) return "Inbox";
    return projects?.find((p) => p.id === projectId)?.name ?? "Project";
  }, [projectId, projects]);

  // Sheet animation is ~300ms; delayed focus ensures the keyboard
  // rises after the sheet settles.
  useEffect(() => {
    if (mode !== "main") return;
    const t = setTimeout(() => inputRef.current?.focus(), 250);
    return () => clearTimeout(t);
  }, [mode]);

  const canSave = text.trim().length > 0 && !saving;

  async function handleSave() {
    const title = text.trim();
    if (!title) return;
    setSaving(true);
    setSaveError(null);
    try {
      const id = Crypto.randomUUID();
      const tx = tasksCollection.insert(
        buildOptimisticTask(id, {
          title,
          status: "inbox",
          ...(dueDate && { dueDate }),
          ...(priority && { priority }),
          ...(projectId && { projectId }),
        }),
      );
      await tx.isPersisted.promise;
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

  if (mode === "project") {
    const rows: Array<{ id: string | null; name: string }> = [
      { id: null, name: "Inbox (no project)" },
      ...(projects ?? []).map((p) => ({ id: p.id, name: p.name })),
    ];
    return (
      <SafeAreaView className="flex-1 bg-background" edges={["bottom"]}>
        <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
          <Pressable
            onPress={() => setMode("main")}
            hitSlop={8}
            accessibilityLabel="Back to capture"
          >
            <ArrowLeft color="#8a8f98" size={22} />
          </Pressable>
          <Text className="text-foreground text-base font-semibold">
            Project
          </Text>
          <View className="w-6" />
        </View>
        <FlatList
          data={rows}
          keyExtractor={(r) => r.id ?? "__inbox__"}
          renderItem={({ item }) => {
            const selected = item.id === projectId;
            return (
              <Pressable
                onPress={() => {
                  setProjectId(item.id);
                  setMode("main");
                }}
                className="flex-row items-center px-4 py-3 active:bg-muted/20"
              >
                {item.id == null ? (
                  <Inbox color="#8a8f98" size={18} />
                ) : (
                  <Folder color="#8a8f98" size={18} />
                )}
                <Text className="text-foreground text-base ml-3 flex-1">
                  {item.name}
                </Text>
                {selected && <Check color="#5e6ad2" size={18} />}
              </Pressable>
            );
          }}
          ItemSeparatorComponent={() => (
            <View className="h-px bg-border mx-4" />
          )}
        />
      </SafeAreaView>
    );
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
          contentContainerClassName="px-4 py-3 gap-5"
          keyboardShouldPersistTaps="handled"
        >
          {saveError && (
            <View className="bg-destructive/10 border border-destructive/40 rounded-md px-3 py-2">
              <Text className="text-destructive text-sm">{saveError}</Text>
            </View>
          )}

          <TextInput
            ref={inputRef}
            value={text}
            onChangeText={setText}
            multiline
            placeholder="What's on your mind?"
            placeholderTextColor="#8a8f98"
            autoCorrect
            className="text-foreground text-lg"
            style={{ minHeight: 80, textAlignVertical: "top" }}
          />

          <View className="gap-2">
            <Text className="text-muted-foreground text-xs uppercase tracking-wide">
              Due
            </Text>
            <View className="flex-row flex-wrap gap-2">
              <Chip
                label="None"
                active={dueDate == null}
                onPress={() => setDueDate(null)}
              />
              {DUE_PRESETS.map((p) => (
                <Chip
                  key={p.id}
                  label={p.label}
                  active={matchesPreset(dueDate, p)}
                  onPress={() => setDueDate(p.build())}
                />
              ))}
            </View>
          </View>

          <View className="gap-2">
            <Text className="text-muted-foreground text-xs uppercase tracking-wide">
              Priority
            </Text>
            <View className="flex-row flex-wrap gap-2">
              <Chip
                label="None"
                active={priority == null}
                onPress={() => setPriority(null)}
              />
              {PRIORITY_OPTIONS.map((p) => (
                <Chip
                  key={p.value}
                  label={p.label}
                  dotColor={p.dotColor}
                  active={priority === p.value}
                  onPress={() => setPriority(p.value)}
                />
              ))}
            </View>
          </View>

          <View className="gap-2">
            <Text className="text-muted-foreground text-xs uppercase tracking-wide">
              Project
            </Text>
            <Pressable
              onPress={() => setMode("project")}
              className="flex-row items-center justify-between bg-secondary rounded-md px-3 py-3"
            >
              <Text className="text-foreground text-base">{projectName}</Text>
              <ChevronRight color="#8a8f98" size={18} />
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
