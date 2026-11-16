import { useEffect, useRef } from "react";
import { Building2, UserRound } from "lucide-react";
import { useLocation } from "react-router";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { OrganizationCreateDialog } from "@/components/settings/organization-create-dialog";
import { OrganizationSettings } from "@/components/settings/organization-settings";
import {
  useAcceptSpaceInvitation,
  useCurrentSpace,
  useSpaces,
} from "@/hooks/use-spaces";
import { formatApiError } from "@/lib/billing-errors";
import { useI18n } from "@/lib/i18n";
import { formatTranslation } from "@/locales";
import { useProtectedSession } from "@/lib/session-context";
import { switchOfflineSpace } from "@/offline/runtime";

export default function SpacesPage() {
  const { locale, t } = useI18n();
  const { user } = useProtectedSession();
  const query = useSpaces();
  const { space } = useCurrentSpace();
  const acceptance = useAcceptSpaceInvitation();
  const invitationsRef = useRef<HTMLElement>(null);
  const { hash } = useLocation();
  const invitations = query.data?.invitations ?? [];

  useEffect(() => {
    if (hash === "#invitations")
      invitationsRef.current?.scrollIntoView({ block: "start" });
  }, [hash, invitations.length]);

  async function accept(id: string) {
    try {
      await acceptance.mutateAsync(id);
    } catch (error) {
      toast.error(formatApiError(error, t("spaces.actionFailed")));
    }
  }

  async function switchSpace(id: string) {
    try {
      await switchOfflineSpace(user.id, id, false, "/settings/spaces");
    } catch (error) {
      toast.error(formatApiError(error, t("spaces.switchFailed")));
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-8 p-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold">{t("spaces.title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("spaces.personalDescription")}
          </p>
        </div>
        <OrganizationCreateDialog />
      </header>

      {invitations.length ? (
        <section
          id="invitations"
          ref={invitationsRef}
          className="scroll-mt-6 space-y-3"
        >
          <h2 className="text-sm font-medium text-muted-foreground">
            {t("spaces.invitations")}
          </h2>
          <ul className="divide-y divide-border rounded-xl border border-primary/30 bg-primary/5">
            {invitations.map((invitation) => (
              <li key={invitation.id} className="flex items-center gap-3 p-4">
                <Building2 className="size-5 shrink-0 text-primary" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {invitation.organizationName}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t(`spaces.${invitation.role}`)} ·{" "}
                    {formatTranslation(locale, "spaces.expires", {
                      date: new Date(invitation.expiresAt).toLocaleDateString(
                        locale,
                      ),
                    })}
                  </p>
                </div>
                <Button
                  size="sm"
                  disabled={acceptance.isPending}
                  onClick={() => void accept(invitation.id)}
                >
                  {t("spaces.accept")}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="space-y-3">
        <h2 className="text-sm font-medium text-muted-foreground">
          {t("spaces.yourTeams")}
        </h2>
        {query.isPending ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t("spaces.loading")}
          </p>
        ) : query.isError ? (
          <div role="alert" className="space-y-2">
            <p className="text-sm">{t("spaces.loadFailed")}</p>
            <Button variant="outline" onClick={() => void query.refetch()}>
              {t("spaces.retry")}
            </Button>
          </div>
        ) : (
          <ul className="divide-y divide-border rounded-xl border border-border bg-card">
            {query.data.spaces.map((entry) => {
              const current = entry.id === space?.id;
              return (
                <li key={entry.id} className="flex items-center gap-3 p-4">
                  {entry.kind === "organization" ? (
                    <Building2 className="size-5 shrink-0 text-muted-foreground" />
                  ) : (
                    <UserRound className="size-5 shrink-0 text-muted-foreground" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {entry.kind === "personal"
                        ? t("spaces.personal")
                        : entry.name}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t(`spaces.${entry.role}`)}
                    </p>
                  </div>
                  {current ? (
                    <Badge variant="secondary">{t("spaces.active")}</Badge>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={acceptance.isPending}
                      onClick={() => void switchSpace(entry.id)}
                    >
                      {t("spaces.switch")}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {space?.kind === "organization" ? (
        <OrganizationSettings key={space.id} space={space} />
      ) : null}
    </div>
  );
}
