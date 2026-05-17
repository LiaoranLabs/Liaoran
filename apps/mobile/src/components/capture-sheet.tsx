import { buildOptimisticTask } from "@liaoran/shared/util/build-optimistic-task";
import * as Crypto from "expo-crypto";
import { useEffect, useRef, useState } from "react";
import { Alert, Pressable, Text, TextInput, View } from "react-native";
import { tasksCollection } from "../collections/tasks";
import { BottomSheet } from "./bottom-sheet";

export interface CaptureDefaults {
  /** dueDate pre-populated when the task is created. */
  dueDate?: Date | null;
}

interface CaptureSheetProps {
  open: boolean;
  onClose: () => void;
  /** Per-context defaults (e.g. Today tab pre-fills dueDate=today). */
  defaults?: CaptureDefaults;
}

export function CaptureSheet({
  open,
  onClose,
  defaults,
}: CaptureSheetProps) {
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const inputRef = useRef<TextInput>(null);

  // Reset draft + focus the input each time the sheet opens. The
  // slide animation is ~300ms; the delayed focus call makes sure the
  // keyboard rises immediately after the sheet settles.
  useEffect(() => {
    if (!open) {
      setText("");
      setSaveError(null);
      setSaving(false);
      return;
    }
    const t = setTimeout(() => inputRef.current?.focus(), 300);
    return () => clearTimeout(t);
  }, [open]);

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
          ...(defaults?.dueDate !== undefined && { dueDate: defaults.dueDate }),
        }),
      );
      // Wait for the canonical row before dismissing. On rejection the
      // optimistic insert rolls back; we keep the sheet open with the
      // draft and surface the error inline so the user can retry without
      // losing what they typed.
      await tx.isPersisted.promise;
      onClose();
    } catch (e) {
      setSaveError((e as Error).message || "Couldn't save. Try again.");
      setSaving(false);
    }
  }

  function handleClose() {
    if (text.trim().length > 0 && !saving) {
      Alert.alert("Discard?", "Your draft will be lost.", [
        { text: "Keep editing", style: "cancel" },
        { text: "Discard", style: "destructive", onPress: onClose },
      ]);
      return;
    }
    onClose();
  }

  return (
    <BottomSheet open={open} onClose={handleClose} maxHeightRatio={0.9}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={handleClose} hitSlop={8}>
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

      <View className="px-4 py-3">
        {saveError && (
          <View className="bg-destructive/10 border border-destructive/40 rounded-md px-3 py-2 mb-3">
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
          style={{ minHeight: 120, textAlignVertical: "top" }}
          onSubmitEditing={() => void handleSave()}
        />
      </View>
    </BottomSheet>
  );
}
