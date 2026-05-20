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
import { Check, Languages, LogOut, Menu, Settings, User } from "lucide-react";
import { useUiStore } from "@/stores/ui";
import { Link, useLocation } from "react-router";
import { ClarifyBell } from "@/components/clarify-bell";
import { ThemeToggle } from "@/components/theme-toggle";

export function Header() {
  const { data: session } = useSession();
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const { locale, localeLabels, locales, setLocale, t } = useI18n();
  const location = useLocation();

  async function handleSignOut() {
    try {
      await signOut();
      await resetPostHog();
    } finally {
      window.location.assign("/login");
    }
  }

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
            <Menu className="h-5 w-5" />
          </TooltipTrigger>
          <TooltipContent>{t("header.toggleSidebar")}</TooltipContent>
        </Tooltip>
        <Link to="/inbox" className="flex items-center gap-2 transition-opacity hover:opacity-80">
          <img src="/logo.svg" alt="Liaoran logo" className="h-6 w-6" />
          <span className="text-sm font-medium tracking-tight text-foreground">Liaoran</span>
        </Link>
      </div>
      <div className="flex items-center gap-2" style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
        <ClarifyBell />
        <ThemeToggle />
        <Button
          variant={location.pathname === "/settings" ? "secondary" : "ghost"}
          render={<Link to="/settings" />}
        >
          <Settings className="h-4 w-4" />
          <span>{t("header.settings")}</span>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button variant="ghost" className="gap-2 px-2 text-xs font-medium" />
            }
          >
            <Languages className="h-4 w-4" />
            <span>{localeLabels[locale]}</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-40">
            <DropdownMenuLabel>{t("common.language")}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {locales.map((value) => (
              <DropdownMenuItem key={value} onClick={() => setLocale(value)}>
                <span className="flex-1">{localeLabels[value]}</span>
                {locale === value && <Check className="h-4 w-4" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="ghost" className="gap-2 px-2" />}
          >
            <Avatar className="h-6 w-6">
              <AvatarFallback className="text-xs">
                {session?.user.name?.[0]?.toUpperCase() ?? <User className="h-3 w-3" />}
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
            <DropdownMenuItem
              onClick={() => void handleSignOut()}
            >
              <LogOut className="h-4 w-4" />
              {t("header.signOut")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
