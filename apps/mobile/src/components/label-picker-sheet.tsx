import type { LabelKind } from "@liaoran/shared";
import { useLabels } from "@liaoran/shared/hooks/use-labels";
import { resolveChipHex } from "@liaoran/shared/util/chip-color";
import { Check, Plus, Square, Trash2, X } from "lucide-react-native";
import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  FlatList,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import { labelsCollection } from "../collections/labels";
import { BottomSheet } from "./bottom-sheet";
import { useThemeColors } from "../styles/themes/use-theme-colors";

interface LabelPickerSheetProps {
  open: boolean;
  selectedNames: string[];
  onCommit: (names: string[]) => void;
  onClose: () => void;
  /** Filter the picker to one kind. Defaults to "label". */
  kind?: LabelKind;
}

function normalizeName(name: string, kind: LabelKind): string {
  const trimmed = name.trim();
  if (kind !== "context") return trimmed;
  const stripped = trimmed.replace(/^@+/, "");
  return stripped ? `@${stripped}` : "";
}

export function LabelPickerSheet({
  open,
  selectedNames,
  onCommit,
  onClose,
  kind = "label",
}: LabelPickerSheetProps) {

  const c = useThemeColors();
  // useLabels(undefined, kind) → all labels of this kind across every
  // project (no projectId restriction). Matches the inline query's
  // "give me everything, then filter by kind" pattern.
  const { data: labelsData } = useLabels(undefined, kind);
  const labels = useMemo(() => labelsData ?? [], [labelsData]);
  const title = kind === "context" ? "Contexts" : "Labels";
  const newPlaceholder = kind === "context" ? "@context" : "New label";

  // Local draft state so the user can toggle multiple labels before
  // committing on Done. Reset draft whenever the sheet opens.
  const [draft, setDraft] = useState<Set<string>>(new Set(selectedNames));
  const [newName, setNewName] = useState("");
  useEffect(() => {
    if (open) {
      setDraft(new Set(selectedNames));
      setNewName("");
    }
  }, [open, selectedNames]);

  function toggle(name: string) {
    setDraft((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  function handleCreate() {
    const name = normalizeName(newName, kind);
    if (!name) return;
    const exists = labels.find(
      (l) => l.name.toLowerCase() === name.toLowerCase(),
    );
    if (exists) {
      // Existing label: just select it.
      setDraft((prev) => new Set(prev).add(exists.name));
      setNewName("");
      return;
    }
    const now = new Date();
    labelsCollection.insert({
      name,
      projectId: null,
      kind,
      color: kind === "context" ? "blue" : null,
      orderNum: null,
      createdAt: now,
      updatedAt: now,
    });
    setDraft((prev) => new Set(prev).add(name));
    setNewName("");
  }

  function handleDelete(name: string) {
    const noun = kind === "context" ? "context" : "label";
    Alert.alert(
      `Delete ${noun}?`,
      `“${name}” will be removed from every task that uses it.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            labelsCollection.delete(name);
            setDraft((prev) => {
              if (!prev.has(name)) return prev;
              const next = new Set(prev);
              next.delete(name);
              return next;
            });
          },
        },
      ],
    );
  }

  return (
    <BottomSheet open={open} onClose={onClose} maxHeightRatio={0.7}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={onClose} hitSlop={8}>
          <X color={c.mutedForeground} size={22} />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">{title}</Text>
        <Pressable
          onPress={() => {
            onCommit(Array.from(draft));
            onClose();
          }}
          hitSlop={8}
        >
          <Text className="text-primary text-base font-medium">Done</Text>
        </Pressable>
      </View>

      <FlatList
        style={{ flexShrink: 1 }}
        data={labels}
        keyExtractor={(l) => l.name}
        renderItem={({ item }) => {
          const isSelected = draft.has(item.name);
          const dotColor = resolveChipHex(item.color);
          return (
            <Pressable
              onPress={() => toggle(item.name)}
              className="flex-row items-center px-4 py-3 active:bg-muted/20"
            >
              {isSelected ? (
                <View
                  className="w-5 h-5 rounded items-center justify-center"
                  style={{ backgroundColor: c.primary }}
                >
                  <Check color="#ffffff" size={14} strokeWidth={3} />
                </View>
              ) : (
                <Square color={c.mutedForeground} size={20} />
              )}
              {dotColor ? (
                <View
                  className="w-2.5 h-2.5 rounded-full ml-3"
                  style={{ backgroundColor: dotColor }}
                />
              ) : (
                <View className="w-2.5 h-2.5 rounded-full bg-muted ml-3" />
              )}
              <Text className="text-foreground text-base ml-3 flex-1">
                {item.name}
              </Text>
              <Pressable
                onPress={() => handleDelete(item.name)}
                hitSlop={8}
                className="ml-3 p-1"
              >
                <Trash2 color={c.mutedForeground} size={16} />
              </Pressable>
            </Pressable>
          );
        }}
        ItemSeparatorComponent={() => (
          <View className="h-px bg-border mx-4" />
        )}
      />

      <View className="flex-row items-center px-4 py-3 border-t border-border gap-2">
        <TextInput
          value={newName}
          onChangeText={setNewName}
          onSubmitEditing={handleCreate}
          placeholder={newPlaceholder}
          placeholderTextColor={c.mutedForeground}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="done"
          className="flex-1 text-foreground bg-muted/20 rounded-md"
          style={{
            fontSize: 16,
            lineHeight: 20,
            padding: 8,
            textAlignVertical: "center",
            includeFontPadding: false,
          }}
        />
        <Pressable
          onPress={handleCreate}
          disabled={!newName.trim()}
          hitSlop={8}
          className="flex-row items-center justify-center bg-primary rounded-md px-3 active:opacity-80"
          style={{ paddingVertical: 8, opacity: newName.trim() ? 1 : 0.4 }}
        >
          <Plus color="#ffffff" size={16} />
          <Text className="text-primary-foreground text-sm font-medium ml-1">
            Add
          </Text>
        </Pressable>
      </View>
    </BottomSheet>
  );
}
