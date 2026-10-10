import {
  CREDIT_TOPUP_MAX_USD,
  CREDIT_TOPUP_MIN_USD,
  CREDIT_TOPUP_PRESETS_USD,
  createBillingFormatters,
  parseCreditTopupAmount,
} from "@liaoran/shared";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useStartCreditCheckout } from "@/hooks/use-billing-usage";
import { useI18n } from "@/lib/i18n";

export function CreditTopupDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t, locale } = useI18n();
  const formatters = useMemo(() => createBillingFormatters(locale), [locale]);
  const checkout = useStartCreditCheckout();
  const [amount, setAmount] = useState(String(CREDIT_TOPUP_PRESETS_USD[0]));
  const amountCents = parseCreditTopupAmount(amount);
  const valid = amountCents !== null;
  const request = useRef<{ amountCents: number; requestId: string } | null>(
    null,
  );
  const submitting = useRef(false);

  async function pay() {
    if (amountCents === null || submitting.current) return;
    submitting.current = true;
    if (request.current?.amountCents !== amountCents)
      request.current = { amountCents, requestId: crypto.randomUUID() };
    try {
      const { url } = await checkout.mutateAsync(request.current);
      window.location.assign(url);
    } catch {
      toast.error(t("billing.checkoutFailed"));
    } finally {
      submitting.current = false;
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("billing.topup.title")}</DialogTitle>
          <DialogDescription>
            {t("billing.topup.description")}
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-4 gap-2">
          {CREDIT_TOPUP_PRESETS_USD.map((preset) => (
            <Button
              key={preset}
              type="button"
              variant={amountCents === preset * 100 ? "default" : "outline"}
              disabled={checkout.isPending}
              onClick={() => setAmount(String(preset))}
            >
              {formatters.usd(preset)}
            </Button>
          ))}
        </div>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium text-foreground">
            {t("billing.topup.customAmount")}
          </span>
          <Input
            inputMode="decimal"
            disabled={checkout.isPending}
            aria-invalid={!valid}
            aria-describedby="credit-topup-range"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void pay();
            }}
          />
          <span
            id="credit-topup-range"
            className={
              valid
                ? "text-xs text-muted-foreground"
                : "text-xs text-destructive"
            }
          >
            {t("billing.topup.range")
              .replace("{min}", String(CREDIT_TOPUP_MIN_USD))
              .replace("{max}", String(CREDIT_TOPUP_MAX_USD))}
          </span>
        </label>
        {valid ? (
          <p className="text-sm text-foreground">
            {t("billing.topup.receive").replace(
              "{credits}",
              formatters.credits(amountCents! / 100),
            )}
          </p>
        ) : null}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            {t("common.cancel")}
          </DialogClose>
          <Button
            type="button"
            disabled={!valid || checkout.isPending}
            onClick={() => void pay()}
          >
            {checkout.isPending
              ? t("billing.redirecting")
              : t("billing.topup.pay").replace(
                  "{amount}",
                  valid ? formatters.usd(amountCents! / 100) : "",
                )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
