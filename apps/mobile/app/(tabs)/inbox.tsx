import { Text, View } from "react-native";

export default function Inbox() {
  return (
    <View className="flex-1 items-center justify-center bg-background px-6">
      <Text className="text-foreground text-2xl font-semibold">Inbox</Text>
      <Text className="text-muted-foreground text-sm mt-2">
        Capture surface lands here.
      </Text>
    </View>
  );
}
