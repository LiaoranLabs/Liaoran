import { Text, View } from "react-native";

interface PullToFilterHintProps {
  label: string;
  visible: boolean;
}

export function PullToFilterHint({ label, visible }: PullToFilterHintProps) {
  if (!visible) return null;

  return (
    <View
      pointerEvents="none"
      className="absolute left-0 right-0 top-3 z-10 items-center"
    >
      <Text className="text-muted-foreground text-xs font-medium">{label}</Text>
    </View>
  );
}
