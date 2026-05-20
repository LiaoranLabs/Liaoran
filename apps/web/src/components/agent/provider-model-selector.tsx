import { Check, Loader2, X } from "lucide-react";
import { useEffect, useState } from "react";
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
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  useDeleteProviderSettings,
  useOAuthLogin,
  useOAuthLogout,
  useOAuthManualCode,
  useOAuthStatus,
  useProviderModels,
  useProviderSettings,
  useProviders,
  useTestModel,
  useUpdateProviderSettings,
} from "@/hooks/use-providers";
import { openExternal } from "@/lib/desktop";
import { useI18n } from "@/lib/i18n";
import { isImeComposing } from "@/lib/keyboard";

interface ProviderModelSelectorProps {
  provider: string;
  onProviderChange: (p: string) => void;
  model: string;
  onModelChange: (m: string) => void;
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
  setTestResult: (
    r: { ok: boolean; response?: string; error?: string } | null,
  ) => void;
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
          setTestResult({
            ok: false,
            error: err instanceof Error ? err.message : t("provider.testFailed"),
          });
        }
      }}
    >
      {testModel.isPending ? (
        <Loader2 className="mr-1 size-3 animate-spin" />
      ) : (
        <Check className="mr-1 size-3" />
      )}
      {t("provider.test")}
    </Button>
  );
}

