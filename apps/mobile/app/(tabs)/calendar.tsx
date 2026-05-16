import { Text, View } from "react-native";

export default function Calendar() {
  return (
    <View className="flex-1 items-center justify-center bg-background px-6">
      <Text className="text-foreground text-2xl font-semibold">Calendar</Text>
      <Text className="text-muted-foreground text-sm mt-2">
        Agenda view lands here.
      </Text>
    </View>
  );
}
