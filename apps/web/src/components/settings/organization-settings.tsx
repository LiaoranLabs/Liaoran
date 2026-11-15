import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import {
  isOrganizationLimitError,
  type OrganizationDetail,
  type SpaceSummary,
} from "@liaoran/shared";
import { personalApi } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useI18n } from "@/lib/i18n";
import { useProtectedSession } from "@/lib/session-context";
import { switchOfflineSpace } from "@/offline/runtime";
import { OrganizationMembers } from "./organization-members";

export function OrganizationSettings({ space }: { space: SpaceSummary }) {
  const { t } = useI18n();
  const { user } = useProtectedSession();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState(space.name);
  const base = `/organizations/${encodeURIComponent(space.id)}`;
  const query = useQuery({
    queryKey: ["organization", space.id],
    queryFn: ({ signal }) => personalApi.get<OrganizationDetail>(base, signal),
    refetchInterval: 30_000,
  });

  async function action(run: () => Promise<unknown>, message?: string) {
    setBusy(true);
    try {
      await run();
      await Promise.all([
        query.refetch(),
        queryClient.invalidateQueries({ queryKey: ["spaces", user.id] }),
      ]);
      if (message) toast.success(message);
    } catch (error) {
      toast.error(
        isOrganizationLimitError(error)
          ? t("spaces.teamTransferLimit")
          : error instanceof Error
            ? error.message
            : t("spaces.actionFailed"),
      );
    } finally {
      setBusy(false);
    }
  }

  async function leaveOrDelete() {
    const owner = space.role === "owner";
    if (
      !window.confirm(t(owner ? "spaces.deleteConfirm" : "spaces.leaveConfirm"))
    )
      return;
    setBusy(true);
    try {
      if (owner) await personalApi.delete(base);
      else await personalApi.post(`${base}/leave`);
      await switchOfflineSpace(user.id, user.id, true);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("spaces.actionFailed"),
      );
      setBusy(false);
    }
  }

  return (
    <section className="space-y-6 rounded-xl border border-border bg-card p-5">
      <div>
        <h2 className="text-lg font-medium">{space.name}</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("spaces.sharedDescription")}
        </p>
      </div>
      {space.role === "owner" ? (
        <form
          className="flex items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void action(() => personalApi.patch(base, { name: name.trim() }));
          }}
        >
          <div className="min-w-0 flex-1 space-y-1.5">
            <Label htmlFor="organization-name">{t("spaces.name")}</Label>
            <Input
              id="organization-name"
              value={name}
              maxLength={100}
              required
              disabled={busy}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <Button
            type="submit"
            disabled={busy || !name.trim() || name.trim() === space.name}
          >
            {t("spaces.save")}
          </Button>
        </form>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/50 p-3">
        <p className="text-sm text-muted-foreground">
          {t("spaces.independentBilling")}
        </p>
        <Button variant="outline" render={<Link to="/settings/billing" />}>
          {t("profile.openBilling")}
        </Button>
      </div>
      {query.isLoading ? (
        <p role="status">{t("common.loading")}</p>
      ) : query.isError ? (
        <div role="alert" className="space-y-2">
          <p>{t("spaces.loadFailed")}</p>
          <Button variant="outline" onClick={() => void query.refetch()}>
            {t("spaces.retry")}
          </Button>
        </div>
      ) : query.data ? (
        <OrganizationMembers
          detail={query.data}
          busy={busy}
          onAction={action}
        />
      ) : null}
      <div className="border-t border-border pt-4">
        <Button
          variant="destructive"
          disabled={busy}
          onClick={() => void leaveOrDelete()}
        >
          {t(space.role === "owner" ? "spaces.delete" : "spaces.leave")}
        </Button>
      </div>
    </section>
  );
}
