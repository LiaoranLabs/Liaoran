import {
  createBillingFormatters,
  DEFAULT_LEGAL_CONFIG,
  formatPlanIncludes,
  hasIncludedCredits,
  isInternalAuthEmail,
  legalDocumentPath,
  LIAORAN_COMMUNITY_LINKS,
  type BillingPlan,
  type BillingUsageResponse,
} from "@liaoran/shared";
import {
  CreditCard,
  Database,
  Download,
  ExternalLink,
  FileText,
  Fingerprint,
  LifeBuoy,
  Languages,
  Mail,
  Palette,
  RefreshCw,
  Shield,
  Trash2,
  User,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import {
  DiscordBrandIcon,
  XBrandIcon,
} from "@/components/community-brand-icons";
import { LanguageToggle } from "@/components/language-toggle";
import { ThemeToggle } from "@/components/theme-toggle";
import { ProfileNameField } from "@/components/settings/profile-name-field";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { CreditsMeter } from "@/components/billing/credits-card";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useBillingUsage } from "@/hooks/use-billing-usage";
import { useCurrentSpace } from "@/hooks/use-spaces";
import { APP_VERSION, CLOUD_DISPLAY_NAME } from "@/lib/app-metadata";
import { useI18n } from "@/lib/i18n";
import { useProtectedSession } from "@/lib/session-context";
import {
  exportOfflineSqlite,
  resetOfflineCacheForReload,
  switchOfflineSpace,
} from "@/offline/runtime";

const PLAN_LABELS: Record<BillingPlan, string> = {
  free: "Free Plan",
  pro: "Pro Plan",
  max: "Max Plan",
};

