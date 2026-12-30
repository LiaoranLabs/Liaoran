import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Sharing from "expo-sharing";
import { router } from "expo-router";
import {
  DEFAULT_LEGAL_CONFIG,
  isInternalAuthEmail,
  LIAORAN_COMMUNITY_LINKS,
} from "@liaoran/shared";
import { SANDBOX_STATUS_LABEL_KEYS } from "@liaoran/shared/agent/sandbox-tools";
import { APP_THEMES, SYSTEM_THEME } from "@liaoran/shared/theme";
import {
  Box,
  ChevronRight,
  CreditCard,
  Database,
  Download,
  FileText,
  Folder,
  FolderTree,
  Languages,
  LayoutGrid,
  LifeBuoy,
  Mail,
  Palette,
  Sparkles,
  Shield,
  Trash2,
  type LucideIcon,
} from "lucide-react-native";
import { Children, useEffect, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { personalApi } from "../../../src/api/client";
import { useSpaceApi } from "../../../src/lib/space-api";
import { ApiError } from "@liaoran/shared/http";
import { getPostSignOutDestination } from "../../../src/auth/route-guard";
import {
  readAccessTokenIdentity,
  signOutAndClearLocalSession,
} from "../../../src/auth/session";
import { confirmDestructive, showAlert } from "../../../src/lib/alerts";
import { APP_VERSION } from "../../../src/lib/app-version";
import { CLOUD_URL } from "../../../src/lib/env";
import { useSandboxStatus } from "@liaoran/shared/hooks/use-sandbox";
import { queryClient } from "../../../src/query-client";
import { useI18n } from "../../../src/lib/i18n";
import { openLegalDocument } from "../../../src/lib/legal";
import { useSettingsMenu } from "../../../src/lib/settings-navigation";
import { useSpaces } from "../../../src/lib/spaces";
import { useSpaceSnapshot } from "../../../src/stores/space-store";
import {
  exportOfflineSqlite,
  resyncOfflineData,
} from "../../../src/offline/runtime";
import {
  DiscordBrandIcon,
  XBrandIcon,
} from "../../../src/components/community-brand-icons";
import { Icon as UiIcon } from "../../../src/components/ui/icon";
import { AccountNameRow } from "../../../src/components/account-name-row";
import { SpaceSwitcher } from "../../../src/components/space-switcher";
import { ThemeConsumer } from "../../../src/styles/themes/theme-provider";

const SETTINGS_MAX_WIDTH = 640;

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
    <View className="min-h-14 flex-row items-center gap-3 px-4 py-3">
      <UiIcon as={Icon} className="text-muted-foreground" size={18} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-muted-foreground text-xs">{label}</Text>
        <Text
          className="text-foreground text-base"
          numberOfLines={2}
          selectable
        >
          {value}
        </Text>
      </View>
    </View>
  );
}

function NavRow({
  icon: Icon,
  label,
  value,
  pending = false,
  selected = false,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  value?: string;
  pending?: boolean;
  selected?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={pending}
      accessibilityRole="button"
      accessibilityState={{ disabled: pending, busy: pending, selected }}
      className={`min-h-14 flex-row items-center gap-3 px-4 py-3 active:bg-muted ${
        pending ? "opacity-60" : ""
      } ${selected ? "bg-primary/10" : ""}`}
    >
      <UiIcon as={Icon} className="text-muted-foreground" size={18} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text
          className={
            value
              ? "text-muted-foreground text-xs"
              : "text-foreground text-base"
          }
        >
          {label}
        </Text>
        {value ? (
          <Text className="text-foreground text-base" numberOfLines={1}>
            {value}
          </Text>
        ) : null}
      </View>
      {pending ? (
        <ActivityIndicator size="small" />
      ) : (
        <UiIcon as={ChevronRight} className="text-muted-foreground" size={18} />
      )}
    </Pressable>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="mb-6">
      <Text className="text-muted-foreground text-xs font-medium uppercase tracking-wide px-1 mb-2">
        {title}
      </Text>
      <View className="overflow-hidden rounded-xl border border-border bg-card">
        {Children.map(Children.toArray(children), (child, index) => (
          <View className={index > 0 ? "border-t border-border" : undefined}>
            {child}
          </View>
        ))}
      </View>
    </View>
  );
}

const THEME_LABEL_BY_NAME = new Map([
  [SYSTEM_THEME, "System"],
  ...APP_THEMES.map((theme) => [theme.value, theme.label] as const),
]);

function ThemeSummaryRow() {
  const { t } = useI18n();
  const { openSettings, settingsPath } = useSettingsMenu();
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
            onPress={() => openSettings("/settings/theme")}
            selected={settingsPath === "/settings/theme"}
          />
        );
      }}
    </ThemeConsumer>
  );
}

function SandboxSummaryRow() {
  const { t } = useI18n();
  const { openSettings, settingsPath } = useSettingsMenu();
  const api = useSpaceApi();
  const status = useSandboxStatus({ api, queryClient }).data?.status ?? "none";
  return (
    <NavRow
      icon={Box}
      label={t("sandbox.settings.title")}
      value={t(SANDBOX_STATUS_LABEL_KEYS[status])}
      onPress={() => openSettings("/settings/sandbox")}
      selected={settingsPath === "/settings/sandbox"}
    />
  );
}

