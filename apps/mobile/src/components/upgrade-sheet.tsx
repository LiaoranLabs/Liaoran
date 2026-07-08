import { Pressable, Text, View } from "react-native";
import { useI18n } from "../lib/i18n";
import { goToUpgrade } from "../lib/use-billing";
import { BottomSheet } from "./bottom-sheet";

/** Mobile equivalent of the web upgrade dialog: explains the plan limit,
 *  then "Upgrade" sends the user to the billing screen (catalog expanded).
 *  Uses BottomSheet (RN Modal) so it works on RN Web, unlike Alert. */
export function UpgradeSheet({
  open,
  onClose,
  description,
}: {
  open: boolean;
  onClose: () => void;
  description: string;
}) {
  const { t } = useI18n();
  return (
    <BottomSheet open={open} onClose={onClose}>
      <View className="gap-2 px-4 pt-4">
        <Text className="text-foreground text-lg font-semibold">
          {t("billing.limit.upgradeTitle")}
        </Text>
        <Text className="text-muted-foreground text-sm leading-5">
          {description}
        </Text>
      </View>
      <View className="flex-row justify-end gap-2 px-4 pb-6 pt-4">
        <Pressable
          onPress={onClose}
          className="h-10 items-center justify-center rounded-md border border-border px-4 active:opacity-80"
        >
          <Text className="text-foreground text-sm font-medium">
            {t("common.cancel")}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => {
            onClose();
            goToUpgrade();
          }}
          className="h-10 items-center justify-center rounded-md bg-primary px-4 active:opacity-80"
        >
          <Text className="text-primary-foreground text-sm font-medium">
            {t("billing.upgradeNow")}
          </Text>
        </Pressable>
      </View>
    </BottomSheet>
  );
}
