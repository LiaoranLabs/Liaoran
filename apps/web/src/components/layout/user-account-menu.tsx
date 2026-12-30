import { Link } from "react-router";
import type { BillingPlan } from "@liaoran/shared";
import {
  Box,
  ChevronRight,
  CreditCard,
  LayoutGrid,
  LogOut,
  Mail,
  PlugZap,
  Sparkles,
  User,
  Building2,
} from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useBillingUsage } from "@/hooks/use-billing-usage";
import { useCurrentSpace, useSpaces } from "@/hooks/use-spaces";
import { clearAccessSession } from "@/lib/access-session";
import { signOut } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { resetPostHog } from "@/lib/posthog";
import { useProtectedSession } from "@/lib/session-context";
import { clearOfflineState } from "@/offline/runtime";
import { cn } from "@/lib/utils";
import { runSignOutFlow } from "./sign-out-flow";

const PLAN_LABELS: Record<BillingPlan, string> = {
  free: "Free Plan",
  pro: "Pro Plan",
  max: "Max Plan",
};

async function handleSignOut() {
  await runSignOutFlow({
    signOut,
    resetPostHog,
    clearAccessSession,
    clearOfflineState,
    redirect: () => window.location.assign("/login"),
  });
}

export function UserAccountMenu() {
  const session = useProtectedSession();
  const billingUsage = useBillingUsage();
  const { space, isOrganization } = useCurrentSpace();
  const { data: spaces } = useSpaces();
  const { t } = useI18n();
  const displayName = session.user.name?.trim() || t("brand.displayName");
  const initial = displayName[0]?.toUpperCase();
  const plan = billingUsage.data?.entitlement.plan;
  const planLabel = plan ? PLAN_LABELS[plan] : "Plan";
  const imageUrl = session.user.image ?? undefined;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            className="flex w-full min-w-0 items-center gap-3 rounded-xl px-2 py-2 text-left text-sm transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 data-[popup-open]:bg-accent/50"
            aria-label={displayName}
          />
        }
      >
        <Avatar className="size-8.5">
          {imageUrl ? <AvatarImage src={imageUrl} alt={displayName} /> : null}
          <AvatarFallback className="bg-accent text-xs text-accent-foreground">
            {initial ?? <User className="size-3" />}
          </AvatarFallback>
        </Avatar>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-foreground">
            {displayName}
          </span>
          <span className="block truncate text-xs leading-4 text-muted-foreground">
            {isOrganization ? `${space?.name} · ${planLabel}` : planLabel}
          </span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        sideOffset={8}
        className="w-56"
      >
        <DropdownMenuItem
          render={<Link to="/settings/profile" />}
          className="gap-2 px-2 py-2"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Avatar size="sm">
              {imageUrl ? (
                <AvatarImage src={imageUrl} alt={displayName} />
              ) : null}
              <AvatarFallback className="text-xs">
                {initial ?? <User className="size-3" />}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-foreground">
                {displayName}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {isOrganization ? `${space?.name} · ${planLabel}` : planLabel}
              </p>
            </div>
          </div>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem render={<Link to="/settings/spaces" />}>
          <Building2 className="size-4" />
          {t("spaces.title")}
        </DropdownMenuItem>
        {spaces?.invitations.length ? (
          <DropdownMenuItem render={<Link to="/settings/spaces#invitations" />}>
            <Mail className="size-4" />
            {t("spaces.invitations")}
            <span className="ml-auto rounded-full bg-primary px-1.5 text-xs text-primary-foreground">
              {spaces.invitations.length}
            </span>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem render={<Link to="/settings/billing" />}>
          <CreditCard
            className={cn("size-4", plan === "free" && "text-primary")}
          />
          {plan === "free"
            ? t("billing.upgrade.title")
            : t("settings.billing.open")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {space?.kind === "personal" && (
          <DropdownMenuItem render={<Link to="/settings/apps" />}>
            <LayoutGrid className="size-4" />
            {t("settings.apps")}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem render={<Link to="/settings/mcp" />}>
          <PlugZap className="size-4" />
          {t("settings.mcp")}
        </DropdownMenuItem>
        <DropdownMenuItem render={<Link to="/settings/skills" />}>
          <Sparkles className="size-4" />
          {t("settings.skills")}
        </DropdownMenuItem>
        <DropdownMenuItem render={<Link to="/settings/sandbox" />}>
          <Box className="size-4" />
          {t("settings.sandboxes")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onClick={() => void handleSignOut()}
        >
          <LogOut className="size-4" />
          {t("header.signOut")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
