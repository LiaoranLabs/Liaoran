import {
  NATIVE_APP_CALLBACK,
  type AppCategory,
  type AppIntegration,
} from "@liaoran/shared/agent/composio";
import {
  useAppActions,
  useAppConnections,
  useApps,
} from "@liaoran/shared/hooks/use-apps";
import { ApiError } from "@liaoran/shared/http";
import { canManageSpace } from "@liaoran/shared/organizations";
import * as WebBrowser from "expo-web-browser";
import {
  ArrowLeft,
  ChevronRight,
  RefreshCw,
  Search,
  X,
} from "lucide-react-native";
import { useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Image,
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SvgUri } from "react-native-svg";
import { BottomSheet } from "../../components/bottom-sheet";
import { Chip } from "../../components/chip";
import { Icon } from "../../components/ui/icon";
import { UpgradeSheet } from "../../components/upgrade-sheet";
import { confirmDestructive, showAlert } from "../../lib/alerts";
import { CLOUD_URL } from "../../lib/env";
import { useI18n } from "../../lib/i18n";
import { useSettingsNavigation } from "../../lib/settings-navigation";
import { useSpaceApi } from "../../lib/space-api";
import { useBillingUsage } from "../../lib/use-billing";
import { queryClient } from "../../query-client";
import {
  getSpaceSnapshot,
  isCurrentSpace,
  organizationSpaceId,
  useSpaceSnapshot,
  type MobileSpaceSnapshot,
} from "../../stores/space-store";
import { singleLineInputStyle } from "../../styles/text-metrics";

