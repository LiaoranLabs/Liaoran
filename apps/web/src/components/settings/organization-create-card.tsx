import {
  isOrganizationLimitError,
  ORGANIZATION_LIMITS,
  type SpaceSummary,
} from "@liaoran/shared";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { personalApi } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSpaces } from "@/hooks/use-spaces";
import { useI18n } from "@/lib/i18n";
import { organizationCreationState } from "@/lib/organization-creation";
import { useProtectedSession } from "@/lib/session-context";
import { formatTranslation } from "@/locales";
import { switchOfflineSpace } from "@/offline/runtime";

export function OrganizationCreateCard() {
  const { locale, t } = useI18n();
  const { user } = useProtectedSession();
  const query = useSpaces();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const { blocked, canUpgrade, creation } = organizationCreationState(query.data);

  async function create(event: FormEvent) {
    event.preventDefault();
    if (blocked || busy) return;
    setBusy(true);
    try {
      const { organization } = await personalApi.post<{
        organization: SpaceSummary;
      }>("/organizations", { name: name.trim() });
      await switchOfflineSpace(
        user.id,
        organization.id,
        false,
        "/settings/spaces",
      );
    } catch (error) {
      if (isOrganizationLimitError(error)) {
        await query.refetch();
        toast.error(t("spaces.teamLimitReached"));
      } else {
        toast.error(
          error instanceof Error ? error.message : t("spaces.actionFailed"),
        );
      }
    } finally {
      setBusy(false);
    }
  }

  async function upgrade() {
    if (!canUpgrade || busy) return;
    setBusy(true);
    try {
      await switchOfflineSpace(
        user.id,
        user.id,
        false,
        "/settings/billing",
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("spaces.switchFailed"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-border bg-card p-5">
      <div>
        <h2 className="font-medium">{t("spaces.create")}</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("spaces.createDescription")}
        </p>
        {creation ? (
          <p className="mt-2 text-sm text-muted-foreground">
            {formatTranslation(locale, "spaces.teamOwnershipUsage", {
              count: String(creation.ownedCount),
              limit: String(creation.limit),
            })}
          </p>
        ) : null}
      </div>
      {blocked && creation ? (
        <div role="status" className="space-y-3 rounded-lg bg-muted/50 p-3">
          <div>
            <p className="text-sm font-medium">{t("spaces.teamLimitReached")}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {formatTranslation(locale, "spaces.teamLimitDescription", {
                count: String(creation.limit),
              })}
            </p>
          </div>
          {canUpgrade ? (
            <Button
              type="button"
              disabled={busy}
              onClick={() => void upgrade()}
            >
              {t("spaces.upgradePersonalPlan")}
            </Button>
          ) : null}
        </div>
      ) : (
        <form
          onSubmit={(event) => void create(event)}
          className="flex items-end gap-3"
        >
          <div className="min-w-0 flex-1 space-y-1.5">
            <Label htmlFor="new-organization-name">{t("spaces.name")}</Label>
            <Input
              id="new-organization-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t("spaces.namePlaceholder")}
              maxLength={100}
              required
              disabled={busy}
            />
          </div>
          <Button type="submit" disabled={busy || !name.trim()}>
            {t("spaces.create")}
          </Button>
        </form>
      )}
      <p className="text-xs text-muted-foreground">
        {formatTranslation(locale, "spaces.teamLimitsDescription", {
          free: String(ORGANIZATION_LIMITS.free),
          pro: String(ORGANIZATION_LIMITS.pro),
          max: String(ORGANIZATION_LIMITS.max),
        })}
      </p>
    </section>
  );
}
