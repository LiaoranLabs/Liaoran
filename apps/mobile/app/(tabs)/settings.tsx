import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Sharing from "expo-sharing";
import { router } from "expo-router";
import { isInternalAuthEmail, LIAORAN_COMMUNITY_LINKS } from "@liaoran/shared";
import { APP_THEMES, SYSTEM_THEME } from "@liaoran/shared/theme";
import {
  ChevronRight,
  CreditCard,
  Database,
  Download,
  Folder,
  FolderTree,
  Languages,
  Mail,
  Palette,
  RotateCcw,
  Sparkles,
  User,
  type LucideIcon,
} from "lucide-react-native";
import { useEffect, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { api } from "../../src/api/client";
import { ApiError } from "@liaoran/shared/http";
import { getPostSignOutDestination } from "../../src/auth/route-guard";
import {
  readAccessTokenIdentity,
  signOutAndClearLocalSession,
} from "../../src/auth/session";
import { confirmDestructive, showAlert } from "../../src/lib/alerts";
import { APP_VERSION } from "../../src/lib/app-version";
import { CLOUD_URL } from "../../src/lib/env";
import { useI18n } from "../../src/lib/i18n";
import {
  exportOfflineSqlite,
  resyncOfflineData,
} from "../../src/offline/runtime";
import {
  DiscordBrandIcon,
  XBrandIcon,
} from "../../src/components/community-brand-icons";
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
      <UiIcon as={Icon} className="text-muted-foreground" size={18} />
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
  value?: string;
  onPress: () => void;
}) {
  const hasValue = Boolean(value);

  return (
    <Pressable
      onPress={onPress}
      className="flex-row items-center px-4 py-3 border-b border-border active:bg-muted/20"
    >
      <UiIcon as={Icon} className="text-muted-foreground" size={18} />
      <Text
        className={`text-muted-foreground text-sm ml-3 ${hasValue ? "w-20" : "flex-1"}`}
        numberOfLines={1}
      >
        {label}
      </Text>
      {hasValue ? (
        <Text className="text-foreground text-base flex-1" numberOfLines={1}>
          {value}
        </Text>
      ) : null}
      <UiIcon as={ChevronRight} className="text-muted-foreground" size={18} />
    </Pressable>
  );
}

