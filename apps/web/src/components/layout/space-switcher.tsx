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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useCurrentSpace, useSpaces } from "@/hooks/use-spaces";
import { useProtectedSession } from "@/lib/session-context";
import { useI18n } from "@/lib/i18n";
import { switchOfflineSpace } from "@/offline/runtime";

export function SpaceSwitcher() {
  const { user } = useProtectedSession();
  const query = useSpaces();
  const { space } = useCurrentSpace();
  const { t } = useI18n();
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
            className="flex max-w-52 items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={t("spaces.switchSpace")}
          />
        }
      >
        <Icon className="size-4 shrink-0" />
        <span className="max-w-36 truncate">{name}</span>
        <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {(query.data?.spaces ?? []).map((entry) => (
          <DropdownMenuItem
            key={entry.id}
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
        {query.data?.invitations.length ? (
          <DropdownMenuItem render={<Link to="/settings/spaces#invitations" />}>
            <Mail className="size-4" />
            {t("spaces.invitations")}
            <span className="ml-auto rounded-full bg-primary px-1.5 text-xs text-primary-foreground">
              {query.data.invitations.length}
            </span>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem render={<Link to="/settings/spaces" />}>
          <Settings2 className="size-4" />
          {t("spaces.manageSpaces")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
