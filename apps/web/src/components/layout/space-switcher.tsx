import {
  Building2,
  Check,
  ChevronDown,
  Mail,
  Settings2,
  UserRound,
} from "lucide-react";
import { Link } from "react-router";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  useAcceptSpaceInvitation,
  useCurrentSpace,
  useSpaces,
} from "@/hooks/use-spaces";
import { useProtectedSession } from "@/lib/session-context";
import { useI18n } from "@/lib/i18n";
import { formatTranslation } from "@/locales";
import { switchOfflineSpace } from "@/offline/runtime";

export function SpaceSwitcher() {
  const { user } = useProtectedSession();
  const query = useSpaces();
  const { space } = useCurrentSpace();
  const { accept, isPending } = useAcceptSpaceInvitation();
  const { locale, t } = useI18n();
  const invitations = query.data?.invitations ?? [];
  const invitation = invitations.at(0);
  const invitationCount = invitations.length;
  const Icon = space?.kind === "organization" ? Building2 : UserRound;
  const name =
    space?.kind === "organization" ? space.name : t("spaces.personal");

  async function selectSpace(id: string) {
    if (id === space?.id) return;
    try {
      await switchOfflineSpace(user.id, id);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("spaces.switchFailed"),
      );
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            className="flex min-w-0 max-w-52 items-center gap-1 rounded-md px-1 py-1.5 text-sm text-foreground sm:gap-2 sm:rounded-l-none sm:border-l sm:border-hairline sm:pr-2 sm:pl-4 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={
              invitationCount > 0
                ? `${t("spaces.switchSpace")} · ${t("spaces.pendingInvitations")} (${invitationCount})`
                : t("spaces.switchSpace")
            }
          />
        }
      >
        <Icon className="size-4 shrink-0" />
        <span className="min-w-0 max-w-36 truncate">{name}</span>
        {invitationCount > 0 ? (
          <Badge aria-hidden="true" className="min-w-5 px-1.5">
            {invitationCount}
          </Badge>
        ) : null}
        <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {invitation ? (
          <>
            <DropdownMenuItem
              className="items-start gap-2 bg-primary/10 py-2"
              disabled={isPending}
              onClick={() => accept(invitation.id)}
            >
              <Mail className="mt-0.5 size-4 text-primary" />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-primary">
                  {t("spaces.accept")}
                </span>
                <span className="block break-words text-xs">
                  {formatTranslation(locale, "spaces.invitedTo", {
                    organization: invitation.organizationName,
                  })}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {t(`spaces.${invitation.role}`)}
                </span>
              </span>
            </DropdownMenuItem>
            {invitationCount > 1 ? (
              <DropdownMenuItem
                render={<Link to="/settings/spaces#invitations" />}
              >
                {t("spaces.viewAllInvitations")}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuSeparator />
          </>
        ) : null}
        {(query.data?.spaces ?? []).map((entry) => (
          <DropdownMenuItem
            key={entry.id}
            disabled={isPending}
            onClick={() => void selectSpace(entry.id)}
          >
            {entry.kind === "organization" ? (
              <Building2 className="size-4" />
            ) : (
              <UserRound className="size-4" />
            )}
            <span className="min-w-0 flex-1 truncate">
              {entry.kind === "personal" ? t("spaces.personal") : entry.name}
            </span>
            {entry.id === space?.id ? <Check className="size-4" /> : null}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem render={<Link to="/settings/spaces" />}>
          <Settings2 className="size-4" />
          {t("spaces.manageSpaces")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
