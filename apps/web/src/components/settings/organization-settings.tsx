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
import { Button, ButtonLink } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatApiError } from "@/lib/billing-errors";
import { useI18n } from "@/lib/i18n";
import { useProtectedSession } from "@/lib/session-context";
import { switchOfflineSpace } from "@/offline/runtime";
import { OrganizationMembers } from "./organization-members";

export function OrganizationSettings({ space }: { space: SpaceSummary }) {
  const { t } = useI18n();
  const { user } = useProtectedSession();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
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
          : formatApiError(error, t("spaces.actionFailed")),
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
      toast.error(formatApiError(error, t("spaces.actionFailed")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-6">
      <header className="space-y-1">
        <h2 className="text-lg font-semibold">{space.name}</h2>
        <p className="text-sm text-muted-foreground">
          {t("spaces.sharedDescription")}
        </p>
      </header>

      <Card>
        <CardContent>
          {query.isLoading ? (
            <p role="status" className="text-muted-foreground">
              {t("common.loading")}
            </p>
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
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("spaces.organizationSettings")}</CardTitle>
          <CardDescription>{t("spaces.independentBilling")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {space.role === "owner" ? (
            <OrganizationNameForm
              key={space.name}
              initialName={space.name}
              busy={busy}
              onSave={(name) =>
                void action(() => personalApi.patch(base, { name }))
              }
            />
          ) : null}
          <ButtonLink
            variant="outline"
            render={<Link to="/settings/billing" />}
          >
            {t("profile.openBilling")}
          </ButtonLink>
        </CardContent>
      </Card>

      <Card className="border-destructive/30">
        <CardHeader>
          <CardTitle className="text-destructive">
            {t("spaces.dangerZone")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-4">
            <div className="min-w-0">
              <p className="text-sm font-medium">
                {t(space.role === "owner" ? "spaces.delete" : "spaces.leave")}
              </p>
              <p className="text-xs text-muted-foreground">
                {t(
                  space.role === "owner"
                    ? "spaces.deleteDescription"
                    : "spaces.leaveDescription",
                )}
              </p>
            </div>
            <Button
              variant="destructive"
              size="sm"
              disabled={busy}
              onClick={() => void leaveOrDelete()}
            >
              {t(space.role === "owner" ? "spaces.delete" : "spaces.leave")}
            </Button>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}

function OrganizationNameForm({
  initialName,
  busy,
  onSave,
}: {
  initialName: string;
  busy: boolean;
  onSave: (name: string) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(initialName);
  const trimmed = name.trim();
  return (
    <form
      className="flex items-end gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(trimmed);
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
        disabled={busy || !trimmed || trimmed === initialName}
      >
        {t("spaces.save")}
      </Button>
    </form>
  );
}
