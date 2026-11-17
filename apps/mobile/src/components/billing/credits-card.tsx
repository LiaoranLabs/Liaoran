import {
  CREDIT_TOPUP_MAX_USD,
  CREDIT_TOPUP_MIN_USD,
  CREDIT_TOPUP_PRESETS_USD,
  billingCreditMeter,
  createBillingFormatters,
  parseCreditTopupAmount,
  type BillingFormatters,
  type BillingUsageResponse,
} from "@liaoran/shared";
import { AlertTriangle, ChevronRight } from "lucide-react-native";
import { useRef, useState } from "react";
import * as WebBrowser from "expo-web-browser";
import {
  canManageSpaceBilling,
  useSpaceSnapshot,
} from "../../stores/space-store";
import { Platform, Pressable, Text, TextInput, View } from "react-native";
import { useI18n } from "../../lib/i18n";
import { supportsStripeBilling } from "../../lib/billing-policy";
import { useStartCreditCheckout } from "../../lib/use-billing";
import { useSettingsNavigation } from "../../lib/settings-navigation";
import { Icon as UiIcon } from "../ui/icon";

export function CreditsCard({ usage }: { usage: BillingUsageResponse }) {
  const { t, locale } = useI18n();
  const { space } = useSpaceSnapshot();
  const { push } = useSettingsNavigation();
  const formatters = createBillingFormatters(locale);
  const { balance, segments, showPurchased, alert } = billingCreditMeter(usage);
  const [topupOpen, setTopupOpen] = useState(false);
  const canTopup =
    canManageSpaceBilling() &&
    supportsStripeBilling(Platform.OS, space?.kind === "organization") &&
    usage.billing.checkoutAvailable;
  return (
    <View className="rounded-xl border border-border bg-card p-4">
      <View className="flex-row items-center justify-between gap-3">
        <Text className="text-foreground text-base font-semibold">
          {t("billing.creditsSection")}
        </Text>
        {canTopup ? (
          <Pressable
            onPress={() => setTopupOpen((open) => !open)}
            className="rounded-xl border border-border px-3 py-2 active:opacity-70"
          >
            <Text className="text-foreground text-sm font-semibold">
              {t("billing.addCredits")}
            </Text>
          </Pressable>
        ) : null}
      </View>
      <Text className="text-foreground text-2xl font-semibold mt-3">
        {t("billing.credits.available").replace(
          "{amount}",
          formatters.credits(balance.available),
        )}
      </Text>
      <View className="mt-3 h-2 flex-row overflow-hidden rounded-full bg-muted">
        <View
          className="bg-muted-foreground/30"
          style={{ width: `${segments.planUsed}%` }}
        />
        <View
          className="bg-primary"
          style={{ width: `${segments.planRemaining}%` }}
        />
        <View
          className="bg-emerald-500"
          style={{ width: `${segments.purchased}%` }}
        />
      </View>
      <View className="mt-3 gap-1.5">
        <Legend dotClassName="bg-primary">
          {t("billing.credits.planLine")
            .replace("{remaining}", formatters.credits(balance.planRemaining))
            .replace("{total}", formatters.credits(usage.quotas.aiCredits))
            .replace(
              "{date}",
              formatters.date(usage.entitlement.currentPeriodEnd),
            )}
        </Legend>
        {showPurchased ? (
          <Legend dotClassName="bg-emerald-500">
            {t("billing.credits.purchasedLine").replace(
              "{amount}",
              formatters.credits(balance.purchasedRemaining),
            )}
          </Legend>
        ) : null}
      </View>
      {alert ? (
        <View className="mt-3 flex-row items-start gap-2 rounded-lg bg-destructive/10 p-3">
          <UiIcon as={AlertTriangle} className="text-destructive" size={16} />
          <Text className="flex-1 text-destructive text-sm">
            {alert === "debt"
              ? t("billing.creditsDebt").replace(
                  "{amount}",
                  formatters.credits(balance.debt),
                )
              : t("billing.overLimit.body")}
          </Text>
        </View>
      ) : null}
      {canTopup && topupOpen ? (
        <CreditTopupPanel formatters={formatters} />
      ) : null}
      <Pressable
        onPress={() => push("/settings/billing/usage")}
        className="mt-4 flex-row items-center justify-between border-t border-border pt-3 active:opacity-70"
      >
        <Text className="text-foreground text-sm font-semibold">
          {t("billing.credits.details")}
        </Text>
        <UiIcon as={ChevronRight} className="text-muted-foreground" size={16} />
      </Pressable>
    </View>
  );
}

