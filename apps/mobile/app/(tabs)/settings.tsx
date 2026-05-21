import { useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { APP_THEMES, SYSTEM_THEME } from "@liaoran/shared/theme";
import {
  Bot,
  ChevronRight,
  Folder,
  Mail,
  Palette,
  Server,
  User,
  type LucideIcon,
} from "lucide-react-native";
import { useEffect, type ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { api } from "../../src/api/client";
import { ApiError } from "@liaoran/shared/http";
import { tokens } from "../../src/auth/tokens";
import { CLOUD_URL } from "../../src/lib/env";
import { Icon as UiIcon } from "../../src/components/ui/icon";
import { ThemeConsumer } from "../../src/styles/themes/theme-provider";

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
  icon: LucideIcon;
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

function NavRow({
  icon: Icon,
  label,
  value,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      className="flex-row items-center px-4 py-3 border-b border-border active:bg-muted/20"
    >
      <UiIcon as={Icon} className="text-muted-foreground" size={18} />
      <Text className="text-muted-foreground text-sm ml-3 w-20">{label}</Text>
      <Text className="text-foreground text-base flex-1" numberOfLines={1}>
        {value}
      </Text>
      <UiIcon as={ChevronRight} className="text-muted-foreground" size={18} />
    </Pressable>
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

const THEME_LABEL_BY_NAME = new Map(
  APP_THEMES.map((theme) => [theme.value, theme.label]),
);

function ThemeSummaryRow() {
  return (
    <ThemeConsumer>
      {(context) => {
        if (!context) return null;

        const effectiveLabel =
          THEME_LABEL_BY_NAME.get(context.effectiveThemeName) ??
          context.effectiveThemeName;
        const selectedLabel =
          context.selectedTheme === SYSTEM_THEME
            ? `System (${effectiveLabel})`
            : THEME_LABEL_BY_NAME.get(context.selectedTheme) ??
              context.selectedTheme;

        return (
          <NavRow
            icon={Palette}
            label="Theme"
            value={selectedLabel}
            onPress={() => router.push("/settings/theme")}
          />
        );
      }}
    </ThemeConsumer>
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
        <ThemeSummaryRow />
      </Section>

      <Section title="App">
        <Row icon={Server} label="Cloud" value={CLOUD_URL} />
        <NavRow
          icon={Folder}
          label="Projects"
          value="Manage"
          onPress={() => router.push("/manage-projects")}
        />
        <NavRow
          icon={Bot}
          label="Agents"
          value="Manage"
          onPress={() => router.push("/manage-agents")}
        />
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
