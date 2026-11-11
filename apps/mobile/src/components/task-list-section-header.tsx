import { AlertTriangle } from "lucide-react-native";
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { cn } from "../lib/utils";
import { useI18n } from "../lib/i18n";
import { Icon as UiIcon } from "./ui/icon";

export function TaskListSectionHeader({
  title,
  overdue = false,
  today = false,
  trailing,
}: {
  title: string;
  overdue?: boolean;
  today?: boolean;
  trailing?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <View className="bg-background">
      <View
        className={cn(
          "min-h-11 flex-row items-center justify-between gap-2 px-4 py-2.5",
          overdue ? "bg-due-overdue" : today ? "bg-primary/10" : "bg-card",
          today && "border-l-2 border-primary",
        )}
      >
        <View className="min-w-0 flex-1 flex-row items-center gap-2">
          {overdue && (
            <UiIcon
              as={AlertTriangle}
              className="text-due-overdue-foreground"
              size={15}
            />
          )}
          <Text
            className={cn(
              "min-w-0 shrink text-base font-semibold",
              overdue
                ? "text-due-overdue-foreground"
                : today
                  ? "text-primary"
                  : "text-foreground",
            )}
            numberOfLines={1}
          >
            {title}
          </Text>
          {today && (
            <View className="shrink-0 rounded-full bg-primary px-2 py-0.5">
              <Text className="text-xs font-semibold text-primary-foreground">
                {t("common.today")}
              </Text>
            </View>
          )}
        </View>
        {trailing}
      </View>
    </View>
  );
}
