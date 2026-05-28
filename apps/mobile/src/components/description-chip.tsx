import { AlignLeft } from "lucide-react-native";
import { Pressable, Text } from "react-native";
import { Icon as UiIcon } from "./ui/icon";

interface DescriptionChipProps {
  label: string;
  onPress: () => void;
}

export function DescriptionChip({ label, onPress }: DescriptionChipProps) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      accessibilityLabel={label}
      className="min-h-9 flex-row items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 active:opacity-70"
    >
      <UiIcon as={AlignLeft} className="text-muted-foreground" size={15} />
      <Text className="text-foreground text-sm">{label}</Text>
    </Pressable>
  );
}
