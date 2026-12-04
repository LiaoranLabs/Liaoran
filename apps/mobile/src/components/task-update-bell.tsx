import {
  formatTeamTaskUpdate,
  parseTeamTaskUpdates,
  type SpacesResponse,
  type TeamTaskUpdateNotification,
} from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useIsFocused } from "expo-router";
import { Bell, X } from "lucide-react-native";
import { memo, useCallback, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, Text, View, type ListRenderItemInfo } from "react-native";
import { personalApi } from "../api/client";
import { showAlert } from "../lib/alerts";
import { useI18n } from "../lib/i18n";
import { switchMobileSpace } from "../lib/spaces";
import { getSpaceSnapshot, isCurrentSpace, useSpaceSnapshot } from "../stores/space-store";
import { BottomSheet } from "./bottom-sheet";
import { Icon } from "./ui/icon";

export function TaskUpdateBell() {
  const { t } = useI18n();
  const { userId, space } = useSpaceSnapshot();
  const focused = useIsFocused();
  const [open, setOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  const queryClient = useQueryClient();
  const queryKey = ["notifications", "team-task-updates", userId];
  const query = useQuery({
    queryKey,
    enabled: !!userId && focused,
    queryFn: async ({ signal }) => {
      const result = await personalApi.get<{ notifications: unknown[] }>("/notifications", signal);
      return parseTeamTaskUpdates(result.notifications);
    },
    staleTime: 15_000,
    refetchInterval: space?.kind === "organization" ? 30_000 : false,
    refetchOnWindowFocus: "always",
  });
  const { mutate: dismiss, isPending: dismissing } = useMutation({
    mutationFn: (id: string) => personalApi.post(`/notifications/${id}/dismiss`),
    onSuccess: (_, id) => queryClient.setQueryData<TeamTaskUpdateNotification[]>(
      queryKey, (rows) => rows?.filter((row) => row.id !== id),
    ),
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });
  const rows = query.data ?? [];
  const unread = rows.filter((row) => row.readAt === null).length;

  const openTask = useCallback(async (notice: TeamTaskUpdateNotification) => {
    const scope = getSpaceSnapshot();
    if (!scope.userId || scope.switching || opening) return;
    setOpening(true);
    try {
      const { spaceId } = notice.payload;
      if (scope.space?.id !== spaceId) {
        const { spaces } = await personalApi.get<SpacesResponse>("/spaces");
        if (!isCurrentSpace(scope)) return;
        const target = spaces.find((space) => space.id === spaceId);
        if (!target) throw new Error(t("spaces.accessRemoved"));
        await switchMobileSpace(target);
      }
      const selected = getSpaceSnapshot();
      if (selected.userId !== scope.userId || selected.space?.id !== spaceId || selected.switching)
        return;
      setOpen(false);
      router.push({ pathname: "/tasks/[id]", params: { id: notice.taskId } });
      dismiss(notice.id);
    } catch (error) {
      if (getSpaceSnapshot().userId === scope.userId)
        showAlert(t("spaces.switchFailed"), error instanceof Error ? error.message : undefined);
    } finally {
      setOpening(false);
    }
  }, [dismiss, opening, t]);

  const renderItem = useCallback(({ item }: ListRenderItemInfo<TeamTaskUpdateNotification>) => (
    <TaskUpdateRow
      notice={item}
      opening={opening}
      dismissing={dismissing}
      onOpen={openTask}
      onDismiss={dismiss}
    />
  ), [dismiss, dismissing, opening, openTask]);

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={unread ? `${t("liaoran.bell.title")} (${unread})` : t("liaoran.bell.title")}
        accessibilityState={{ expanded: open }}
        className="relative size-11 items-center justify-center rounded-lg active:bg-muted"
        onPress={() => {
          setOpen(true);
          void query.refetch();
        }}
      >
        <Icon as={Bell} size={20} className="text-muted-foreground" />
        {unread > 0 ? <View className="absolute right-2 top-2 size-2 rounded-full bg-primary" /> : null}
      </Pressable>
      <BottomSheet open={open} onClose={() => setOpen(false)} maxHeightRatio={0.7}>
        <FlatList
          contentContainerClassName="p-4"
          data={rows}
          keyExtractor={(row) => row.id}
          ListHeaderComponent={
            <Text accessibilityRole="header" className="mb-2 text-lg font-semibold text-foreground">
              {t("liaoran.bell.title")}
            </Text>
          }
          ListEmptyComponent={
            <>
              {query.isLoading ? <ActivityIndicator /> : null}
              {query.isError ? (
                <Pressable accessibilityRole="button" onPress={() => void query.refetch()} className="min-h-11 justify-center">
                  <Text className="text-primary">{t("spaces.retry")}</Text>
                </Pressable>
              ) : null}
              {query.isSuccess ? (
                <Text className="py-3 text-sm text-muted-foreground">{t("liaoran.bell.empty")}</Text>
              ) : null}
            </>
          }
          renderItem={renderItem}
        />
      </BottomSheet>
    </>
  );
}

const TaskUpdateRow = memo(function TaskUpdateRow({
  notice, opening, dismissing, onOpen, onDismiss,
}: {
  notice: TeamTaskUpdateNotification;
  opening: boolean;
  dismissing: boolean;
  onOpen: (notice: TeamTaskUpdateNotification) => void;
  onDismiss: (id: string) => void;
}) {
  const { locale, t } = useI18n();
  const { title, preview } = formatTeamTaskUpdate(locale, notice.payload);
  return (
    <View className="flex-row items-start border-t border-border">
      <Pressable
        accessibilityRole="button"
        disabled={opening}
        onPress={() => onOpen(notice)}
        className="min-w-0 flex-1 gap-1 rounded-lg py-3 pl-2 active:bg-muted"
      >
        <Text className="text-sm font-medium text-foreground">{title}</Text>
        <Text className="text-xs text-muted-foreground">{preview}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("liaoran.bell.dismiss")}
        disabled={opening || dismissing}
        onPress={() => onDismiss(notice.id)}
        className="size-11 items-center justify-center rounded-lg active:bg-muted"
      >
        <Icon as={X} size={16} className="text-muted-foreground" />
      </Pressable>
    </View>
  );
});