function Legend({
  dotClassName,
  children,
}: {
  dotClassName: string;
  children: string;
}) {
  return (
    <View className="flex-row items-center gap-2">
      <View className={`h-2 w-2 rounded-full ${dotClassName}`} />
      <Text className="flex-1 text-muted-foreground text-sm">{children}</Text>
    </View>
  );
}

function CreditTopupPanel({ formatters }: { formatters: BillingFormatters }) {
  const { t } = useI18n();
  const [amount, setAmount] = useState(String(CREDIT_TOPUP_PRESETS_USD[0]));
  const amountCents = parseCreditTopupAmount(amount);
  const request = useRef<{ amountCents: number; requestId: string } | null>(
    null,
  );
  const checkout = useStartCreditCheckout();
  const pay = (amountCents: number) => {
    if (request.current?.amountCents !== amountCents)
      request.current = { amountCents, requestId: crypto.randomUUID() };
    checkout.mutate(request.current, {
      onSuccess: ({ url }) => {
        if (Platform.OS === "web") window.location.assign(url);
        else void WebBrowser.openBrowserAsync(url);
      },
    });
  };
  const disabled = amountCents === null || checkout.isPending;
  return (
    <View className="mt-4 border-t border-border pt-4 gap-3">
      <Text className="text-muted-foreground text-sm">
        {t("billing.topup.description")}
      </Text>
      <View className="flex-row flex-wrap gap-2">
        {CREDIT_TOPUP_PRESETS_USD.map((preset) => (
          <Pressable
            key={preset}
            onPress={() => setAmount(String(preset))}
            className={`rounded-xl border px-3 py-2 ${amountCents === preset * 100 ? "border-foreground" : "border-border"}`}
          >
            <Text className="text-foreground text-sm">
              {formatters.usd(preset)}
            </Text>
          </Pressable>
        ))}
      </View>
      <TextInput
        value={amount}
        onChangeText={setAmount}
        keyboardType="decimal-pad"
        placeholder={t("billing.topup.customAmount")}
        className="rounded-xl border border-border px-3 py-2 text-foreground"
      />
      <Text className="text-muted-foreground text-xs">
        {amountCents === null
          ? t("billing.topup.range")
              .replace("{min}", String(CREDIT_TOPUP_MIN_USD))
              .replace("{max}", String(CREDIT_TOPUP_MAX_USD))
          : t("billing.topup.receive").replace(
              "{credits}",
              formatters.credits(amountCents / 100),
            )}
      </Text>
      {checkout.isError ? (
        <Text className="text-destructive text-sm">
          {t("billing.checkoutFailed")}
        </Text>
      ) : null}
      <Pressable
        disabled={disabled}
        onPress={() => amountCents !== null && pay(amountCents)}
        className={`items-center rounded-xl bg-foreground px-3 py-2.5 ${disabled ? "opacity-45" : "active:opacity-80"}`}
      >
        <Text className="text-background text-sm font-semibold">
          {checkout.isPending
            ? t("billing.redirecting")
            : t("billing.topup.pay").replace(
                "{amount}",
                amountCents === null ? "" : formatters.usd(amountCents / 100),
              )}
        </Text>
      </Pressable>
    </View>
  );
}
