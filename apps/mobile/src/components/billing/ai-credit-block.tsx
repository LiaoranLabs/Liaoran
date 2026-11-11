import { Wallet } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";
import { useI18n } from "../../lib/i18n";
import { useSettingsNavigation } from "../../lib/settings-navigation";
import { Icon } from "../ui/icon";

export function AiCreditBlock({ onOpenBilling }: { onOpenBilling?: () => void }) {
  const { t } = useI18n();
  const { push } = useSettingsNavigation();

  return (
    <View
      accessibilityRole="alert"
      className="rounded-lg border border-danger-border bg-danger p-3"
    >
      <View className="flex-row items-center gap-2">
        <Icon as={Wallet} size={16} className="text-danger-foreground" />
        <Text className="flex-1 text-sm font-semibold text-danger-foreground">
          {t("billing.creditBlock.title")}
        </Text>
      </View>
      <Text className="mt-1 text-sm leading-6 text-danger-foreground">
        {t("billing.limit.aiCredits")}
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          onOpenBilling?.();
          push("/settings/billing");
        }}
        className="mt-3 min-h-11 items-center justify-center self-start rounded-md bg-primary px-4 active:opacity-80"
      >
        <Text className="text-sm font-medium text-primary-foreground">
          {t("billing.creditBlock.action")}
        </Text>
      </Pressable>
    </View>
  );
}
