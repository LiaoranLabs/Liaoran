import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { signOut, useSession } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { resetPostHog } from "@/lib/posthog";
import { LogOut, Menu, Settings, User } from "lucide-react";
import { useUiStore } from "@/stores/ui";
import { Link } from "react-router";
import { ClarifyBell } from "@/components/clarify-bell";

async function handleSignOut() {
  try {
    await signOut();
    await resetPostHog();
  } finally {
    window.location.assign("/login");
  }
}

export function Header() {
  const { data: session } = useSession();
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const { t } = useI18n();

  return (
    <header
      className="flex h-12 items-center justify-between border-b border-border bg-background px-4"
      style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
    >
      <div className="flex items-center gap-3" style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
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
        <Link to="/inbox" className="flex items-center gap-2 transition-opacity hover:opacity-80">
          <img src="/logo.svg" alt={t("login.logoAlt")} className="size-6" />
          <span className="text-sm font-medium tracking-tight text-foreground">{t("brand.displayName")}</span>
        </Link>
      </div>
      <div className="flex items-center gap-2" style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
        <ClarifyBell />
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="ghost" className="gap-2 px-2" />}
          >
            <Avatar className="size-6">
              <AvatarFallback className="text-xs">
                {session?.user.name?.[0]?.toUpperCase() ?? <User className="size-3" />}
              </AvatarFallback>
            </Avatar>
            <span className="hidden text-sm sm:inline-block">
              {session?.user.name}
            </span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuLabel>
              <p className="text-sm font-medium">{session?.user.name}</p>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem render={<Link to="/settings" />}>
              <Settings className="size-4" />
              {t("header.settings")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => void handleSignOut()}
            >
              <LogOut className="size-4" />
              {t("header.signOut")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
