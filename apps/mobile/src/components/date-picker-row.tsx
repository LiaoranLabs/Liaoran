import DateTimePicker from "@react-native-community/datetimepicker";
import { Calendar, X } from "lucide-react-native";
import { useState } from "react";
import { Modal, Platform, Pressable, Text, View } from "react-native";

interface DatePickerRowProps {
  label: string;
  value: Date | null | undefined;
  onChange: (next: Date | null) => void;
}

function formatDate(d: Date | null | undefined): string {
  if (!d) return "—";
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
}

export function DatePickerRow({ label, value, onChange }: DatePickerRowProps) {
  const [showPicker, setShowPicker] = useState(false);

  function handleChange(_: unknown, selectedDate?: Date) {
    // On Android the picker dismisses itself; on iOS we close from the Done bar.
    if (Platform.OS === "android") setShowPicker(false);
    if (selectedDate) onChange(selectedDate);
  }

  return (
    <View className="flex-row items-center px-4 py-3 border-b border-border">
      <Calendar color="#8a8f98" size={18} />
      <Text className="text-muted-foreground text-sm ml-3 w-20">{label}</Text>
      <Pressable
        onPress={() => setShowPicker(true)}
        className="flex-1 flex-row items-center"
      >
        <Text className="text-foreground text-base flex-1">
          {formatDate(value)}
        </Text>
      </Pressable>
      {value && (
        <Pressable onPress={() => onChange(null)} hitSlop={8} className="ml-2">
          <X color="#8a8f98" size={18} />
        </Pressable>
      )}

      {/* iOS: render the picker inside a modal sheet with a Done button.
          Android: the picker is itself a system dialog — no wrapping needed. */}
      {showPicker && Platform.OS === "ios" && (
        <Modal
          visible
          transparent
          animationType="slide"
          onRequestClose={() => setShowPicker(false)}
        >
          <View className="flex-1 justify-end bg-black/50">
            <View className="bg-card">
              <View className="flex-row justify-end px-4 py-3 border-b border-border">
                <Pressable onPress={() => setShowPicker(false)} hitSlop={8}>
                  <Text className="text-primary text-base font-medium">Done</Text>
                </Pressable>
              </View>
              <DateTimePicker
                value={value ?? new Date()}
                mode="date"
                display="inline"
                onChange={handleChange}
                themeVariant="dark"
              />
            </View>
          </View>
        </Modal>
      )}
      {showPicker && Platform.OS === "android" && (
        <DateTimePicker
          value={value ?? new Date()}
          mode="date"
          onChange={handleChange}
        />
      )}
    </View>
  );
}