export function ProviderModelSelector({
  provider,
  onProviderChange,
  model,
  onModelChange,
}: ProviderModelSelectorProps) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const { data: providers } = useProviders();
  const { data: providerSettings } = useProviderSettings();
  const { data: models, isError } = useProviderModels(provider || null);
  const updateSettings = useUpdateProviderSettings();
  const deleteSettings = useDeleteProviderSettings();

  const providerInfo = (providers ?? []).find((p) => p.name === provider);
  const authType = providerInfo?.auth ?? "none";
  const isOAuth = authType === "oauth";
  const isApiKey = authType === "api-key";
  const isBaseUrl = authType === "base-url";

  const { data: oauthStatus, refetch: refetchOAuthStatus } = useOAuthStatus(
    isOAuth ? provider : "",
  );
  const oauthLogin = useOAuthLogin(provider);
  const oauthLogout = useOAuthLogout(provider);
  const oauthManualCode = useOAuthManualCode(provider);
  const [polling, setPolling] = useState(false);
  const [userCode, setUserCode] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [manualCodeInput, setManualCodeInput] = useState("");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [baseUrlInput, setBaseUrlInput] = useState("");
  const testModel = useTestModel();
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    response?: string;
    error?: string;
  } | null>(null);

  useEffect(() => {
    setApiKeyInput("");
    setTestResult(null);
    setBaseUrlInput("");
    setLoginError(null);
    setManualCodeInput("");
  }, [provider]);

  const currentProviderSettings = providerSettings?.[provider];
  const isApiKeyConfigured = isApiKey && !!currentProviderSettings?.configured;

  useEffect(() => {
    if (isBaseUrl && currentProviderSettings?.baseUrl) {
      setBaseUrlInput(currentProviderSettings.baseUrl);
    }
  }, [isBaseUrl, currentProviderSettings]);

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

  async function handleOAuthLogin() {
    setLoginError(null);
    setManualCodeInput("");
    try {
      const result = await oauthLogin.mutateAsync();
      if (result.userCode) setUserCode(result.userCode);
      await openExternal(result.url);
      setPolling(true);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleManualCodeSubmit() {
    const code = manualCodeInput.trim();
    if (!code) return;
    try {
      await oauthManualCode.mutateAsync(code);
      setManualCodeInput("");
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleOAuthLogout() {
    await oauthLogout.mutateAsync();
    onModelChange("");
  }

  async function saveApiKey() {
    if (!apiKeyInput.trim()) return;
    try {
      const res = await updateSettings.mutateAsync({
        provider,
        apiKey: apiKeyInput.trim(),
      });
      if (res.ok) {
        setApiKeyInput("");
        setTestResult(null);
      } else {
        setTestResult({
          ok: false,
          error: res.error ?? t("provider.failedToSaveApiKey"),
        });
      }
    } catch (err) {
      setTestResult({
        ok: false,
        error: err instanceof Error ? err.message : t("provider.failedToSaveApiKey"),
      });
    }
  }

  async function handleApiKeyDisconnect() {
    await deleteSettings.mutateAsync(provider);
    onModelChange("");
  }

  async function saveBaseUrl() {
    try {
      const res = await updateSettings.mutateAsync({
        provider,
        baseUrl: baseUrlInput.trim() || undefined,
      });
      if (!res.ok) {
        setTestResult({
          ok: false,
          error:
            res.error ?? `${t("provider.failedToConnect")} ${providerInfo?.label ?? provider}`,
        });
      } else {
        setTestResult(null);
      }
    } catch (err) {
      setTestResult({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : `${t("provider.failedToConnect")} ${providerInfo?.label ?? provider}`,
      });
    }
  }

  const oauthConfigured = oauthStatus?.configured ?? false;
  const availableProviders = providers ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label>{t("provider.provider")}</Label>
        <Select
          value={provider}
          onValueChange={(value) => value && onProviderChange(value)}
        >
          <SelectTrigger>
            <SelectValue placeholder={t("provider.selectProvider")}>
              {(v) =>
                availableProviders.find((p) => p.name === v)?.label ??
                String(v ?? "")
              }
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {availableProviders.map((p) => (
              <SelectItem key={p.name} value={p.name}>
                <span className="flex items-center gap-2">
                  {p.label}
                  {p.configured && <Check className="size-3 text-emerald-600 dark:text-emerald-500" />}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {isBaseUrl && (
        <div className="flex flex-col gap-2">
          <Label>{`${providerInfo?.label ?? provider} ${t("provider.host")}`}</Label>
          <Input
            placeholder="http://localhost:11434"
            value={baseUrlInput}
            onChange={(e) => setBaseUrlInput(e.target.value)}
            onBlur={saveBaseUrl}
            onKeyDown={(e) => {
              if (isImeComposing(e)) return;
              if (e.key === "Enter") {
                e.preventDefault();
                saveBaseUrl();
              }
            }}
          />
        </div>
      )}

      {isApiKey && (
        <div className="flex flex-col gap-2">
          <Label>{providerInfo?.keyLabel ?? t("provider.apiKey")}</Label>
          {isApiKeyConfigured ? (
            <div className="flex items-center gap-2">
              <div className="flex-1 rounded-md border border-input bg-muted/20 px-3 py-2 text-sm text-muted-foreground">
                {currentProviderSettings?.maskedKey ?? t("provider.configured")}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleApiKeyDisconnect}
                disabled={deleteSettings.isPending}
              >
                <X className="size-4" />
              </Button>
            </div>
          ) : (
            <Input
              type="password"
              placeholder={providerInfo?.keyPlaceholder ?? "sk-…"}
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              onBlur={saveApiKey}
              onKeyDown={(e) => {
                if (isImeComposing(e)) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  saveApiKey();
                }
              }}
            />
          )}
        </div>
      )}

      {isOAuth && !oauthConfigured && (
        <div className="flex flex-col gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={handleOAuthLogin}
            disabled={oauthLogin.isPending || polling}
          >
            {polling
              ? t("provider.waitingForLogin")
              : `${t("provider.loginWith")} ${providerInfo?.label ?? provider}`}
          </Button>
          {polling && (
            <div className="space-y-1 text-xs text-muted-foreground">
              {userCode && (
                <p>
                  {t("provider.enterCode")}{" "}
                  <span className="font-mono font-bold text-foreground">{userCode}</span>
                </p>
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
                  onKeyDown={(e) => {
                    if (isImeComposing(e)) return;
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleManualCodeSubmit();
                    }
                  }}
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
          {loginError && <p className="text-xs text-destructive">{loginError}</p>}
        </div>
      )}

      <div className="flex flex-col gap-2">
        <Label>{t("provider.model")}</Label>
        {isOAuth && oauthConfigured ? (
          <div className="flex flex-col gap-2">
            <div className="flex gap-2">
              <SearchableSelect
                value={model || undefined}
                onValueChange={onModelChange}
                options={(models ?? []).map((m) => ({
                  value: m.id,
                  label: m.name,
                }))}
                placeholder={t("provider.selectModel")}
                searchPlaceholder={t("provider.searchModels")}
                className="flex-1"
              />
              {model && (
                <TestModelButton
                  provider={provider}
                  model={model}
                  testModel={testModel}
                  setTestResult={setTestResult}
                />
              )}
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
              placeholder={
                provider
                  ? t("provider.modelPlaceholder")
                  : t("provider.selectProviderFirst")
              }
              value={model}
              onChange={(e) => onModelChange(e.target.value)}
              disabled={!provider}
              className="flex-1"
            />
            {provider && model && (
              <TestModelButton
                provider={provider}
                model={model}
                testModel={testModel}
                setTestResult={setTestResult}
              />
            )}
          </div>
        ) : (
          <div className="flex gap-2">
            <SearchableSelect
              value={model || undefined}
              onValueChange={onModelChange}
              options={models.map((m) => ({ value: m.id, label: m.name }))}
              placeholder={t("provider.selectModel")}
              searchPlaceholder={t("provider.searchModels")}
              className="flex-1"
            />
            {model && (
              <TestModelButton
                provider={provider}
                model={model}
                testModel={testModel}
                setTestResult={setTestResult}
              />
            )}
          </div>
        )}
        {testResult && (
          <p
            className={`text-xs ${
              testResult.ok ? "text-emerald-600 dark:text-emerald-500" : "text-destructive"
            }`}
          >
            {testResult.ok
              ? `${t("provider.modelResponded")} "${testResult.response}"`
              : testResult.error || t("provider.unknownError")}
          </p>
        )}
      </div>
    </div>
  );
}
