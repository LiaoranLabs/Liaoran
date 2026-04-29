import { AgentsCard } from "@/components/settings/agents-card";
import { ProvidersCard } from "@/components/settings/providers-card";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useSettings, useUpdateSettings } from "@/hooks/use-settings";
import { useI18n } from "@/lib/i18n";
import { AlertTriangle, ArrowLeft, Settings2, ShieldAlert } from "lucide-react";
import { Link } from "react-router";

function SettingsLoading() {
  return (
    <div className="space-y-6 p-6">
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-48 w-full" />
    </div>
  );
}

function DangerSwitch({
  checked,
  disabled,
  onCheckedChange,
}: {
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={[
        "relative inline-flex h-7 w-12 shrink-0 rounded-full border transition-colors",
        checked
          ? "border-destructive/70 bg-destructive"
          : "border-emerald-500/40 bg-emerald-500/90",
        disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
      ].join(" ")}
    >
      <span
        className={[
          "absolute top-0.5 h-[22px] w-[22px] rounded-full bg-white shadow-sm transition-transform",
          checked ? "translate-x-6" : "translate-x-0.5",
        ].join(" ")}
      />
    </button>
  );
}

export default function SettingsPage() {
  const { t } = useI18n();
  const { data: settings, isLoading } = useSettings();
  const updateSettings = useUpdateSettings();

  if (isLoading || !settings) return <SettingsLoading />;

  const sandboxDisabled = !settings.sandboxEnabled;

  async function handleSandboxDisabledChange(nextDisabled: boolean) {
    if (
      nextDisabled &&
      !window.confirm(t("settings.disableSandboxConfirm"))
    ) {
      return;
    }

    await updateSettings.mutateAsync({ sandboxEnabled: !nextDisabled });
  }

  return (
    <div className="space-y-6 p-6">
      <div className="space-y-2">
        <Link
          to="/projects"
          className="inline-flex items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          {t("settings.backToProjects")}
        </Link>
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Settings2 className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{t("settings.title")}</h1>
            <p className="text-sm text-muted-foreground">{t("settings.subtitle")}</p>
          </div>
        </div>
      </div>

      <ProvidersCard />
      <AgentsCard />

      <Card className={sandboxDisabled ? "border-destructive/40 bg-destructive/5" : undefined}>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldAlert className={sandboxDisabled ? "h-5 w-5 text-destructive" : "h-5 w-5 text-primary"} />
            {t("settings.sandbox")}
          </CardTitle>
          <CardDescription>{t("settings.sandboxDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div
            className={[
              "rounded-lg border p-4",
              sandboxDisabled
                ? "border-destructive/40 bg-destructive/10 text-destructive"
                : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
            ].join(" ")}
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="space-y-1">
                <p className="text-sm font-medium">
                  {sandboxDisabled
                    ? t("settings.sandboxStatusDisabled")
                    : t("settings.sandboxStatusEnabled")}
                </p>
                <p className="text-sm opacity-90">
                  {sandboxDisabled
                    ? t("settings.sandboxStatusDisabledHelp")
                    : t("settings.sandboxStatusEnabledHelp")}
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-4 rounded-lg border border-border p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <p className="text-sm font-medium">{t("settings.disableSandbox")}</p>
              <p className="text-sm text-muted-foreground">{t("settings.disableSandboxHelp")}</p>
            </div>
            <div className="flex items-center gap-3">
              {updateSettings.isPending && (
                <span className="text-xs text-muted-foreground">{t("settings.saving")}</span>
              )}
              <DangerSwitch
                checked={sandboxDisabled}
                disabled={updateSettings.isPending}
                onCheckedChange={handleSandboxDisabledChange}
              />
            </div>
          </div>

          <div className="flex justify-end">
            <Button variant="outline" asChild>
              <Link to="/projects">{t("settings.backToProjects")}</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