function ActionRow({
  disabled,
  icon: Icon,
  label,
  value,
  onPress,
}: {
  disabled?: boolean;
  icon: LucideIcon;
  label: string;
  value: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      className={`flex-row items-center px-4 py-3 border-b border-border active:bg-muted/20 ${
        disabled ? "opacity-60" : ""
      }`}
    >
      <UiIcon as={Icon} className="text-muted-foreground" size={18} />
      <Text
        className="text-muted-foreground text-sm ml-3 w-20"
        numberOfLines={1}
      >
        {label}
      </Text>
      <Text className="text-foreground text-base flex-1" numberOfLines={1}>
        {value}
      </Text>
      {disabled ? (
        <ActivityIndicator size="small" />
      ) : (
        <UiIcon as={ChevronRight} className="text-muted-foreground" size={18} />
      )}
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

const THEME_LABEL_BY_NAME = new Map([
  [SYSTEM_THEME, "System"],
  ...APP_THEMES.map((theme) => [theme.value, theme.label] as const),
]);

function ThemeSummaryRow() {
  const { t } = useI18n();
  return (
    <ThemeConsumer>
      {(context) => {
        if (!context) return null;

        const selectedLabel =
          THEME_LABEL_BY_NAME.get(context.selectedTheme) ??
          context.selectedTheme;

        return (
          <NavRow
            icon={Palette}
            label={t("settings.theme")}
            value={selectedLabel}
            onPress={() => router.push("/settings/theme")}
          />
        );
      }}
    </ThemeConsumer>
  );
}

function LanguageSummaryRow() {
  const { locale, localeLabels, t } = useI18n();
  return (
    <NavRow
      icon={Languages}
      label={t("settings.language")}
      value={localeLabels[locale]}
      onPress={() => router.push("/settings/language")}
    />
  );
}

async function handleSignOut(): Promise<void> {
  await signOutAndClearLocalSession();
  const destination = getPostSignOutDestination(Platform.OS);
  if (destination.type === "external") {
    window.location.replace(destination.href);
    return;
  }
  router.replace(destination.href);
}

export default function Settings() {
  const qc = useQueryClient();
  const { t } = useI18n();
  const [isResyncing, setIsResyncing] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isResettingOnboarding, setIsResettingOnboarding] = useState(false);
  const { data: me, error: meError } = useQuery({
    queryKey: ["me"],
    queryFn: () => api.get<Me>("/users/me"),
    retry: false,
  });

  const { data: tokenIdentity } = useQuery({
    queryKey: ["access-token-identity"],
    queryFn: readAccessTokenIdentity,
    staleTime: Infinity,
  });
  const account = me ?? tokenIdentity ?? null;

  useEffect(() => {
    if (meError instanceof ApiError && meError.status === 401) {
      qc.clear();
      router.replace("/(auth)/login");
    }
  }, [meError, qc]);

  async function runResync() {
    setIsResyncing(true);
    try {
      await resyncOfflineData();
      await qc.invalidateQueries();
    } catch {
      showAlert(t("settings.sync.title"), t("settings.sync.resyncFailed"));
    } finally {
      setIsResyncing(false);
    }
  }

  async function runExportSqlite() {
    setIsExporting(true);
    try {
      if (Platform.OS === "web") {
        const result = await exportOfflineSqlite();
        const anchor = document.createElement("a");
        anchor.href = result.uri;
        anchor.download = result.filename;
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(result.uri), 60_000);
        return;
      }
      if (!(await Sharing.isAvailableAsync())) {
        showAlert(
          t("settings.sync.export"),
          t("settings.sync.exportUnavailable"),
        );
        return;
      }
      const result = await exportOfflineSqlite();
      await Sharing.shareAsync(result.uri, {
        mimeType: result.mimeType,
        dialogTitle: result.filename,
      });
    } catch {
      showAlert(t("settings.sync.export"), t("settings.sync.exportFailed"));
    } finally {
      setIsExporting(false);
    }
  }

  function confirmResync() {
    confirmDestructive({
      title: t("settings.sync.resync"),
      message: t("settings.sync.resyncConfirm"),
      confirmLabel: t("settings.sync.resync"),
      cancelLabel: t("common.cancel"),
      onConfirm: () => void runResync(),
    });
  }

  async function runResetOnboarding() {
    setIsResettingOnboarding(true);
    try {
      await api.post("/users/me/onboarding/reset");
      showAlert(
        t("settings.onboarding.title"),
        t("settings.onboarding.resetSuccess"),
      );
    } catch {
      showAlert(
        t("settings.onboarding.title"),
        t("settings.onboarding.resetFailed"),
      );
    } finally {
      setIsResettingOnboarding(false);
    }
  }

  function confirmResetOnboarding() {
    confirmDestructive({
      title: t("settings.onboarding.tasks"),
      message: t("settings.onboarding.resetConfirm"),
      confirmLabel: t("settings.onboarding.reset"),
      cancelLabel: t("common.cancel"),
      onConfirm: () => void runResetOnboarding(),
    });
  }

  return (
    <ScrollView className="flex-1 bg-background">
      <View className="px-4 pb-2 items-center justify-center">
        <Text
          className="text-foreground text-2xl font-semibold text-center"
          numberOfLines={1}
        >
          {t("settings.title")}
        </Text>
      </View>

      <Section title={t("settings.account")}>
        <Row icon={User} label={t("auth.name")} value={account?.name ?? "—"} />
        <Row
          icon={Mail}
          label={t("auth.email")}
          value={
            account?.email && isInternalAuthEmail(account.email)
              ? t("profile.emailNotShared")
              : (account?.email ?? "—")
          }
        />
        <NavRow
          icon={CreditCard}
          label={t("settings.billing.open")}
          onPress={() => router.push("/settings/billing")}
        />
      </Section>

      <Section title={t("settings.appearance")}>
        <ThemeSummaryRow />
        <LanguageSummaryRow />
      </Section>

      <Section title={t("settings.mobile.app")}>
        <NavRow
          icon={FolderTree}
          label={t("sidebar.files")}
          onPress={() => router.push("/workspace")}
        />
        <NavRow
          icon={Folder}
          label={t("sidebar.projects")}
          onPress={() => router.push("/manage-projects")}
        />
        <NavRow
          icon={Sparkles}
          label={t("settings.skills")}
          onPress={() => router.push("/settings/skills")}
        />
      </Section>

      <Section title={t("settings.sync.title")}>
        <ActionRow
          icon={Download}
          label={t("settings.sync.localSqlite")}
          value={
            isExporting
              ? t("settings.sync.exporting")
              : t("settings.sync.export")
          }
          onPress={() => void runExportSqlite()}
          disabled={isExporting}
        />
        <ActionRow
          icon={Database}
          label={t("settings.sync.localData")}
          value={
            isResyncing
              ? t("settings.sync.resyncing")
              : t("settings.sync.resync")
          }
          onPress={confirmResync}
          disabled={isResyncing}
        />
      </Section>

      <Section title={t("settings.onboarding.title")}>
        <ActionRow
          icon={RotateCcw}
          label={t("settings.onboarding.tasks")}
          value={
            isResettingOnboarding
              ? t("settings.onboarding.resetting")
              : t("settings.onboarding.reset")
          }
          onPress={confirmResetOnboarding}
          disabled={isResettingOnboarding}
        />
      </Section>

      <Section title={t("settings.community")}>
        <NavRow
          icon={XBrandIcon}
          label={t("settings.community.x")}
          onPress={() => void Linking.openURL(LIAORAN_COMMUNITY_LINKS.x)}
        />
        <NavRow
          icon={DiscordBrandIcon}
          label={t("settings.community.discord")}
          onPress={() => void Linking.openURL(LIAORAN_COMMUNITY_LINKS.discord)}
        />
      </Section>

      <View className="px-4 mt-8 mb-12">
        <Pressable
          onPress={() => void handleSignOut()}
          className="border border-border rounded-md px-4 py-3 items-center"
        >
          <Text className="text-muted-foreground text-sm">
            {t("header.signOut")}
          </Text>
        </Pressable>
      </View>

      <View className="px-4 mb-8 items-end">
        <Text
          className="text-muted-foreground text-xs opacity-60"
          numberOfLines={1}
        >
          {t("settings.mobile.cloud")}: {CLOUD_URL}
        </Text>
        <Text className="text-muted-foreground text-xs opacity-60">
          {t("settings.mobile.version")}: {APP_VERSION}
        </Text>
      </View>
    </ScrollView>
  );
}