function LanguageSummaryRow() {
  const { locale, localeLabels, t } = useI18n();
  const { openSettings, settingsPath } = useSettingsMenu();
  return (
    <NavRow
      icon={Languages}
      label={t("settings.language")}
      value={localeLabels[locale]}
      onPress={() => openSettings("/settings/language")}
      selected={settingsPath === "/settings/language"}
    />
  );
}

function PendingInvitationsRow() {
  const { t } = useI18n();
  const { openSettings, settingsPath } = useSettingsMenu();
  const { data } = useSpaces();
  const count = data?.invitations.length ?? 0;
  if (!count) return null;
  return (
    <NavRow
      icon={Mail}
      label={t("spaces.invitations")}
      value={String(count)}
      onPress={() => openSettings("/settings/organizations")}
      selected={settingsPath === "/settings/organizations"}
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
  const { t, locale } = useI18n();
  const { openSettings, settingsPath } = useSettingsMenu();
  const { space } = useSpaceSnapshot();
  const [isResyncing, setIsResyncing] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const { data: me, error: meError } = useQuery({
    queryKey: ["me"],
    queryFn: () => personalApi.get<Me>("/users/me"),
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

  return (
    <ScrollView className="flex-1 bg-background">
      <View
        className="w-full self-center px-4 pt-4 pb-8"
        style={{ maxWidth: SETTINGS_MAX_WIDTH }}
      >
        <View className="mb-6">
          <Text
            className="text-foreground text-2xl font-semibold text-center"
            accessibilityRole="header"
          >
            {t("settings.title")}
          </Text>
        </View>

        <Section title={t("settings.account")}>
          <AccountNameRow key={account?.id ?? "loading"} account={account} />
          <Row
            icon={Mail}
            label={t("auth.email")}
            value={
              account?.email && isInternalAuthEmail(account.email)
                ? t("profile.emailNotShared")
                : (account?.email ?? "—")
            }
          />
          <SpaceSwitcher />
          <PendingInvitationsRow />
          <NavRow
            icon={CreditCard}
            label={t("settings.billing.open")}
            onPress={() => openSettings("/settings/billing")}
            selected={settingsPath === "/settings/billing"}
          />
        </Section>

        <Section title={t("privacy.title")}>
          <NavRow
            icon={Shield}
            label={t("privacy.policy")}
            onPress={() => void openLegalDocument("privacy", locale)}
          />
          <NavRow
            icon={FileText}
            label={t("privacy.terms")}
            onPress={() => void openLegalDocument("terms", locale)}
          />
          <NavRow
            icon={LifeBuoy}
            label={t("privacy.contact")}
            value={DEFAULT_LEGAL_CONFIG.supportEmail}
            onPress={() =>
              void Linking.openURL(
                `mailto:${DEFAULT_LEGAL_CONFIG.supportEmail}`,
              )
            }
          />
          <NavRow
            icon={Trash2}
            label={t("account.delete.title")}
            onPress={() => openSettings("/settings/delete-account")}
            selected={settingsPath === "/settings/delete-account"}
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
            onPress={() => openSettings("/workspace")}
            selected={settingsPath === "/workspace"}
          />
          <NavRow
            icon={Folder}
            label={t("sidebar.projects")}
            onPress={() => openSettings("/manage-projects")}
            selected={settingsPath === "/manage-projects"}
          />
          {space?.kind === "personal" && (
            <NavRow
              icon={LayoutGrid}
              label={t("settings.apps")}
              onPress={() => openSettings("/settings/apps")}
              selected={settingsPath === "/settings/apps"}
            />
          )}
          <NavRow
            icon={Sparkles}
            label={t("settings.skills")}
            onPress={() => openSettings("/settings/skills")}
            selected={settingsPath === "/settings/skills"}
          />
          <SandboxSummaryRow />
        </Section>

        <Section title={t("settings.sync.title")}>
          <NavRow
            icon={Download}
            label={t("settings.sync.localSqlite")}
            value={
              isExporting
                ? t("settings.sync.exporting")
                : t("settings.sync.export")
            }
            onPress={() => void runExportSqlite()}
            pending={isExporting}
          />
          <NavRow
            icon={Database}
            label={t("settings.sync.localData")}
            value={
              isResyncing
                ? t("settings.sync.resyncing")
                : t("settings.sync.resync")
            }
            onPress={confirmResync}
            pending={isResyncing}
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
            onPress={() =>
              void Linking.openURL(LIAORAN_COMMUNITY_LINKS.discord)
            }
          />
        </Section>

        <View className="items-center gap-6 border-t border-border pt-6">
          <Pressable
            onPress={() => void handleSignOut()}
            accessibilityRole="button"
            className="w-full min-h-12 items-center justify-center rounded-xl border border-border px-6 py-3 active:bg-muted"
          >
            <Text className="text-muted-foreground text-sm">
              {t("header.signOut")}
            </Text>
          </Pressable>

          <View className="w-full min-w-0 items-center">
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
        </View>
      </View>
    </ScrollView>
  );
}
