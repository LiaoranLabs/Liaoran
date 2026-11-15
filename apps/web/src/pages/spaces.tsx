import { useEffect, useRef } from "react";
import { Building2, UserRound } from "lucide-react";
import { useLocation } from "react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { OrganizationCreateCard } from "@/components/settings/organization-create-card";
import { OrganizationSettings } from "@/components/settings/organization-settings";
import {
  useAcceptSpaceInvitation,
  useCurrentSpace,
  useSpaces,
} from "@/hooks/use-spaces";
import { useI18n } from "@/lib/i18n";
import { useProtectedSession } from "@/lib/session-context";
import { switchOfflineSpace } from "@/offline/runtime";

export default function SpacesPage() {
  const { t } = useI18n();
  const { user } = useProtectedSession();
  const query = useSpaces();
  const { space } = useCurrentSpace();
  const acceptance = useAcceptSpaceInvitation();
  const invitationsRef = useRef<HTMLElement>(null);
  const { hash } = useLocation();

  useEffect(() => {
    if (hash === "#invitations")
      invitationsRef.current?.scrollIntoView({ block: "start" });
  }, [hash]);

  async function accept(id: string) {
    try {
      await acceptance.mutateAsync(id);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("spaces.actionFailed"),
      );
    }
  }

  async function switchSpace(id: string) {
    try {
      await switchOfflineSpace(user.id, id, false, "/settings/spaces");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("spaces.switchFailed"),
      );
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold">{t("spaces.manageSpaces")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("spaces.personalDescription")}
        </p>
      </header>
      <section
        id="invitations"
        ref={invitationsRef}
        className="scroll-mt-6 space-y-3 rounded-xl border border-border bg-card p-5"
      >
        <h2 className="font-medium">{t("spaces.invitations")}</h2>
        {query.isPending ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t("spaces.loading")}
          </p>
        ) : query.isError ? (
          <div role="alert" className="space-y-2">
            <p>{t("spaces.loadFailed")}</p>
            <Button variant="outline" onClick={() => void query.refetch()}>
              {t("spaces.retry")}
            </Button>
          </div>
        ) : query.data?.invitations.length ? (
          query.data.invitations.map((invitation) => (
            <div
              key={invitation.id}
              className="flex items-center gap-3 rounded-lg bg-muted/50 p-3"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {invitation.organizationName}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t(`spaces.${invitation.role}`)} · {t("spaces.pending")}
                </p>
              </div>
              <Button
                size="sm"
                disabled={acceptance.isPending}
                onClick={() => void accept(invitation.id)}
              >
                {t("spaces.accept")}
              </Button>
            </div>
          ))
        ) : (
          <p className="text-sm text-muted-foreground">
            {t("spaces.noInvitations")}
          </p>
        )}
      </section>
      <section className="rounded-xl border border-border bg-card p-5">
        <h2 className="mb-3 font-medium">{t("spaces.title")}</h2>
        {query.isError ? <p role="alert">{t("spaces.loadFailed")}</p> : null}
        <ul className="space-y-2">
          {query.data?.spaces.map((entry) => (
            <li
              key={entry.id}
              className="flex items-center gap-3 rounded-lg border border-border p-3"
            >
              {entry.kind === "organization" ? (
                <Building2 className="size-4 shrink-0" />
              ) : (
                <UserRound className="size-4 shrink-0" />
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
              {entry.id === space?.id ? (
                <span className="text-xs text-muted-foreground">
                  {t("spaces.active")}
                </span>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={acceptance.isPending}
                  onClick={() => void switchSpace(entry.id)}
                >
                  {t("spaces.switchSpace")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      </section>
      {space?.kind === "organization" ? (
        <OrganizationSettings key={space.id} space={space} />
      ) : null}
      <OrganizationCreateCard />
    </div>
  );
}
