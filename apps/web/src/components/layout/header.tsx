import { Button } from "@/components/ui/button";
import { LanguageToggle } from "@/components/language-toggle";
import { LogoMark } from "@/components/logo-mark";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ThemeToggle } from "@/components/theme-toggle";
import { useI18n } from "@/lib/i18n";
import { Menu } from "lucide-react";
import { useUiStore } from "@/stores/ui";
import { Link } from "react-router";
import { NotificationBell } from "@/components/notification-bell";
import { SyncStatusIndicator } from "@/components/sync-status-indicator";
import { SpaceSwitcher } from "./space-switcher";

export function Header() {
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const { t } = useI18n();

  return (
    <header
      className="flex h-14 shrink-0 items-center justify-between gap-1 border-b border-border bg-card/75 px-2 text-muted-foreground sm:h-[58px] sm:gap-5 sm:pr-7 sm:pl-5"
      style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
    >
      <div
        className="flex min-w-0 items-center gap-1 sm:gap-4"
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
          className="flex shrink-0 items-center gap-2 transition-opacity hover:opacity-80"
        >
          <LogoMark label={t("login.logoAlt")} className="size-6 sm:size-7.5" />
          <span className="text-base font-bold tracking-wide text-foreground sm:text-[19px]">
            {t("brand.displayName")}
          </span>
        </Link>
        <SpaceSwitcher />
      </div>
      <div
        className="flex shrink-0 items-center sm:gap-2"
        style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
      >
        <SyncStatusIndicator />
        <div className="flex items-center sm:gap-2">
          <LanguageToggle className="rounded-full sm:size-9 sm:[&_svg]:size-4.5" />
          <ThemeToggle className="rounded-full sm:size-9 sm:[&_svg]:size-4.5" />
        </div>
        <NotificationBell />
      </div>
    </header>
  );
}
