import {
  Building2,
  Check,
  ChevronDown,
  Mail,
  Settings2,
  UserRound,
} from "lucide-react-native";
import { useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { BottomSheet } from "./bottom-sheet";
import { Icon } from "./ui/icon";
import { useI18n } from "../lib/i18n";
import { pushSettingsRoute } from "../lib/settings-navigation";
import { useSpaces, switchMobileSpace } from "../lib/spaces";
import { showAlert } from "../lib/alerts";
import { useSpaceSnapshot } from "../stores/space-store";

export function SpaceSwitcher({
  variant = "row",
}: {
  variant?: "row" | "compact";
}) {
  const { t } = useI18n();
  const { space, switching } = useSpaceSnapshot();
  const spaces = useSpaces();
  const [open, setOpen] = useState(false);
  const compact = variant === "compact";
  const label =
    space?.kind === "organization" ? space.name : t("spaces.personal");
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t("spaces.switchSpace")}: ${label}`}
        accessibilityState={{ expanded: open, disabled: switching }}
        disabled={switching}
        onPress={() => {
          setOpen(true);
          void spaces.refetch();
        }}
        className={
          compact
            ? "relative min-h-11 min-w-11 max-w-full flex-row items-center gap-1 rounded-lg active:bg-muted"
            : "min-h-14 flex-row items-center gap-3 px-4 py-3 active:bg-muted"
        }
      >
        <Icon
          as={space?.kind === "organization" ? Building2 : UserRound}
          size={compact ? 16 : 18}
          className="shrink-0 text-muted-foreground"
        />
        {compact ? (
          <Text
            className="min-w-0 shrink text-foreground text-sm font-medium"
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {label}
          </Text>
        ) : (
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className="text-muted-foreground text-xs">
              {t("spaces.switchSpace")}
            </Text>
            <Text className="text-foreground text-base" numberOfLines={1}>
              {label}
            </Text>
          </View>
        )}
        {spaces.data?.invitations.length ? (
          <View
            className={
              compact
                ? "absolute right-1 top-1 h-2 w-2 rounded-full bg-primary"
                : "h-2 w-2 rounded-full bg-primary"
            }
          />
        ) : null}
        <Icon
          as={ChevronDown}
          size={compact ? 12 : 16}
          className="shrink-0 text-muted-foreground"
        />
      </Pressable>
      <BottomSheet
        open={open}
        onClose={() => setOpen(false)}
        maxHeightRatio={0.7}
      >
        <ScrollView contentContainerClassName="p-4 pb-8 gap-2">
          <Text
            accessibilityRole="header"
            className="text-lg font-semibold text-foreground mb-2"
          >
            {t("spaces.switchSpace")}
          </Text>
          {spaces.isLoading ? <ActivityIndicator /> : null}
          {spaces.data?.invitations.length ? (
            <Pressable
              accessibilityRole="button"
              className="min-h-14 flex-row items-center gap-3 rounded-xl border border-primary/30 bg-primary/5 px-3 py-3 active:bg-muted"
              onPress={() => {
                setOpen(false);
                pushSettingsRoute("/settings/organizations");
              }}
            >
              <Icon as={Mail} size={19} className="text-primary" />
              <Text className="flex-1 font-medium text-foreground">
                {t("spaces.invitations")}
              </Text>
              <Text className="text-primary">
                {spaces.data.invitations.length}
              </Text>
            </Pressable>
          ) : null}
          {spaces.data?.spaces.map((entry) => (
            <Pressable
              key={entry.id}
              accessibilityRole="button"
              accessibilityState={{
                selected: space?.id === entry.id,
                disabled: switching,
              }}
              disabled={switching}
              className="min-h-14 flex-row items-center gap-3 rounded-xl px-3 py-3 active:bg-muted"
              onPress={() => {
                setOpen(false);
                void switchMobileSpace(entry).catch((error) =>
                  showAlert(
                    t("spaces.switchFailed"),
                    error instanceof Error ? error.message : undefined,
                  ),
                );
              }}
            >
              <Icon
                as={entry.kind === "organization" ? Building2 : UserRound}
                size={19}
                className="text-muted-foreground"
              />
              <View className="flex-1 gap-1">
                <Text className="text-foreground font-medium" numberOfLines={1}>
                  {entry.kind === "personal"
                    ? t("spaces.personal")
                    : entry.name}
                </Text>
                <Text className="text-muted-foreground text-xs">
                  {entry.kind === "personal"
                    ? t("spaces.personalDescription")
                    : t(`spaces.${entry.role}`)}
                </Text>
              </View>
              {space?.id === entry.id ? (
                <Icon as={Check} size={18} className="text-primary" />
              ) : null}
            </Pressable>
          ))}
          {spaces.isError ? (
            <Pressable onPress={() => void spaces.refetch()} className="p-3">
              <Text className="text-destructive">
                {t("spaces.loadFailed")} · {t("spaces.retry")}
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            className="mt-2 flex-row items-center gap-3 border-t border-border px-3 py-4"
            onPress={() => {
              setOpen(false);
              pushSettingsRoute("/settings/organizations");
            }}
          >
            <Icon as={Settings2} size={19} className="text-muted-foreground" />
            <Text className="flex-1 text-foreground font-medium">
              {t("spaces.manageSpaces")}
            </Text>
          </Pressable>
        </ScrollView>
      </BottomSheet>
    </>
  );
}
