import { CircleCheck, TriangleAlert } from "lucide-react-native";
import { useEffect } from "react";
import { AccessibilityInfo, Platform, Text, View } from "react-native";
import Animated, {
  FadeInUp,
  FadeOutUp,
  ReduceMotion,
} from "react-native-reanimated";
import type { TaskStatusNoticeData } from "../hooks/use-task-status-change";
import { cn } from "../lib/utils";
import { Icon } from "./ui/icon";

const ENTERING = FadeInUp.duration(200).reduceMotion(ReduceMotion.System);
const EXITING = FadeOutUp.duration(160).reduceMotion(ReduceMotion.System);

export function TaskStatusNotice({
  notice,
}: {
  notice: TaskStatusNoticeData | null;
}) {
  useEffect(() => {
    if (notice && Platform.OS === "ios") {
      AccessibilityInfo.announceForAccessibility(
        [notice.message, notice.nextOccurrence].filter(Boolean).join(". "),
      );
    }
  }, [notice]);

  return (
    <View
      pointerEvents="none"
      accessibilityLiveRegion="polite"
      className="absolute inset-x-0 top-16 z-50 items-center px-4"
    >
      {notice && (
        <Animated.View
          key={notice.id}
          entering={ENTERING}
          exiting={EXITING}
          className="w-full max-w-sm flex-row items-center gap-3 rounded-xl border border-border bg-card px-3.5 py-2.5 shadow-md"
        >
          <View
            className={cn(
              "size-8 items-center justify-center rounded-full",
              notice.failed ? "bg-destructive/10" : "bg-success",
            )}
          >
            <Icon
              as={notice.failed ? TriangleAlert : CircleCheck}
              className={
                notice.failed ? "text-destructive" : "text-success-foreground"
              }
              size={18}
            />
          </View>
          <View className="min-w-0 flex-1">
            <Text className="text-foreground text-sm font-semibold">
              {notice.message}
            </Text>
            {notice.nextOccurrence && (
              <Text className="mt-0.5 text-muted-foreground text-sm">
                {notice.nextOccurrence}
              </Text>
            )}
          </View>
        </Animated.View>
      )}
    </View>
  );
}
