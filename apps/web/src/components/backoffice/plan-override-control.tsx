import { BillingPlanSchema, type BillingPlan } from "@liaoran/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useSetBackofficeUserPlan } from "@/hooks/use-backoffice";
import { useI18n } from "@/lib/i18n";

export function PlanOverrideControl({
  userId,
  currentPlan,
}: {
  userId: string;
  currentPlan: BillingPlan;
}) {
  const { t } = useI18n();
  const [draftPlan, setDraftPlan] = useState<BillingPlan | null>(null);
  const mutation = useSetBackofficeUserPlan();
  const plan = draftPlan ?? currentPlan;

  return (
    <div className="grid grid-cols-[150px_minmax(0,1fr)] gap-2 text-sm">
      <div className="text-muted-foreground">
        {t("backoffice.override.plan")}
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <Select
          value={plan}
          onValueChange={(value) => setDraftPlan(value as BillingPlan)}
        >
          <SelectTrigger
            className="h-8 w-28"
            aria-label={t("backoffice.override.plan")}
          >
            <SelectValue>{(selected) => String(selected ?? "")}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {BillingPlanSchema.options.map((option) => (
              <SelectItem key={option} value={option}>
                {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={mutation.isPending || plan === currentPlan}
          onClick={() => {
            mutation.mutate(
              { userId, plan },
              {
                onError: (error) =>
                  toast.error(
                    error instanceof Error
                      ? error.message
                      : t("backoffice.override.failed"),
                  ),
              },
            );
          }}
        >
          {mutation.isPending
            ? t("backoffice.override.saving")
            : t("backoffice.override.save")}
        </Button>
      </div>
    </div>
  );
}
