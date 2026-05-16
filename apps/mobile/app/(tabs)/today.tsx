import { useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { api } from "../../src/api/client";
import { tokens } from "../../src/auth/tokens";

interface Me {
  id: string;
  name: string;
  email: string;
}

export default function Today() {
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => api.get<Me>("/api/users/me"),
    retry: false,
  });

  async function handleSignOut() {
    try {
      await api.post("/api/auth/sign-out");
    } catch {
      /* ignore — clearing locally anyway */
    }
    await tokens.clear();
    qc.clear();
    router.replace("/(auth)/login");
  }

  return (
    <View className="flex-1 items-center justify-center bg-background px-6">
      {me.isLoading && <ActivityIndicator color="#5e6ad2" />}
      {me.error && (
        <Text className="text-destructive text-sm">
          {(me.error as Error).message}
        </Text>
      )}
      {me.data && (
        <Text className="text-foreground text-2xl font-semibold">
          Hello, {me.data.name}
        </Text>
      )}
      <Pressable
        onPress={() => void handleSignOut()}
        className="border border-border rounded-md px-4 py-2 mt-8"
      >
        <Text className="text-muted-foreground text-sm">Sign out</Text>
      </Pressable>
    </View>
  );
}
