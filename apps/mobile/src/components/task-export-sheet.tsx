import { Copy, X } from "lucide-react-native";
import { useState } from "react";
import {
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useI18n } from "../lib/i18n";
import { BottomSheet } from "./bottom-sheet";
import { Icon as UiIcon } from "./ui/icon";

// Dynamic require with a local cast: the dependency is declared but may
// not be installed yet in every checkout, and a static import would
// fail typechecking there. Swap to `import * as ExpoClipboard from
// "expo-clipboard"` once the install is universal.
const ExpoClipboard = require("expo-clipboard") as {
  setStringAsync(value: string): Promise<boolean>;
};

interface TaskExportSheetProps {
  open: boolean;
  value: string;
  onClose: () => void;
}

const styles = StyleSheet.create({
  textInput: {
    minHeight: 180,
    maxHeight: 300,
    textAlignVertical: "top",
  },
});

/** Copyable Base64 export surface shared by native and RNW task detail. */
export function TaskExportSheet(props: TaskExportSheetProps) {
  const { t } = useI18n();
  // `value` is fixed for the lifetime of one open sheet, so a plain
  // boolean (reset on close) is enough to track the copied state.
  const [copied, setCopied] = useState(false);

  function handleClose() {
    setCopied(false);
    props.onClose();
  }

  async function handleCopy() {
    try {
      const didCopy = await ExpoClipboard.setStringAsync(props.value);
      if (!didCopy) throw new Error("Clipboard is unavailable");
      setCopied(true);
    } catch {
      Alert.alert(
        t("task.automation.export"),
        t("task.automation.copyFailed"),
      );
    }
  }

  return (
    <BottomSheet open={props.open} onClose={handleClose} maxHeightRatio={0.82}>
      <View className="flex-row items-center justify-between border-b border-hairline px-4 py-3">
        <Pressable
          onPress={handleClose}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t("mobile.common.done")}
          className="size-8 items-center justify-center rounded-md active:bg-muted/20"
        >
          <UiIcon as={X} className="text-muted-foreground" size={21} />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">
          {t("task.automation.export")}
        </Text>
        <View className="size-8" />
      </View>

      <View className="gap-3 px-4 pb-6 pt-4">
        <Text className="text-muted-foreground text-sm leading-5">
          {t("task.automation.exportHint")}
        </Text>
        <TextInput
          value={props.value}
          editable={false}
          multiline
          scrollEnabled
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          accessibilityLabel={t("task.automation.exportHint")}
          className="rounded-lg border border-border bg-card px-3 py-3 font-mono text-foreground text-xs leading-5"
          style={styles.textInput}
        />

        <Pressable
          onPress={() => void handleCopy()}
          accessibilityRole="button"
          className="h-11 flex-row items-center justify-center gap-2 rounded-md bg-primary px-4 active:opacity-80"
        >
          <UiIcon as={Copy} className="text-primary-foreground" size={17} />
          <Text
            accessibilityLiveRegion="polite"
            className="text-primary-foreground text-sm font-medium"
          >
            {t(
              copied ? "task.automation.copied" : "task.automation.copy",
            )}
          </Text>
        </Pressable>
      </View>
    </BottomSheet>
  );
}
