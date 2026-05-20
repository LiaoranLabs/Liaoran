import { Redirect } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { tokens } from "../src/auth/tokens";
import { useThemeColors } from "../src/styles/themes/use-theme-colors";

// Root route is a pure auth gate. We read the bearer once on mount
// and then redirect — never render UI of our own beyond the splash
// spinner. The real screens live under (auth) and (tabs).
export default function Index() {
  const c = useThemeColors();
  const [bearer, setBearer] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    void tokens.getBearer().then(setBearer);
  }, []);

  if (bearer === undefined) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator color={c.primary} />
      </View>
    );
  }

  return bearer ? (
    <Redirect href="/(tabs)/today" />
  ) : (
    <Redirect href="/(auth)/login" />
  );
}
