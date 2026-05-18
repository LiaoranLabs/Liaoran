import type { Label, TaskPriority } from "@liaoran/shared";
import { buildOptimisticTask } from "@liaoran/shared/util/build-optimistic-task";
import { useLiveQuery } from "@tanstack/react-db";
import * as Crypto from "expo-crypto";
import { router, useLocalSearchParams } from "expo-router";
import { Folder, Tag } from "lucide-react-native";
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
import { labelsCollection } from "../src/collections/labels";
import { projectsCollection } from "../src/collections/projects";
import { tasksCollection } from "../src/collections/tasks";
import { Chip } from "../src/components/chip";
import {
  DatePickerRow,
  type RecurrenceRule,
} from "../src/components/date-picker-row";
import { LabelPickerSheet } from "../src/components/label-picker-sheet";
import { ProjectPickerSheet } from "../src/components/project-picker-sheet";
import { PRIORITY_OPTIONS } from "../src/lib/task-filters";

function parseDueDate(value: string | string[] | undefined): Date | null {
  if (typeof value !== "string") return null;
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? d : null;
}

export default function CaptureRoute() {
  const params = useLocalSearchParams<{ dueDate?: string }>();

  const [text, setText] = useState("");
  const [description, setDescription] = useState("");
  const [dueDate, setDueDate] = useState<Date | null>(() =>
    parseDueDate(params.dueDate),
  );
  const [recurrence, setRecurrence] = useState<RecurrenceRule | null>(null);
  const [priority, setPriority] = useState<TaskPriority | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [labelNames, setLabelNames] = useState<string[]>([]);
  const [projectSheetOpen, setProjectSheetOpen] = useState(false);
  const [labelSheetOpen, setLabelSheetOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const inputRef = useRef<TextInput>(null);

  const { data: projects } = useLiveQuery((q) =>
    q.from({ project: projectsCollection }),
  );
  const { data: allLabels } = useLiveQuery((q) =>
    q.from({ label: labelsCollection }),
  );

  const projectName = useMemo(() => {
    if (projectId == null) return "Inbox (no project)";
    return projects?.find((p) => p.id === projectId)?.name ?? "Project";
  }, [projectId, projects]);

  // Sheet animation is ~300ms; delayed focus ensures the keyboard
  // rises after the sheet settles.
  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.focus(), 250);
    return () => clearTimeout(t);
  }, []);

  const canSave = text.trim().length > 0 && !saving;

  async function handleSave() {
    const title = text.trim();
    if (!title) return;
    setSaving(true);
    setSaveError(null);
    try {
      const id = Crypto.randomUUID();
      const labelObjs: Label[] = (allLabels ?? []).filter((l) =>
        labelNames.includes(l.name),
      );
      const tx = tasksCollection.insert(
        buildOptimisticTask(id, {
          title,
          status: "inbox",
          description: description.trim() ? description.trim() : null,
          ...(dueDate && { dueDate }),
          ...(priority && { priority }),
          ...(projectId && { projectId }),
          ...(recurrence && {
            recurrence: { rule: recurrence, strategy: "fluid" as const },
          }),
        }),
      );
      await tx.isPersisted.promise;
      // Labels are attached as a follow-up: tasksCollection.update
      // turns into a PATCH that the cloud accepts as the canonical
      // label set for the task. Skipped when the user didn't pick any.
      if (labelObjs.length > 0) {
        tasksCollection.update(id, (draft) => {
          draft.labels = labelObjs;
        });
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
              placeholder="What's on your mind?"
              placeholderTextColor="#8a8f98"
              autoCorrect
              className="text-foreground text-xl font-semibold"
              style={{ minHeight: 40, textAlignVertical: "top" }}
            />
          </View>

          <View className="px-4 py-3 border-b border-t border-border flex-row flex-wrap gap-2">
            {PRIORITY_OPTIONS.map((p) => (
              <Chip
                key={p.value}
                label={p.label}
                dotColor={p.dotColor}
                active={priority === p.value}
                onPress={() =>
                  setPriority(priority === p.value ? null : p.value)
                }
              />
            ))}
          </View>

          <Pressable
            onPress={() => setProjectSheetOpen(true)}
            className="flex-row items-center px-4 py-3 border-b border-border active:bg-muted/20"
          >
            <Folder color="#8a8f98" size={18} />
            <Text className="text-muted-foreground text-sm ml-3 w-20">
              Project
            </Text>
            <Text className="text-foreground text-base flex-1">
              {projectName}
            </Text>
          </Pressable>

          <DatePickerRow
            label="Due"
            value={dueDate}
            onChange={setDueDate}
            recurrence={recurrence}
            onRecurrenceChange={setRecurrence}
          />

          <Pressable
            onPress={() => setLabelSheetOpen(true)}
            className="flex-row items-center px-4 py-3 border-b border-border active:bg-muted/20"
          >
            <Tag color="#8a8f98" size={18} />
            <Text className="text-muted-foreground text-sm ml-3 w-20">
              Labels
            </Text>
            <Text
              className="text-foreground text-base flex-1"
              numberOfLines={1}
            >
              {labelNames.length > 0 ? labelNames.join(", ") : "—"}
            </Text>
          </Pressable>

          <View className="px-4 py-3 border-b border-border">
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

      <ProjectPickerSheet
        open={projectSheetOpen}
        selectedProjectId={projectId}
        onSelect={(id) => setProjectId(id)}
        onClose={() => setProjectSheetOpen(false)}
      />

      <LabelPickerSheet
        open={labelSheetOpen}
        selectedNames={labelNames}
        onCommit={(names) => setLabelNames(names)}
        onClose={() => setLabelSheetOpen(false)}
      />
    </SafeAreaView>
  );
}
