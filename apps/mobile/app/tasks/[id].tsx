import { eq } from "@tanstack/db";
import { useLiveQuery } from "@tanstack/react-db";
import { router, useLocalSearchParams } from "expo-router";
import { Folder, Tag, Trash2, X } from "lucide-react-native";
import { useMemo, useState } from "react";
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
import { labelsCollection } from "../../src/collections/labels";
import { projectsCollection } from "../../src/collections/projects";
import { tasksCollection } from "../../src/collections/tasks";
import { CommentsList } from "../../src/components/comments-list";
import { DatePickerRow } from "../../src/components/date-picker-row";
import { LabelPickerSheet } from "../../src/components/label-picker-sheet";
import { ProjectPickerSheet } from "../../src/components/project-picker-sheet";
import { StatusPillRow } from "../../src/components/status-pill-row";
import { useStableArray } from "../../src/lib/use-stable-array";

export default function TaskDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();

  const { data: matches } = useLiveQuery((q) =>
    q.from({ task: tasksCollection }).where(({ task }) => eq(task.id, id as string)),
  );
  const task = matches?.[0];

  const { data: rawProjects } = useLiveQuery((q) =>
    q.from({ project: projectsCollection }),
  );
  const projects = useStableArray(rawProjects);
  const projectName = useMemo(() => {
    if (!task?.projectId) return null;
    return projects?.find((p) => p.id === task.projectId)?.name ?? "…";
  }, [projects, task?.projectId]);

  const { data: rawLabels } = useLiveQuery((q) =>
    q.from({ label: labelsCollection }),
  );
  const allLabels = useStableArray(rawLabels);

  const [projectSheetOpen, setProjectSheetOpen] = useState(false);
  const [labelSheetOpen, setLabelSheetOpen] = useState(false);

  // Local drafts so typing doesn't fire a mutation per keystroke. Commit on blur.
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState<string | null>(null);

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

  function commit<K extends keyof typeof task>(field: K, value: (typeof task)[K]) {
    tasksCollection.update(task!.id, (draft) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (draft as any)[field] = value;
    });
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

  // task.labels is Label[] — extract names for display and picker.
  const taskLabelNames = task.labels?.map((l) => l.name) ?? [];

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        className="flex-1"
      >
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={() => router.back()} hitSlop={8}>
          <X color="#8a8f98" size={22} />
        </Pressable>
        <Pressable onPress={handleDelete} hitSlop={8}>
          <Trash2 color="#ef4444" size={20} />
        </Pressable>
      </View>

      <ScrollView className="flex-1" keyboardShouldPersistTaps="handled">
        <View className="px-4 py-3">
          <TextInput
            value={displayTitle}
            onChangeText={setTitleDraft}
            onBlur={() => {
              if (titleDraft != null && titleDraft.trim() !== task.title) {
                commit("title", titleDraft.trim());
              }
              setTitleDraft(null);
            }}
            placeholder="Task title"
            placeholderTextColor="#8a8f98"
            className="text-foreground text-xl font-semibold"
            multiline
          />
        </View>

        <StatusPillRow
          value={task.status}
          onChange={(next) => commit("status", next)}
        />

        <Pressable
          onPress={() => setProjectSheetOpen(true)}
          className="flex-row items-center px-4 py-3 border-b border-border active:bg-muted/20"
        >
          <Folder color="#8a8f98" size={18} />
          <Text className="text-muted-foreground text-sm ml-3 w-20">
            Project
          </Text>
          <Text className="text-foreground text-base flex-1">
            {projectName ?? "Inbox (no project)"}
          </Text>
        </Pressable>

        <DatePickerRow
          label="Due"
          value={task.dueDate}
          onChange={(next) => commit("dueDate", next)}
          recurrence={task.recurrence?.rule ?? null}
          onRecurrenceChange={(rule) =>
            commit(
              "recurrence",
              rule === null ? null : { rule, strategy: "fluid" },
            )
          }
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
            {taskLabelNames.length > 0 ? taskLabelNames.join(", ") : "—"}
          </Text>
        </Pressable>

        <View className="px-4 py-3 border-b border-border">
          <Text className="text-muted-foreground text-sm mb-2">Notes</Text>
          <TextInput
            value={displayNotes}
            onChangeText={setNotesDraft}
            onBlur={() => {
              if (notesDraft != null && notesDraft !== (task.description ?? "")) {
                commit("description", notesDraft.length > 0 ? notesDraft : null);
              }
              setNotesDraft(null);
            }}
            placeholder="Anything else?"
            placeholderTextColor="#8a8f98"
            className="text-foreground text-base"
            multiline
            style={{ minHeight: 80, textAlignVertical: "top" }}
          />
        </View>

        <View className="px-4 py-2 border-b border-border">
          <Text className="text-muted-foreground text-sm">Comments</Text>
        </View>
        <CommentsList taskId={task.id} />

        <View className="h-12" />
      </ScrollView>

      <ProjectPickerSheet
        open={projectSheetOpen}
        selectedProjectId={task.projectId ?? null}
        onSelect={(projectId) => commit("projectId", projectId)}
        onClose={() => setProjectSheetOpen(false)}
      />

      <LabelPickerSheet
        open={labelSheetOpen}
        selectedNames={taskLabelNames}
        onCommit={(names) => {
          // Re-hydrate full Label objects from the collection for the task field.
          const labelObjs = (allLabels ?? []).filter((l) =>
            names.includes(l.name),
          );
          commit("labels", labelObjs);
        }}
        onClose={() => setLabelSheetOpen(false)}
      />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
