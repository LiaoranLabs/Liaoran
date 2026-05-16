import type { TaskStatus } from "@liaoran/shared";
import { Pressable, ScrollView, Text } from "react-native";

interface StatusPillRowProps {
  value: TaskStatus;
  onChange: (next: TaskStatus) => void;
}

// Mobile shows the four most-used statuses. Web exposes more
// (waiting, scheduled, someday, reference, blocked, archived) — those
// remain web-only for v1 to keep the picker thumb-friendly.
const STATUSES: { value: TaskStatus; label: string }[] = [
  { value: "inbox", label: "Inbox" },
  { value: "next", label: "Next" },
  { value: "in_progress", label: "In progress" },
  { value: "done", label: "Done" },
];

export function StatusPillRow({ value, onChange }: StatusPillRowProps) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerClassName="px-4 py-3 gap-2"
    >
      {STATUSES.map((s) => {
        const active = s.value === value;
        return (
          <Pressable
            key={s.value}
            onPress={() => onChange(s.value)}
            className={
              active
                ? "bg-primary rounded-full px-3 py-1.5"
                : "bg-secondary rounded-full px-3 py-1.5"
            }
          >
            <Text
              className={
                active
                  ? "text-primary-foreground text-sm font-medium"
                  : "text-secondary-foreground text-sm"
              }
            >
              {s.label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
