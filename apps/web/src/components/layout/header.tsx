import { Button, ButtonLink } from "@/components/ui/button";
import { LanguageToggle } from "@/components/language-toggle";
import { LogoMark } from "@/components/logo-mark";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ThemeToggle } from "@/components/theme-toggle";
import { useI18n } from "@/lib/i18n";
import { Mail, Menu } from "lucide-react";
import { useUiStore } from "@/stores/ui";
import { Link } from "react-router";
import { NotificationBell } from "@/components/notification-bell";
import { SyncStatusIndicator } from "@/components/sync-status-indicator";
import { SpaceSwitcher } from "./space-switcher";
import { useSpaces } from "@/hooks/use-spaces";

export function Header() {
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const { t } = useI18n();
  const { data: spaces } = useSpaces();
  const invitationCount = spaces?.invitations.length ?? 0;

  return (
    <header
      className="flex h-12 items-center justify-between border-b border-border bg-background px-4"
      style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
    >
      <div
        className="flex items-center gap-3"
        style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
      >
        <Tooltip>
          <TooltipTrigger
            render={
              <Button variant="ghost" size="icon" onClick={toggleSidebar} />
            }
          >
            <Menu className="size-5" />
          </TooltipTrigger>
          <TooltipContent>{t("header.toggleSidebar")}</TooltipContent>
        </Tooltip>
        <Link
          to="/inbox"
          className="flex items-center gap-2 transition-opacity hover:opacity-80"
        >
          <LogoMark label={t("login.logoAlt")} className="size-6" />
          <span className="text-sm font-medium tracking-tight text-foreground">
            {t("brand.displayName")}
          </span>
        </Link>
        <SpaceSwitcher />
        {invitationCount > 0 ? (
          <ButtonLink
            variant="ghost"
            size="sm"
            render={<Link to="/settings/spaces#invitations" />}
          >
            <Mail className="size-4" />
            {t("spaces.invitations")}
            <span className="rounded-full bg-primary px-1.5 text-xs text-primary-foreground">
              {invitationCount}
            </span>
          </ButtonLink>
        ) : null}
      </div>
      <div
        className="flex items-center gap-2"
        style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
      >
        <SyncStatusIndicator />
        <div className="flex items-center gap-1">
          <LanguageToggle className="rounded-full" />
          <ThemeToggle className="rounded-full" />
        </div>
        <NotificationBell />
      </div>
    </header>
  );
}
