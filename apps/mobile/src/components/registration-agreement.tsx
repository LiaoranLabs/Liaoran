import {
  AGREEMENT_DOCUMENT_LABEL_KEYS,
  agreementTextParts,
  type TranslationKey,
} from "@liaoran/shared";
import type { RegistrationAgreementGate } from "@liaoran/shared/hooks/use-registration-agreement";
import { Check } from "lucide-react-native";
import {
  Pressable,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useI18n } from "../lib/i18n";
import { openLegalDocument } from "../lib/legal";
import { BottomSheet } from "./bottom-sheet";

function AgreementText({
  template,
  providers,
  className,
}: {
  template: TranslationKey;
  providers: readonly string[];
  className: string;
}) {
  const { t, locale } = useI18n();
  return (
    <Text className={className}>
      {agreementTextParts(t(template), providers).map((part) =>
        "text" in part ? (
          part.text
        ) : (
          <Text
            key={part.document}
            accessibilityRole="link"
            suppressHighlighting
            onPress={() => void openLegalDocument(part.document, locale)}
            className="text-foreground underline"
          >
            {t(AGREEMENT_DOCUMENT_LABEL_KEYS[part.document])}
          </Text>
        ),
      )}
    </Text>
  );
}

export function RegistrationAgreementField({
  gate,
}: {
  gate: RegistrationAgreementGate;
}) {
  const { t } = useI18n();
  if (!gate.agreement) return null;
  const label = agreementTextParts(
    t("login.agreement.accept"),
    gate.agreement.providers,
  )
    .map((part) =>
      "text" in part
        ? part.text
        : t(AGREEMENT_DOCUMENT_LABEL_KEYS[part.document]),
    )
    .join("");
  return (
    <View className="flex-row items-start gap-2.5 py-1.5">
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: gate.accepted }}
        accessibilityLabel={label}
        onPress={() => gate.setAccepted(!gate.accepted)}
        className="-m-3 p-3"
      >
        <View
          className={`mt-0.5 h-5 w-5 items-center justify-center rounded border ${gate.accepted ? "bg-primary border-primary" : "border-muted-foreground/75"}`}
        >
          {gate.accepted ? <Check size={14} color="white" /> : null}
        </View>
      </Pressable>
      <AgreementText
        template="login.agreement.accept"
        providers={gate.agreement.providers}
        className="text-muted-foreground flex-1 text-xs leading-5"
      />
    </View>
  );
}

export function RegistrationAgreementPrompt({
  gate,
}: {
  gate: RegistrationAgreementGate;
}) {
  const { t } = useI18n();
  const { width, height } = useWindowDimensions();
  const compact = width > height && height < 480;
  if (!gate.agreement) return null;
  return (
    <BottomSheet open={gate.promptOpen} onClose={gate.dismiss}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          gap: compact ? 10 : 16,
          paddingHorizontal: 20,
          paddingVertical: compact ? 6 : 20,
        }}
      >
        <Text
          accessibilityRole="header"
          className="text-foreground text-lg font-semibold"
        >
          {t("login.agreement.title")}
        </Text>
        <AgreementText
          template="privacy.ai.description"
          providers={gate.agreement.providers}
          className="text-muted-foreground text-sm leading-6"
        />
        <AgreementText
          template="login.agreement.review"
          providers={gate.agreement.providers}
          className="text-muted-foreground text-sm leading-6"
        />
        <View className={compact ? "flex-row-reverse gap-3" : "gap-3 pt-2"}>
          <Pressable
            accessibilityRole="button"
            onPress={gate.acceptAndContinue}
            className="min-h-12 grow items-center justify-center rounded-full bg-[#0959bf] px-4 py-2"
          >
            <Text className="text-center text-white text-base font-semibold">
              {t("login.agreement.continue")}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={gate.dismiss}
            className="min-h-12 grow items-center justify-center rounded-full border border-border px-4 py-2"
          >
            <Text className="text-foreground text-base font-medium">
              {t("common.cancel")}
            </Text>
          </Pressable>
        </View>
      </ScrollView>
    </BottomSheet>
  );
}
