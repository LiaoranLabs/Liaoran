import { AGREEMENT_DOCUMENT_LABEL_KEYS } from "@liaoran/shared";
import { Pressable, Text, View } from "react-native";
import { useI18n } from "../lib/i18n";
import { openLegalDocument } from "../lib/legal";

export function LegalLinks() {
  const { t, locale } = useI18n();
  return (
    <View className="flex-row flex-wrap justify-center gap-x-5 gap-y-2 py-3">
      {(["privacy", "terms"] as const).map((document) => (
        <Pressable
          key={document}
          onPress={() => void openLegalDocument(document, locale)}
          accessibilityRole="link"
          className="min-h-11 justify-center"
        >
          <Text className="text-muted-foreground text-sm underline">
            {t(AGREEMENT_DOCUMENT_LABEL_KEYS[document])}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
