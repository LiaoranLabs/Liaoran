import { useState, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useProviders,
  useProviderModels,
  useProviderSettings,
  useUpdateProviderSettings,
  useDeleteProviderSettings,
  useOAuthStatus,
  useTestModel,
  useOAuthLogin,
  useOAuthLogout,
  useOAuthManualCode,
} from "@/hooks/use-agents";
import { openExternal } from "@/lib/desktop";
import { useI18n } from "@/lib/i18n";
import { Check, Loader2, X } from "lucide-react";

interface ProviderInfo {
  name: string;
  label: string;
  configured: boolean;
  auth: string;
  keyLabel?: string;
  keyPlaceholder?: string;
}

function TestModelButton({
  provider,
  model,
  testModel,
  setTestResult,
}: {
  provider: string;
  model: string;
  testModel: ReturnType<typeof useTestModel>;
  testResult: { ok: boolean; response?: string; error?: string } | null;
  setTestResult: (r: { ok: boolean; response?: string; error?: string } | null) => void;
}) {
  const { t } = useI18n();

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="shrink-0"
      disabled={testModel.isPending}
      onClick={async () => {
        setTestResult(null);
        try {
          const result = await testModel.mutateAsync({ provider, model });
          setTestResult(result);
        } catch (err) {
          setTestResult({ ok: false, error: err instanceof Error ? err.message : t("provider.testFailed") });
        }
      }}
    >
      {testModel.isPending ? <Loader2 className="mr-1 size-3 animate-spin" /> : <Check className="mr-1 size-3" />}
      {t("provider.test")}
    </Button>
  );
}

type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high";

interface ProviderModelSelectorProps {
  provider: string;
  onProviderChange: (p: string) => void;
  model: string;
  onModelChange: (m: string) => void;
  thinkingLevel?: ThinkingLevel;
  onThinkingLevelChange?: (level: ThinkingLevel) => void;
}

