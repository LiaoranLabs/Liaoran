import { useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { Bot, ChevronRight, Folder, Mail, Server, User } from "lucide-react-native";
import { useEffect, type ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { api } from "../../src/api/client";
import { ApiError } from "@liaoran/shared/http";
import { tokens } from "../../src/auth/tokens";
import { CLOUD_URL } from "../../src/lib/env";
import { ThemeToggle } from "../../src/components/theme-toggle";
import { Icon as UiIcon } from "../../src/components/ui/icon";

interface Me {
  id: string;
  name: string;
  email: string;
}

function Row({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof User;
  label: string;
  value: string;
}) {
  return (
    <View className="flex-row items-center px-4 py-3 border-b border-border">
      <UiIcon as={Icon} className="text-muted-foreground" size={18}  />
      <Text className="text-muted-foreground text-sm ml-3 w-20">{label}</Text>
      <Text className="text-foreground text-base flex-1" numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="mt-6">
      <Text className="text-muted-foreground text-xs uppercase tracking-wide px-4 mb-2">
        {title}
      </Text>
      <View className="border-t border-border">{children}</View>
    </View>
  );
}

export default function Settings() {
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => api.get<Me>("/users/me"),
    retry: false,
  });

  // If /users/me 401s, the bearer is gone (api's on401 already cleared it).
  // Bounce back to the login screen so the user can re-auth instead of
  // staring at a Settings page that's permanently dashes.
  useEffect(() => {
    if (me.error instanceof ApiError && me.error.status === 401) {
      qc.clear();
      router.replace("/(auth)/login");
    }
  }, [me.error, qc]);

  async function handleSignOut() {
    try {
      await api.post("/auth/sign-out");
    } catch {
      /* ignore — clearing locally anyway */
    }
    await tokens.clear();
    qc.clear();
    router.replace("/(auth)/login");
  }

  return (
    <ScrollView className="flex-1 bg-background">
      <View className="px-4 pt-4 pb-2">
        <Text className="text-foreground text-2xl font-semibold">Settings</Text>
      </View>

      <Section title="Account">
        <Row icon={User} label="Name" value={me.data?.name ?? "—"} />
        <Row icon={Mail} label="Email" value={me.data?.email ?? "—"} />
      </Section>

      <Section title="Appearance">
        <ThemeToggle />
      </Section>

      <Section title="App">
        <Row icon={Server} label="Cloud" value={CLOUD_URL} />
        <Pressable
          onPress={() => router.push("/manage-projects")}
          className="flex-row items-center px-4 py-3 border-b border-border active:bg-muted/20"
        >
          <UiIcon as={Folder} className="text-muted-foreground" size={18}  />
          <Text className="text-muted-foreground text-sm ml-3 w-20">
            Projects
          </Text>
          <Text className="text-foreground text-base flex-1">Manage</Text>
          <UiIcon as={ChevronRight} className="text-muted-foreground" size={18}  />
        </Pressable>
        <Pressable
          onPress={() => router.push("/manage-agents")}
          className="flex-row items-center px-4 py-3 border-b border-border active:bg-muted/20"
        >
          <UiIcon as={Bot} className="text-muted-foreground" size={18}  />
          <Text className="text-muted-foreground text-sm ml-3 w-20">
            Agents
          </Text>
          <Text className="text-foreground text-base flex-1">Manage</Text>
          <UiIcon as={ChevronRight} className="text-muted-foreground" size={18}  />
        </Pressable>
      </Section>

      <View className="px-4 mt-8 mb-12">
        <Pressable
          onPress={() => void handleSignOut()}
          className="border border-border rounded-md px-4 py-3 items-center"
        >
          <Text className="text-muted-foreground text-sm">Sign out</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}
