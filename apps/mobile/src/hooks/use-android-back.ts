import { useEffect } from "react";
import { BackHandler, Platform } from "react-native";

export function useAndroidBack(onBack: () => void, enabled: boolean) {
  useEffect(() => {
    if (Platform.OS !== "android" || !enabled) return;
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        onBack();
        return true;
      },
    );
    return () => subscription.remove();
  }, [enabled, onBack]);
}