function Logo({ app }: { app: AppIntegration }) {
  const uri = app.logo?.startsWith("/")
    ? new URL(app.logo, CLOUD_URL).href
    : app.logo;
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const fallback = (
    <Text className="text-base font-semibold text-neutral-600">
      {app.name[0]?.toUpperCase()}
    </Text>
  );
  return (
    <View className="size-11 items-center justify-center rounded-xl border border-border bg-white">
      {!uri || uri === failedUri ? (
        fallback
      ) : Platform.OS !== "web" && /\.svg($|[?#])/i.test(uri) ? (
        <SvgUri width={28} height={28} uri={uri} fallback={fallback} />
      ) : (
        <Image
          source={{ uri }}
          resizeMode="contain"
          style={{ width: 28, height: 28 }}
          onError={() => setFailedUri(uri)}
        />
      )}
    </View>
  );
}

function SearchField({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  return (
    <View className="flex-row items-center gap-2 rounded-lg bg-muted px-3">
      <Icon as={Search} className="text-muted-foreground" size={16} />
      <TextInput
        value={value}
        onChangeText={onChange}
        accessibilityLabel={label}
        placeholder={label}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        className="flex-1 text-foreground"
        style={singleLineInputStyle({ height: 42, fontSize: 16 })}
      />
    </View>
  );
}

function ListEnd({
  query,
  empty,
}: {
  query: ReturnType<typeof useApps> | ReturnType<typeof useAppActions>;
  empty: string;
}) {
  const { t } = useI18n();
  if (query.isPending || query.isDebouncing || query.isFetchingNextPage)
    return <ActivityIndicator className="my-6" />;
  if (query.isError || query.hasNextPage)
    return (
      <View className="items-center px-4 py-3">
        {query.isError && (
          <Text className="text-destructive">{t("apps.loadFailed")}</Text>
        )}
        <Pressable
          accessibilityRole="button"
          disabled={query.isFetching}
          onPress={() =>
            query.isError && !query.isFetchNextPageError
              ? void query.refetch()
              : void query.fetchNextPage()
          }
          className="min-h-11 justify-center px-4 active:opacity-70"
        >
          <Text className="font-medium text-primary">
            {t(query.isError ? "apps.retry" : "apps.loadMore")}
          </Text>
        </Pressable>
      </View>
    );
  return query.items.length ? null : (
    <Text className="px-4 py-8 text-center text-muted-foreground">{empty}</Text>
  );
}

function AppActions({
  app,
  onClose,
}: {
  app: AppIntegration;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const scope = useSpaceSnapshot();
  const api = useSpaceApi();
  const [search, setSearch] = useState("");
  const actions = useAppActions({
    api,
    queryClient,
    userId: scope.userId,
    spaceId: organizationSpaceId(scope),
    slug: app.slug,
    search,
  });
  return (
    <BottomSheet open fullHeight onClose={onClose}>
      <View className="gap-3 border-b border-border px-4 pb-3">
        <View className="flex-row items-center gap-3">
          <Logo app={app} />
          <View className="min-w-0 flex-1">
            <Text
              accessibilityRole="header"
              className="text-base font-semibold text-foreground"
            >
              {app.name}
            </Text>
            <Text className="text-sm text-muted-foreground">
              {t("apps.actions")}
            </Text>
          </View>
          <Pressable
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel={t("mobile.common.done")}
            hitSlop={10}
          >
            <Icon as={X} size={21} />
          </Pressable>
        </View>
        <SearchField
          label={t("apps.searchActions")}
          value={search}
          onChange={setSearch}
        />
      </View>
      <FlatList
        className="flex-1"
        data={actions.isDebouncing ? [] : actions.items}
        keyExtractor={(item) => item.slug}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => (
          <View className="gap-1 border-b border-border px-4 py-3">
            <Text className="font-medium text-foreground">{item.name}</Text>
            {!!item.description && (
              <Text className="text-sm leading-5 text-muted-foreground">
                {item.description}
              </Text>
            )}
          </View>
        )}
        ListFooterComponent={
          <ListEnd query={actions} empty={t("apps.emptyActions")} />
        }
      />
    </BottomSheet>
  );
}

function AppDirectory({ scope }: { scope: MobileSpaceSnapshot }) {
  const { t } = useI18n();
  const { back } = useSettingsNavigation();
  const api = useSpaceApi();
  const spaceId = organizationSpaceId(scope);
  const client = { api, queryClient, userId: scope.userId, spaceId };
  const canManage = canManageSpace(scope.space?.role);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [connected, setConnected] = useState(false);
  const [selected, setSelected] = useState<AppIntegration | null>(null);
  const [upgrade, setUpgrade] = useState(false);
  const apps = useApps({ ...client, search, category, connected });
  const { connect, disconnect, refresh, waiting, setWaiting } =
    useAppConnections(client);
  const billing = useBillingUsage(canManage);
  const blocked = billing.data?.features.mcpAccess === false;
  const busy = waiting || connect.isPending || disconnect.isPending;

  function canStillManage() {
    return (
      isCurrentSpace(scope) && canManageSpace(getSpaceSnapshot().space?.role)
    );
  }

  async function authorize(slug: string) {
    if (!canStillManage() || busy || billing.isLoading) return;
    if (blocked) {
      setUpgrade(true);
      return;
    }
    const popup =
      Platform.OS === "web" ? window.open("about:blank", "_blank") : null;
    if (Platform.OS === "web" && !popup) {
      showAlert(t("settings.apps"), t("apps.popupBlocked"));
      return;
    }
    try {
      if (popup) popup.opener = null;
      const { url } = await connect.mutateAsync(slug);
      if (!canStillManage()) {
        popup?.close();
        return;
      }
      if (popup?.closed || new URL(url).protocol !== "https:")
        throw new Error();
      setWaiting(true);
      if (popup) {
        popup.location.replace(url);
      } else {
        await WebBrowser.openAuthSessionAsync(url, NATIVE_APP_CALLBACK);
        if (canStillManage()) void refresh();
      }
    } catch (error) {
      popup?.close();
      if (!canStillManage()) return;
      setWaiting(false);
      if (error instanceof ApiError && error.status === 402) setUpgrade(true);
      else showAlert(t("settings.apps"), t("apps.connectFailed"));
    }
  }

  function remove({ name, slug, accountId }: AppIntegration) {
    if (!accountId || !canStillManage() || busy) return;
    confirmDestructive({
      title: t("apps.disconnect"),
      message: t(
        spaceId ? "apps.teamDisconnectConfirm" : "apps.disconnectConfirm",
      ).replace("{name}", name),
      confirmLabel: t("apps.disconnect"),
      cancelLabel: t("common.cancel"),
      onConfirm: () => {
        if (!canStillManage()) return;
        disconnect.mutate(
          { slug, accountId },
          {
            onError: () => {
              if (canStillManage())
                showAlert(t("settings.apps"), t("apps.disconnectFailed"));
            },
          },
        );
      },
    });
  }

  function renderCategory({ item }: { item: AppCategory }) {
    return (
      <Chip
        label={item.name}
        active={category === item.slug}
        compact
        onPress={() => setCategory(item.slug)}
      />
    );
  }

  function renderApp({ item }: { item: AppIntegration }) {
    const { status, slug } = item;
    const connecting = connect.isPending && connect.variables === slug;
    return (
      <View className="gap-2 border-b border-border px-4 py-3">
        <Pressable
          accessibilityRole="button"
          onPress={() => setSelected(item)}
          className="flex-row items-center gap-3 active:opacity-70"
        >
          <Logo app={item} />
          <View className="min-w-0 flex-1 gap-1">
            <Text className="text-base font-semibold text-foreground">
              {item.name}
            </Text>
            {!!item.description && (
              <Text className="text-sm text-muted-foreground" numberOfLines={2}>
                {item.description}
              </Text>
            )}
            <Text className="text-sm font-medium text-primary">
              {t("apps.viewActions")}
            </Text>
          </View>
          <Icon as={ChevronRight} size={18} className="text-muted-foreground" />
        </Pressable>
        <View className="flex-row flex-wrap items-center gap-2 pl-14">
          <Text
            className={
              status === "connected"
                ? "text-xs font-medium text-success-foreground"
                : "text-xs text-muted-foreground"
            }
          >
            {t(`apps.status.${status}`)}
          </Text>
          {canManage && item.accountId && (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => remove(item)}
              className="min-h-10 justify-center px-2 active:opacity-70"
            >
              <Text className="text-sm text-destructive">
                {t("apps.disconnect")}
              </Text>
            </Pressable>
          )}
          {canManage && (status === "expired" || status === "disconnected") && (
            <Pressable
              accessibilityRole="button"
              disabled={busy || billing.isLoading}
              onPress={() => void authorize(slug)}
              className="min-h-10 justify-center rounded-lg bg-primary px-3 active:opacity-70"
            >
              <Text className="text-sm font-medium text-primary-foreground">
                {t(
                  connecting
                    ? "apps.connecting"
                    : blocked
                      ? "apps.upgrade"
                      : status === "expired"
                        ? "apps.reconnect"
                        : "apps.connect",
                )}
              </Text>
            </Pressable>
          )}
        </View>
      </View>
    );
  }

  return (
    <>
      <View className="flex-row items-center justify-between border-b border-border px-4 py-3">
        <Pressable
          onPress={() => back("/(tabs)/settings")}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t("agentDetail.back")}
        >
          <Icon as={ArrowLeft} size={22} />
        </Pressable>
        <Text
          accessibilityRole="header"
          className="text-base font-semibold text-foreground"
        >
          {t("settings.apps")}
        </Text>
        <Pressable
          onPress={refresh}
          hitSlop={8}
          disabled={apps.isFetching}
          accessibilityRole="button"
          accessibilityLabel={t("apps.refresh")}
        >
          {apps.isFetching ? (
            <ActivityIndicator size="small" />
          ) : (
            <Icon as={RefreshCw} size={20} className="text-muted-foreground" />
          )}
        </Pressable>
      </View>
      {apps.configured ? (
        <FlatList
          className="flex-1"
          data={apps.isDebouncing ? [] : apps.items}
          keyExtractor={(item) => item.slug}
          renderItem={renderApp}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <View className="gap-3 border-b border-border px-4 py-4">
              <Text className="text-sm leading-5 text-muted-foreground">
                {spaceId && scope.space?.name && `${scope.space.name} · `}
                {t(
                  spaceId ? "apps.teamDescription" : "settings.appsDescription",
                )}
              </Text>
              {waiting && (
                <Text className="text-sm text-primary">
                  {t("apps.awaitingAuth")}
                </Text>
              )}
              <SearchField
                label={t("apps.search")}
                value={search}
                onChange={setSearch}
              />
              <View className="flex-row rounded-lg bg-muted p-1">
                {[false, true].map((value) => (
                  <Pressable
                    key={String(value)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: value === connected }}
                    onPress={() => setConnected(value)}
                    className={`min-h-9 flex-1 items-center justify-center rounded-md ${value === connected ? "bg-card" : ""}`}
                  >
                    <Text className="font-medium text-foreground">
                      {t(value ? "apps.connected" : "apps.all")}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <FlatList
                horizontal
                data={apps.categories}
                keyExtractor={(item) => item.slug}
                renderItem={renderCategory}
                initialNumToRender={6}
                maxToRenderPerBatch={6}
                windowSize={5}
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                contentContainerClassName="gap-2"
                ListHeaderComponent={
                  <Chip
                    label={t("apps.allCategories")}
                    active={!category}
                    compact
                    onPress={() => setCategory("")}
                  />
                }
              />
            </View>
          }
          ListFooterComponent={
            <ListEnd
              query={apps}
              empty={t(
                connected && !search.trim() && !category
                  ? "apps.emptyConnected"
                  : "apps.empty",
              )}
            />
          }
        />
      ) : (
        <Text className="px-4 py-8 text-center text-muted-foreground">
          {t("apps.notConfigured")}
        </Text>
      )}
      {selected && (
        <AppActions app={selected} onClose={() => setSelected(null)} />
      )}
      <UpgradeSheet
        open={upgrade}
        onClose={() => setUpgrade(false)}
        description={t("billing.limit.featureNotInPlan")}
      />
    </>
  );
}

export default function AppsSettingsScreen() {
  const scope = useSpaceSnapshot();
  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      {!scope.userId || !scope.space || scope.switching ? (
        <ActivityIndicator />
      ) : (
        <AppDirectory
          key={`${scope.epoch}:${scope.space.role}`}
          scope={scope}
        />
      )}
    </SafeAreaView>
  );
}