export default function ProfilePage() {
  const session = useProtectedSession();
  const billingUsage = useBillingUsage({ personal: true });
  const { t, locale } = useI18n();
  const [isResyncing, setIsResyncing] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const user = session.user;

  const displayName = user.name?.trim() || t("brand.displayName");
  const displayEmail = isInternalAuthEmail(user.email)
    ? t("profile.emailNotShared")
    : user.email || t("profile.notAvailable");
  const initial = displayName[0]?.toUpperCase();
  const imageUrl = user.image ?? undefined;
  const plan = billingUsage.data?.entitlement.plan;
  const planLabel = plan
    ? PLAN_LABELS[plan]
    : billingUsage.isLoading
      ? t("common.loading")
      : t("billing.currentPlan");

  async function handleResync() {
    if (!window.confirm(t("settings.sync.resyncConfirm"))) return;
    setIsResyncing(true);
    try {
      await resetOfflineCacheForReload(user.id);
      window.location.reload();
    } catch {
      setIsResyncing(false);
      toast.error(t("settings.sync.resyncFailed"));
    }
  }

  async function handleExportSqlite() {
    setIsExporting(true);
    try {
      const { bytes, filename, mimeType } = await exportOfflineSqlite();
      const blob = new Blob([bytes], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      toast.success(t("settings.sync.exportSuccess"));
    } catch {
      toast.error(t("settings.sync.exportFailed"));
    } finally {
      setIsExporting(false);
    }
  }

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <Avatar size="lg" className="size-14">
            {imageUrl ? <AvatarImage src={imageUrl} alt={displayName} /> : null}
            <AvatarFallback className="text-base">
              {initial ?? <User className="size-5" />}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-semibold tracking-tight">
              {displayName}
            </h1>
            <p className="truncate text-sm text-muted-foreground">
              {displayEmail}
            </p>
          </div>
        </div>
        <Badge variant="secondary" className="h-6 px-2.5">
          {planLabel}
        </Badge>
      </div>

      <Card className="w-full">
        <CardHeader>
          <CardTitle>{t("profile.title")}</CardTitle>
          <CardDescription>{t("profile.description")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <ProfileNameField key={user.id} />
          <ProfileField
            icon={<Mail className="size-4" />}
            label={t("profile.email")}
            value={displayEmail}
          />
          <ProfileField
            icon={<Fingerprint className="size-4" />}
            label={t("profile.userId")}
            value={user.id}
          />
        </CardContent>
      </Card>

      <PersonalBillingCard usage={billingUsage.data} planLabel={planLabel} />

      <Card className="w-full">
        <CardHeader>
          <CardTitle>{t("settings.appearance")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <ProfileSettingRow
            icon={<Palette className="size-4" />}
            label={t("settings.theme")}
          >
            <ThemeToggle
              align="end"
              showLabel
              triggerSize="sm"
              triggerVariant="outline"
              className="min-w-32 justify-start"
            />
          </ProfileSettingRow>
          <ProfileSettingRow
            icon={<Languages className="size-4" />}
            label={t("settings.language")}
          >
            <LanguageToggle
              align="end"
              showLabel
              triggerSize="sm"
              triggerVariant="outline"
              className="min-w-32 justify-start"
            />
          </ProfileSettingRow>
        </CardContent>
      </Card>

      <Card className="w-full">
        <CardHeader>
          <CardTitle>{t("settings.sync.title")}</CardTitle>
          <CardDescription>{t("settings.sync.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <ProfileSettingRow
            icon={<Database className="size-4" />}
            label={t("settings.sync.localData")}
          >
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleExportSqlite()}
                disabled={isExporting}
              >
                <Download className="size-4" />
                {isExporting
                  ? t("settings.sync.exporting")
                  : t("settings.sync.export")}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleResync()}
                disabled={isResyncing}
              >
                <RefreshCw
                  className={`size-4 ${isResyncing ? "animate-spin" : ""}`}
                />
                {isResyncing
                  ? t("settings.sync.resyncing")
                  : t("settings.sync.resync")}
              </Button>
            </div>
          </ProfileSettingRow>
        </CardContent>
      </Card>

      <Card className="w-full">
        <CardHeader>
          <CardTitle>{t("privacy.title")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex flex-wrap gap-3">
            <ExternalLinkButton
              href={legalDocumentPath("privacy", locale)}
              icon={<Shield className="size-4" />}
              label={t("privacy.policy")}
            />
            <ExternalLinkButton
              href={legalDocumentPath("terms", locale)}
              icon={<FileText className="size-4" />}
              label={t("privacy.terms")}
            />
            <ExternalLinkButton
              href={`mailto:${DEFAULT_LEGAL_CONFIG.supportEmail}`}
              icon={<LifeBuoy className="size-4" />}
              label={t("privacy.contact")}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-4 border-t pt-5">
            <div className="min-w-0 max-w-md space-y-1">
              <p className="text-sm font-medium text-foreground">
                {t("account.delete.title")}
              </p>
              <p className="text-xs leading-5 text-muted-foreground">
                {t("account.delete.body")} {t("account.delete.subscription")}
              </p>
            </div>
            <ButtonLink
              href={legalDocumentPath("delete-account", locale)}
              aria-label={t("account.delete.title")}
              variant="destructive"
            >
              <Trash2 className="size-4" />
              {t("account.delete.title")}
            </ButtonLink>
          </div>
        </CardContent>
      </Card>

      <Card className="w-full">
        <CardHeader>
          <CardTitle>{t("settings.community")}</CardTitle>
          <CardDescription>
            {t("settings.communityDescription")}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          <ExternalLinkButton
            href={LIAORAN_COMMUNITY_LINKS.x}
            icon={<XBrandIcon className="size-4" />}
            label={t("settings.community.x")}
          />
          <ExternalLinkButton
            href={LIAORAN_COMMUNITY_LINKS.discord}
            icon={<DiscordBrandIcon className="size-4" />}
            label={t("settings.community.discord")}
          />
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <p className="max-w-full truncate text-right text-[11px] text-muted-foreground/60">
          {t("settings.mobile.cloud")}: {CLOUD_DISPLAY_NAME} ·{" "}
          {t("settings.mobile.version")}: {APP_VERSION}
        </p>
      </div>
    </div>
  );
}

function ProfileField({
  icon,
  label,
  value,
}: {
  icon: ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-start gap-3">
      <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        {icon}
      </div>
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className="break-words text-sm font-medium text-foreground">
          {value}
        </p>
      </div>
    </div>
  );
}

function ProfileSettingRow({
  children,
  icon,
  label,
}: {
  children: ReactNode;
  icon: ReactNode;
  label: string;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          {icon}
        </div>
        <p className="text-sm font-medium text-foreground">{label}</p>
      </div>
      {children}
    </div>
  );
}

function PersonalBillingCard({
  usage,
  planLabel,
}: {
  usage?: BillingUsageResponse;
  planLabel: string;
}) {
  const { t, locale } = useI18n();
  const { user } = useProtectedSession();
  const { isOrganization } = useCurrentSpace();
  const openBilling = (
    <>
      <CreditCard className="size-4" />
      {t("profile.openBilling")}
    </>
  );
  return (
    <Card className="w-full">
      <CardHeader>
        <CardTitle>{t("profile.planAndCredits")}</CardTitle>
        <CardDescription>
          {usage && hasIncludedCredits(usage)
            ? `${planLabel} · ${formatPlanIncludes(
                t("billing.planIncludes"),
                usage,
                createBillingFormatters(locale),
              )}`
            : planLabel}
        </CardDescription>
        <CardAction>
          {isOrganization ? (
            <Button
              variant="outline"
              onClick={() => {
                void switchOfflineSpace(
                  user.id,
                  user.id,
                  false,
                  "/settings/billing",
                ).catch((error) =>
                  toast.error(
                    error instanceof Error
                      ? error.message
                      : t("spaces.switchFailed"),
                  ),
                );
              }}
            >
              {openBilling}
            </Button>
          ) : (
            <ButtonLink
              variant="outline"
              render={<Link to="/settings/billing" />}
            >
              {openBilling}
            </ButtonLink>
          )}
        </CardAction>
      </CardHeader>
      {usage ? (
        <CardContent>
          <CreditsMeter usage={usage} />
        </CardContent>
      ) : null}
    </Card>
  );
}

function ExternalLinkButton({
  href,
  icon,
  label,
}: {
  href: string;
  icon: ReactNode;
  label: string;
}) {
  return (
    <ButtonLink
      href={href}
      target="_blank"
      rel="noreferrer"
      aria-label={label}
      variant="outline"
    >
      {icon}
      <span>{label}</span>
      <ExternalLink className="size-3.5 text-muted-foreground" />
    </ButtonLink>
  );
}
