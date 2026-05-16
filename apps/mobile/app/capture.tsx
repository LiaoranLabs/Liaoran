import * as Crypto from "expo-crypto";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { buildOptimisticTask } from "@liaoran/shared/util/build-optimistic-task";
import { tasksCollection } from "../src/collections/tasks";

export default function Capture() {
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const inputRef = useRef<TextInput>(null);

  // Autofocus on mount; the modal animation completes after ~250ms so
  // the explicit focus call makes sure the keyboard is up immediately.
  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.focus(), 50);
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
      const tx = tasksCollection.insert(
        buildOptimisticTask(id, { title, status: "inbox" }),
      );
      // Wait for the canonical row before dismissing. On rejection the
      // optimistic insert rolls back automatically; we keep the modal
      // open with the draft and surface the error inline so the user can
      // edit and retry without losing what they typed.
      await tx.isPersisted.promise;
      router.back();
    } catch (e) {
      setSaveError((e as Error).message || "Couldn't save. Try again.");
      setSaving(false);
    }
  }

  function handleCancel() {
    if (text.trim().length > 0) {
      Alert.alert("Discard?", "Your draft will be lost.", [
        { text: "Keep editing", style: "cancel" },
        { text: "Discard", style: "destructive", onPress: () => router.back() },
      ]);
      return;
    }
    router.back();
  }

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        className="flex-1"
      >
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={handleCancel} hitSlop={8}>
          <Text className="text-muted-foreground text-base">Cancel</Text>
        </Pressable>
        <Pressable
          onPress={() => void handleSave()}
          disabled={!canSave}
          hitSlop={8}
        >
          <Text
            className={
              canSave ? "text-primary text-base font-medium" : "text-muted text-base"
            }
          >
            {saving ? "Saving…" : "Save"}
          </Text>
        </Pressable>
      </View>

      <View className="flex-1 px-4 py-3">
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
        />
      </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
