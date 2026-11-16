import {
  isOrganizationLimitError,
  nextPlanEntry,
  type SpaceSummary,
} from "@liaoran/shared";
import { Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { personalApi } from "@/api/client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSpaces } from "@/hooks/use-spaces";
import { formatApiError } from "@/lib/billing-errors";
import { useI18n } from "@/lib/i18n";
import { useProtectedSession } from "@/lib/session-context";
import { formatTranslation } from "@/locales";
import { switchOfflineSpace } from "@/offline/runtime";

export function OrganizationCreateDialog() {
  const { locale, t } = useI18n();
  const { user } = useProtectedSession();
  const query = useSpaces();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const creation = query.data?.organizationCreation;
  const blocked = creation?.allowed === false;

  async function navigate(spaceId: string, path: string) {
    await switchOfflineSpace(user.id, spaceId, false, path);
    setOpen(false);
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    if (blocked || busy) return;
    setBusy(true);
    try {
      const { organization } = await personalApi.post<{
        organization: SpaceSummary;
      }>("/organizations", { name: name.trim() });
      setName("");
      await navigate(organization.id, "/settings/spaces");
    } catch (error) {
      if (isOrganizationLimitError(error)) await query.refetch();
      else toast.error(formatApiError(error, t("spaces.actionFailed")));
    } finally {
      setBusy(false);
    }
  }

  async function upgrade() {
    if (busy) return;
    setBusy(true);
    try {
      await navigate(user.id, "/settings/billing");
    } catch (error) {
      toast.error(formatApiError(error, t("spaces.switchFailed")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus className="size-4" />
        {t("spaces.create")}
      </Button>
      <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <DialogContent className="sm:max-w-md">
          {creation?.allowed === false ? (
            <>
              <DialogHeader>
                <DialogTitle>{t("spaces.teamLimitReached")}</DialogTitle>
                <DialogDescription>
                  {formatTranslation(locale, "spaces.teamLimitDescription", {
                    count: String(creation.limit),
                  })}
                </DialogDescription>
              </DialogHeader>
              {nextPlanEntry(creation.plan) ? (
                <DialogFooter>
                  <Button disabled={busy} onClick={() => void upgrade()}>
                    {t("spaces.upgradePersonalPlan")}
                  </Button>
                </DialogFooter>
              ) : null}
            </>
          ) : (
            <form
              onSubmit={(event) => void create(event)}
              className="space-y-4"
            >
              <DialogHeader>
                <DialogTitle>{t("spaces.create")}</DialogTitle>
                <DialogDescription>
                  {t("spaces.createDescription")}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-1.5">
                <Label htmlFor="new-organization-name">
                  {t("spaces.name")}
                </Label>
                <Input
                  id="new-organization-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={t("spaces.namePlaceholder")}
                  maxLength={100}
                  required
                  autoFocus
                  disabled={busy}
                />
              </div>
              <DialogFooter>
                <Button type="submit" disabled={busy || !name.trim()}>
                  {t("spaces.create")}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