export function ProviderModelSelector({
  provider,
  onProviderChange,
  model,
  onModelChange,
  thinkingLevel,
  onThinkingLevelChange,
}: ProviderModelSelectorProps) {
  const { locale, t } = useI18n();
  const queryClient = useQueryClient();
  const { data: providers } = useProviders();
  const { data: providerSettings } = useProviderSettings();
  const { data: models, isError } = useProviderModels(provider);
  const updateSettings = useUpdateProviderSettings();
  const deleteSettings = useDeleteProviderSettings();

  // Find current provider info from the API response
  const providerInfo = (providers ?? []).find((p) => p.name === provider) as ProviderInfo | undefined;
  const authType = providerInfo?.auth ?? "none";
  const isOAuth = authType === "oauth";
  const isApiKey = authType === "api-key";
  const isBaseUrl = authType === "base-url";

  // OAuth state
  const { data: oauthStatus, refetch: refetchOAuthStatus } = useOAuthStatus(isOAuth ? provider : "");
  const oauthLogin = useOAuthLogin(provider);
  const oauthLogout = useOAuthLogout(provider);
  const oauthManualCode = useOAuthManualCode(provider);
  const [polling, setPolling] = useState(false);
  const [userCode, setUserCode] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [manualCodeInput, setManualCodeInput] = useState("");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const testModel = useTestModel();
  const [testResult, setTestResult] = useState<{ ok: boolean; response?: string; error?: string } | null>(null);

  // Base URL state (for base-url auth providers)
  const [baseUrlInput, setBaseUrlInput] = useState("");

  // Reset input states when provider changes
  useEffect(() => {
    setApiKeyInput("");
    setTestResult(null);
    setBaseUrlInput("");
    setLoginError(null);
    setManualCodeInput("");
  }, [provider]);

  const currentProviderSettings = providerSettings?.[provider] as { configured?: boolean; maskedKey?: string; baseUrl?: string } | undefined;
  const isApiKeyConfigured = isApiKey && !!currentProviderSettings?.configured;

  // Load existing base URL from settings
  useEffect(() => {
    if (isBaseUrl && currentProviderSettings?.baseUrl) {
      setBaseUrlInput(currentProviderSettings.baseUrl);
    }
  }, [isBaseUrl, currentProviderSettings]);

  // Show all providers — they can all be configured via UI
  const availableProviders = providers ?? [];

  // Poll for OAuth
  useEffect(() => {
    if (!polling) return;
    const interval = setInterval(async () => {
      const result = await refetchOAuthStatus();
      if (result.data?.configured) {
        setPolling(false);
        setLoginError(null);
        queryClient.invalidateQueries({ queryKey: ["ai-providers"] });
      } else if (result.data?.loginError) {
        setPolling(false);
        setLoginError(result.data.loginError);
      }
    }, 2000);
    return () => clearInterval(interval);
  }, [polling, refetchOAuthStatus, queryClient]);

  const handleOAuthLogin = async () => {
    setLoginError(null);
    setManualCodeInput("");
    try {
      const result = await oauthLogin.mutateAsync();
      const { url } = result as { url: string; userCode?: string };
      if ((result as any).userCode) {
        setUserCode((result as any).userCode);
      }
      await openExternal(url);
      setPolling(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`${provider} login failed:`, err);
      setLoginError(msg);
    }
  };

  const handleManualCodeSubmit = async () => {
    const code = manualCodeInput.trim();
    if (!code) return;
    try {
      await oauthManualCode.mutateAsync(code);
      setManualCodeInput("");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setLoginError(msg);
    }
  };

  const handleOAuthLogout = async () => {
    await oauthLogout.mutateAsync();
    onModelChange("");
  };

  const saveApiKey = async () => {
    if (!apiKeyInput.trim()) return;
    try {
      const res = await updateSettings.mutateAsync({ provider, apiKey: apiKeyInput.trim() });
      if (res.ok) {
        setApiKeyInput("");
        setTestResult(null);
      } else {
        setTestResult({ ok: false, error: res.error ?? t("provider.failedToSaveApiKey") });
      }
    } catch (err) {
      setTestResult({ ok: false, error: err instanceof Error ? err.message : t("provider.failedToSaveApiKey") });
    }
  };

  const handleApiKeyDisconnect = async () => {
    await deleteSettings.mutateAsync(provider);
    onModelChange("");
  };

  const saveBaseUrl = async () => {
    try {
      const res = await updateSettings.mutateAsync({
        provider,
        baseUrl: baseUrlInput.trim() || undefined,
      });
      if (!res.ok) {
        setTestResult({ ok: false, error: res.error ?? `${t("provider.failedToConnect")} ${providerInfo?.label ?? provider}` });
      } else {
        setTestResult(null);
      }
    } catch (err) {
      setTestResult({ ok: false, error: err instanceof Error ? err.message : `${t("provider.failedToConnect")} ${providerInfo?.label ?? provider}` });
    }
  };

  const oauthConfigured = oauthStatus?.configured ?? false;

  return (
    <>
      <div className="flex flex-col gap-2">
        <Label>{t("provider.provider")}</Label>
        <Select value={provider} onValueChange={onProviderChange}>
          <SelectTrigger>
            <SelectValue placeholder={t("provider.selectProvider")} />
          </SelectTrigger>
          <SelectContent>
            {availableProviders.map((p) => (
              <SelectItem key={p.name} value={p.name}>
                <span className="flex items-center gap-2">
                  {p.label}
                  {p.configured && <Check className="size-3 text-emerald-500" />}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Base URL config (e.g. Ollama) */}
      {isBaseUrl && (
        <div className="flex flex-col gap-2">
          <Label>{`${providerInfo?.label ?? provider} ${t("provider.host")}`}</Label>
          <Input
            placeholder="http://localhost:11434"
            value={baseUrlInput}
            onChange={(e) => setBaseUrlInput(e.target.value)}
            onBlur={saveBaseUrl}
            onKeyDown={(e) => { if (e.key === "Enter") saveBaseUrl(); }}
          />
        </div>
      )}

      {/* API key config */}
      {isApiKey && (
        <div className="flex flex-col gap-2">
          <Label>{providerInfo?.keyLabel ?? t("provider.apiKey")}</Label>
          {isApiKeyConfigured ? (
            <div className="flex items-center gap-2">
              <div className="flex-1 rounded-md border border-input bg-[rgba(255,255,255,0.02)] px-3 py-2 text-sm text-muted-foreground">
                {currentProviderSettings?.maskedKey ?? t("provider.configured")}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={handleApiKeyDisconnect}
                disabled={deleteSettings.isPending}
              >
                <X className="size-4" />
              </Button>
            </div>
          ) : (
            <Input
              type="password"
              placeholder={providerInfo?.keyPlaceholder ?? "sk-..."}
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              onBlur={saveApiKey}
              onKeyDown={(e) => { if (e.key === "Enter") saveApiKey(); }}
            />
          )}
        </div>
      )}

      {/* OAuth login */}
      {isOAuth && !oauthConfigured && (
        <div className="flex flex-col gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={handleOAuthLogin}
            disabled={oauthLogin.isPending || polling}
          >
            {polling ? t("provider.waitingForLogin") : `${t("provider.loginWith")} ${providerInfo?.label ?? provider}`}
          </Button>
          {polling && (
            <div className="text-xs text-muted-foreground space-y-1">
              {userCode && (
                <p>{t("provider.enterCode")} <span className="font-mono font-bold text-foreground">{userCode}</span></p>
              )}
              <p>{t("provider.completeLogin")}</p>
            </div>
          )}
          {polling && (
            <div className="flex flex-col gap-1">
              <Label className="text-xs font-normal text-muted-foreground">
                {t("provider.pasteCallbackLabel")}
              </Label>
              <div className="flex gap-2">
                <Input
                  placeholder={t("provider.pasteCallbackPlaceholder")}
                  value={manualCodeInput}
                  onChange={(e) => setManualCodeInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") handleManualCodeSubmit(); }}
                  disabled={oauthManualCode.isPending}
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={handleManualCodeSubmit}
                  disabled={oauthManualCode.isPending || !manualCodeInput.trim()}
                >
                  {t("provider.pasteCallbackSubmit")}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">{t("provider.pasteCallbackHint")}</p>
            </div>
          )}
          {loginError && (
            <p className="text-xs text-red-500">{loginError}</p>
          )}
        </div>
      )}

      {/* Model selector — show when provider is configured */}
      <div className="flex flex-col gap-2">
        <Label>{t("provider.model")}</Label>
        {isOAuth && oauthConfigured ? (
          <div className="flex flex-col gap-2">
            <div className="flex gap-2">
              <Select value={model || undefined} onValueChange={onModelChange}>
                <SelectTrigger className="flex-1">
                  <SelectValue placeholder={t("provider.selectModel")} />
                </SelectTrigger>
                <SelectContent>
                  {(models ?? []).map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {model && <TestModelButton provider={provider} model={model} testModel={testModel} testResult={testResult} setTestResult={setTestResult} />}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleOAuthLogout}
              disabled={oauthLogout.isPending}
              className="self-start text-xs"
            >
              {`${t("provider.disconnect")} ${providerInfo?.label ?? provider}`}
            </Button>
          </div>
        ) : !provider || isError || !models || models.length === 0 ? (
          <div className="flex gap-2">
            <Input
              placeholder={provider ? t("provider.modelPlaceholder") : t("provider.selectProviderFirst")}
              value={model}
              onChange={(e) => onModelChange(e.target.value)}
              disabled={!provider}
              required
              className="flex-1"
            />
            {provider && model && <TestModelButton provider={provider} model={model} testModel={testModel} testResult={testResult} setTestResult={setTestResult} />}
          </div>
        ) : (
          <div className="flex gap-2">
            <Select value={model || undefined} onValueChange={onModelChange}>
              <SelectTrigger className="flex-1">
                <SelectValue placeholder={t("provider.selectModel")} />
              </SelectTrigger>
              <SelectContent>
                {models.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {model && <TestModelButton provider={provider} model={model} testModel={testModel} testResult={testResult} setTestResult={setTestResult} />}
          </div>
        )}
        {testResult && (
          <p className={`text-xs ${testResult.ok ? "text-emerald-500" : "text-destructive"}`}>
            {testResult.ok
              ? (locale === "zh-CN"
                ? `模型返回：\"${testResult.response}\"`
                : `Model responded: \"${testResult.response}\"`)
              : (testResult.error || t("provider.unknownError"))}
          </p>
        )}
      </div>

      {onThinkingLevelChange && (
        <div className="flex flex-col gap-2">
          <Label>{t("provider.thinkingLevel")}</Label>
          <Select
            value={thinkingLevel ?? "medium"}
            onValueChange={(v) => onThinkingLevelChange(v as ThinkingLevel)}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="off">{t("provider.thinkingOff")}</SelectItem>
              <SelectItem value="minimal">{t("provider.thinkingMinimal")}</SelectItem>
              <SelectItem value="low">{t("provider.thinkingLow")}</SelectItem>
              <SelectItem value="medium">{t("provider.thinkingMedium")}</SelectItem>
              <SelectItem value="high">{t("provider.thinkingHigh")}</SelectItem>
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">{t("provider.thinkingHint")}</p>
        </div>
      )}
    </>
  );
}
