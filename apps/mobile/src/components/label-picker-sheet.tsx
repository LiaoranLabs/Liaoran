import type { Label } from "@liaoran/shared";
import { resolveChipHex } from "@liaoran/shared/util/chip-color";
import { useLiveQuery } from "@tanstack/react-db";
import { Check, X } from "lucide-react-native";
import { useEffect, useState } from "react";
import { FlatList, Modal, Pressable, Text, View } from "react-native";
import { labelsCollection } from "../collections/labels";

interface LabelPickerSheetProps {
  open: boolean;
  selectedNames: string[];
  onCommit: (names: string[]) => void;
  onClose: () => void;
}

export function LabelPickerSheet({
  open,
  selectedNames,
  onCommit,
  onClose,
}: LabelPickerSheetProps) {
  const { data: labels } = useLiveQuery((q) =>
    q.from({ label: labelsCollection }),
  );

  // Local draft state so the user can toggle multiple labels before
  // committing on Done. Reset draft whenever the sheet opens.
  const [draft, setDraft] = useState<Set<string>>(new Set(selectedNames));
  useEffect(() => {
    if (open) setDraft(new Set(selectedNames));
  }, [open, selectedNames]);

  function toggle(name: string) {
    setDraft((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  return (
    <Modal
      visible={open}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View className="flex-1 bg-background">
        <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
          <Pressable onPress={onClose} hitSlop={8}>
            <X color="#8a8f98" size={22} />
          </Pressable>
          <Text className="text-foreground text-base font-semibold">Labels</Text>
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
          data={labels ?? []}
          keyExtractor={(l) => l.name}
          renderItem={({ item }: { item: Label }) => {
            const isSelected = draft.has(item.name);
            const dotColor = resolveChipHex(item.color);
            return (
              <Pressable
                onPress={() => toggle(item.name)}
                className="flex-row items-center px-4 py-3 active:bg-muted/20"
              >
                {dotColor ? (
                  <View
                    className="w-2.5 h-2.5 rounded-full"
                    style={{ backgroundColor: dotColor }}
                  />
                ) : (
                  <View className="w-2.5 h-2.5 rounded-full bg-muted" />
                )}
                <Text className="text-foreground text-base ml-3 flex-1">
                  {item.name}
                </Text>
                {isSelected && <Check color="#5e6ad2" size={18} />}
              </Pressable>
            );
          }}
          ItemSeparatorComponent={() => (
            <View className="h-px bg-border mx-4" />
          )}
        />
      </View>
    </Modal>
  );
}
