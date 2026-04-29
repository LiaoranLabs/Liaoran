import { CheckCircle2, Plug } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  useProviderSettings,
  useProviders,
  useSetProviderSetting,
  type ProviderInfo,
} from "@/hooks/use-providers";
import { useI18n } from "@/lib/i18n";

export function ProvidersCard() {
  const { t } = useI18n();
  const { data: providers = [], isLoading } = useProviders();

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Plug className="h-5 w-5 text-primary" />
          {t("settings.providers")}
        </CardTitle>
        <CardDescription>{t("settings.providersDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading ? (
          <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
        ) : (
          providers.map((p) => <ProviderRow key={p.name} provider={p} />)
        )}
      </CardContent>
    </Card>
  );
}

function ProviderRow({ provider }: { provider: ProviderInfo }) {
  const { t } = useI18n();
  const { data: settings = {} } = useProviderSettings();
  const setSetting = useSetProviderSetting();
  const masked = settings[provider.name];

  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [error, setError] = useState<string | null>(null);

  function save() {
    setError(null);
    const body: { apiKey?: string; baseUrl?: string } =
      provider.auth === "api-key" ? { apiKey } : provider.auth === "base-url" ? { baseUrl } : {};
    setSetting.mutate(
      { provider: provider.name, ...body },
      {
        onSuccess: (res) => {
          if (!res.ok) setError(res.error ?? t("settings.provider.saveFailed"));
          else {
            setApiKey("");
            setBaseUrl("");
          }
        },
        onError: (err) => setError(err instanceof Error ? err.message : String(err)),
      },
    );
  }

  return (
    <div className="rounded-md border border-border px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium">{provider.label}</span>
            {provider.configured && (
              <span className="inline-flex items-center gap-1 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-400">
                <CheckCircle2 className="h-3 w-3" />
                {t("settings.provider.configured")}
              </span>
            )}
          </div>
          <div className="mt-0.5 text-[11px] text-muted-foreground">
            {provider.auth === "api-key" && masked?.maskedKey
              ? `${t("settings.provider.apiKey")}: ${masked.maskedKey}`
              : provider.auth === "base-url" && masked?.baseUrl
                ? `${t("settings.provider.baseUrl")}: ${masked.baseUrl}`
                : provider.auth === "oauth"
                  ? t("settings.provider.oauthHint")
                  : provider.auth === "none"
                    ? t("settings.provider.noAuth")
                    : t("settings.provider.notConfigured")}
          </div>
        </div>
      </div>

      {provider.auth === "api-key" && (
        <div className="mt-3 flex items-end gap-2">
          <div className="flex-1">
            <label className="mb-1 block text-xs font-medium text-muted-foreground">
              {provider.keyLabel ?? t("settings.provider.apiKey")}
            </label>
            <Input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={provider.keyPlaceholder ?? "sk-…"}
              className="h-8 text-sm"
            />
          </div>
          <Button size="sm" onClick={save} disabled={!apiKey || setSetting.isPending}>
            {setSetting.isPending ? t("common.saving") : t("common.save")}
          </Button>
        </div>
      )}

      {provider.auth === "base-url" && (
        <div className="mt-3 flex items-end gap-2">
          <div className="flex-1">
            <label className="mb-1 block text-xs font-medium text-muted-foreground">
              {t("settings.provider.baseUrl")}
            </label>
            <Input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="http://localhost:11434"
              className="h-8 text-sm"
            />
          </div>
          <Button size="sm" onClick={save} disabled={setSetting.isPending}>
            {setSetting.isPending ? t("common.saving") : t("common.save")}
          </Button>
        </div>
      )}

      {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
    </div>
  );
}
