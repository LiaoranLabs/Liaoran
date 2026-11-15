import {
  ACCOUNT_DELETION_CONFIRMATION,
  STORE_SUBSCRIPTION_URLS,
} from "@liaoran/shared";
import * as AppleAuthentication from "expo-apple-authentication";
import { router } from "expo-router";
import { ArrowLeft } from "lucide-react-native";
import { useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { personalApi as api } from "../../api/client";
import { signOutAndClearLocalSession } from "../../auth/session";
import { openLegalDocument } from "../../lib/legal";
import { Icon } from "../../components/ui/icon";
import { showAlert } from "../../lib/alerts";
import { useI18n } from "../../lib/i18n";
import { useSettingsNavigation } from "../../lib/settings-navigation";
import { singleLineInputStyle } from "../../styles/text-metrics";

const CONFIRMATION_INPUT_METRICS = singleLineInputStyle({
  height: 48,
  fontSize: 16,
});

export default function DeleteAccountScreen() {
  const { t, locale } = useI18n();
  const { back } = useSettingsNavigation();
  const [confirmation, setConfirmation] = useState("");
  const [deleting, setDeleting] = useState(false);
  const canDelete = confirmation === ACCOUNT_DELETION_CONFIRMATION && !deleting;

  async function deleteAccount() {
    if (!canDelete) return;
    setDeleting(true);
    try {
      const info = await api.get<{ appleAuthorizationRequired: boolean }>(
        "/account/deletion",
      );
      let appleAuthorizationCode: string | undefined;
      if (info.appleAuthorizationRequired && Platform.OS === "ios") {
        const credential = await AppleAuthentication.signInAsync({
          requestedScopes: [],
        });
        if (!credential.authorizationCode)
          throw new Error("Apple authorization code missing");
        appleAuthorizationCode = credential.authorizationCode;
      }
      await api.post("/account/deletion", {
        confirmation: ACCOUNT_DELETION_CONFIRMATION,
        appleAuthorizationCode,
      });
      await signOutAndClearLocalSession();
      router.replace("/(auth)/login");
      showAlert(t("account.delete.accepted"), t("account.delete.acceptedBody"));
    } catch (error) {
      if ((error as { code?: string })?.code !== "ERR_REQUEST_CANCELED")
        showAlert(
          t("account.delete.failed"),
          error instanceof Error ? error.message : undefined,
        );
    } finally {
      setDeleting(false);
    }
  }

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <View className="flex-row items-center justify-between border-b border-border px-4 py-3">
        <Pressable
          onPress={() => back("/(tabs)/settings")}
          hitSlop={8}
          accessibilityLabel={t("common.cancel")}
        >
          <Icon as={ArrowLeft} size={22} className="text-foreground" />
        </Pressable>
        <Text className="text-foreground font-semibold">
          {t("account.delete.title")}
        </Text>
        <View className="w-6" />
      </View>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 24 }}>
        <View className="gap-4">
          <Text className="text-foreground leading-6">
            {t("account.delete.body")}
          </Text>
          <Text className="text-muted-foreground leading-6">
            {t("account.delete.subscription")}
          </Text>
          {Platform.OS === "web" ? (
            <Pressable
              onPress={() => void openLegalDocument("delete-account", locale)}
            >
              <Text className="text-primary underline">
                {t("account.delete.title")}
              </Text>
            </Pressable>
          ) : (
            <Pressable
              onPress={() =>
                void Linking.openURL(
                  Platform.OS === "ios"
                    ? STORE_SUBSCRIPTION_URLS.apple
                    : STORE_SUBSCRIPTION_URLS.googlePlay,
                )
              }
            >
              <Text className="text-primary underline">
                {t("account.delete.manage")}
              </Text>
            </Pressable>
          )}
          <Text className="text-muted-foreground">
            {t("account.delete.confirmation")}
          </Text>
          <TextInput
            editable={!deleting}
            value={confirmation}
            onChangeText={setConfirmation}
            autoCapitalize="characters"
            autoCorrect={false}
            accessibilityLabel={t("account.delete.confirmation")}
            style={CONFIRMATION_INPUT_METRICS}
            className="rounded-xl border border-border px-4 text-foreground"
          />
          <Pressable
            disabled={!canDelete}
            onPress={() => void deleteAccount()}
            className={`min-h-12 items-center justify-center rounded-xl bg-destructive px-4 py-3 ${canDelete ? "" : "opacity-40"}`}
          >
            {deleting ? (
              <ActivityIndicator />
            ) : (
              <Text className="text-white font-semibold">
                {t("account.delete.action")}
              </Text>
            )}
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
