import { useState, useEffect } from "react";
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
  useOAuthLogin,
  useOAuthLogout,
} from "@/hooks/use-agents";
import { openExternal } from "@/lib/desktop";
import { Check, Loader2, X } from "lucide-react";

/** Providers that require OAuth login */
const OAUTH_PROVIDERS: Record<string, { loginLabel: string; disconnectLabel: string }> = {
  "openai-codex": { loginLabel: "Login with OpenAI", disconnectLabel: "Disconnect OpenAI" },
  "github-copilot": { loginLabel: "Login with GitHub", disconnectLabel: "Disconnect GitHub" },
};

/** Providers that need API key configuration */
const API_KEY_PROVIDERS: Record<string, { label: string; placeholder: string }> = {
  claude: { label: "Anthropic API Key", placeholder: "sk-ant-..." },
  openai: { label: "OpenAI API Key", placeholder: "sk-..." },
  openrouter: { label: "OpenRouter API Key", placeholder: "sk-or-..." },
};

interface ProviderModelSelectorProps {
  provider: string;
  onProviderChange: (p: string) => void;
  model: string;
  onModelChange: (m: string) => void;
}

export function ProviderModelSelector({
  provider,
  onProviderChange,
  model,
  onModelChange,
}: ProviderModelSelectorProps) {
  const { data: providers } = useProviders();
  const { data: providerSettings } = useProviderSettings();
  const { data: models, isError } = useProviderModels(provider);
  const updateSettings = useUpdateProviderSettings();
  const deleteSettings = useDeleteProviderSettings();

  // OAuth state
  const oauthConfig = OAUTH_PROVIDERS[provider];
  const isOAuth = !!oauthConfig;
  const { data: oauthStatus, refetch: refetchOAuthStatus } = useOAuthStatus(isOAuth ? provider : "");
  const oauthLogin = useOAuthLogin(provider);
  const oauthLogout = useOAuthLogout(provider);
  const [polling, setPolling] = useState(false);
  const [userCode, setUserCode] = useState("");

  // API key input state
  const apiKeyConfig = API_KEY_PROVIDERS[provider];
  const isApiKey = !!apiKeyConfig;
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [connectResult, setConnectResult] = useState<{ ok: boolean; error?: string; modelCount?: number } | null>(null);

  // Ollama state
  const isOllama = provider === "ollama";
  const [ollamaUrl, setOllamaUrl] = useState("");

  // Reset input states when provider changes
  useEffect(() => {
    setApiKeyInput("");
    setConnectResult(null);
    setOllamaUrl("");
  }, [provider]);

  // Load existing ollama URL from settings
  useEffect(() => {
    if (isOllama && providerSettings?.ollama?.baseUrl) {
      setOllamaUrl(providerSettings.ollama.baseUrl);
    }
  }, [isOllama, providerSettings]);

  const availableProviders = (providers ?? []).filter(
    (p) => p.configured || p.name in OAUTH_PROVIDERS || p.name in API_KEY_PROVIDERS || p.name === "ollama"
  );

  // Poll for OAuth
  useEffect(() => {
    if (!polling) return;
    const interval = setInterval(async () => {
      const result = await refetchOAuthStatus();
      if (result.data?.configured) {
        setPolling(false);
      }
    }, 2000);
    return () => clearInterval(interval);
  }, [polling, refetchOAuthStatus]);

  const handleOAuthLogin = async () => {
    try {
      const result = await oauthLogin.mutateAsync();
      const { url } = result as { url: string; userCode?: string };
      if ((result as any).userCode) {
        setUserCode((result as any).userCode);
      }
      await openExternal(url);
      setPolling(true);
    } catch (err) {
      console.error(`${provider} login failed:`, err);
    }
  };

  const handleOAuthLogout = async () => {
    await oauthLogout.mutateAsync();
    onModelChange("");
  };

  const handleApiKeyConnect = async () => {
    if (!apiKeyInput.trim()) return;
    try {
      const result = await updateSettings.mutateAsync({
        provider,
        apiKey: apiKeyInput.trim(),
      });
      setConnectResult(result);
      if (result.ok) {
        setApiKeyInput("");
      }
    } catch (err) {
      setConnectResult({
        ok: false,
        error: err instanceof Error ? err.message : "Connection failed",
      });
    }
  };

  const handleApiKeyDisconnect = async () => {
    await deleteSettings.mutateAsync(provider);
    setConnectResult(null);
    onModelChange("");
  };

  const handleOllamaConnect = async () => {
    try {
      const result = await updateSettings.mutateAsync({
        provider: "ollama",
        baseUrl: ollamaUrl.trim() || "http://localhost:11434",
      });
      setConnectResult(result);
    } catch (err) {
      setConnectResult({
        ok: false,
        error: err instanceof Error ? err.message : "Connection failed",
      });
    }
  };

  const oauthConfigured = oauthStatus?.configured ?? false;
  const currentProviderSettings = providerSettings?.[provider] as { configured?: boolean; maskedKey?: string; baseUrl?: string } | undefined;
  const isApiKeyConfigured = isApiKey && !!currentProviderSettings?.configured;

  return (
    <>
      <div className="flex flex-col gap-2">
        <Label>Provider</Label>
        <Select value={provider} onValueChange={onProviderChange}>
          <SelectTrigger>
            <SelectValue placeholder="Select provider" />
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

      {/* Ollama host config */}
      {isOllama && (
        <div className="flex flex-col gap-2">
          <Label>Ollama Host</Label>
          <div className="flex gap-2">
            <Input
              placeholder="http://localhost:11434"
              value={ollamaUrl}
              onChange={(e) => { setOllamaUrl(e.target.value); setConnectResult(null); }}
              className="flex-1"
            />
            <Button
              type="button"
              variant="outline"
              onClick={handleOllamaConnect}
              disabled={updateSettings.isPending}
            >
              {updateSettings.isPending ? <Loader2 className="size-4 animate-spin" /> : "Connect"}
            </Button>
          </div>
          {connectResult && (
            <p className={`text-xs ${connectResult.ok ? "text-emerald-500" : "text-destructive"}`}>
              {connectResult.ok ? `Connected — ${connectResult.modelCount} models found` : connectResult.error}
            </p>
          )}
        </div>
      )}

      {/* API key config */}
      {isApiKey && (
        <div className="flex flex-col gap-2">
          <Label>{apiKeyConfig.label}</Label>
          {isApiKeyConfigured ? (
            <div className="flex items-center gap-2">
              <div className="flex-1 rounded-md border border-input bg-[rgba(255,255,255,0.02)] px-3 py-2 text-sm text-muted-foreground">
                {currentProviderSettings?.maskedKey ?? "Configured"}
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
            <>
              <div className="flex gap-2">
                <Input
                  type="password"
                  placeholder={apiKeyConfig.placeholder}
                  value={apiKeyInput}
                  onChange={(e) => { setApiKeyInput(e.target.value); setConnectResult(null); }}
                  className="flex-1"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleApiKeyConnect}
                  disabled={updateSettings.isPending || !apiKeyInput.trim()}
                >
                  {updateSettings.isPending ? <Loader2 className="size-4 animate-spin" /> : "Connect"}
                </Button>
              </div>
              {connectResult && (
                <p className={`text-xs ${connectResult.ok ? "text-emerald-500" : "text-destructive"}`}>
                  {connectResult.ok ? `Connected — ${connectResult.modelCount} models available` : connectResult.error}
                </p>
              )}
            </>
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
            {polling ? "Waiting for login..." : oauthConfig.loginLabel}
          </Button>
          {polling && (
            <div className="text-xs text-muted-foreground space-y-1">
              {userCode && (
                <p>Enter code: <span className="font-mono font-bold text-foreground">{userCode}</span></p>
              )}
              <p>Complete the login in the opened browser tab.</p>
            </div>
          )}
        </div>
      )}

      {/* Model selector — show when provider is configured */}
      <div className="flex flex-col gap-2">
        <Label>Model</Label>
        {isOAuth && oauthConfigured ? (
          <div className="flex flex-col gap-2">
            <Select value={model || undefined} onValueChange={onModelChange}>
              <SelectTrigger>
                <SelectValue placeholder="Select a model" />
              </SelectTrigger>
              <SelectContent>
                {(models ?? []).map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleOAuthLogout}
              disabled={oauthLogout.isPending}
              className="self-start text-xs"
            >
              {oauthConfig.disconnectLabel}
            </Button>
          </div>
        ) : !provider || isError || !models || models.length === 0 ? (
          <Input
            placeholder={provider ? "e.g., model-name" : "Select a provider first"}
            value={model}
            onChange={(e) => onModelChange(e.target.value)}
            disabled={!provider}
            required
          />
        ) : (
          <Select value={model || undefined} onValueChange={onModelChange}>
            <SelectTrigger>
              <SelectValue placeholder="Select a model" />
            </SelectTrigger>
            <SelectContent>
              {models.map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {m.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
    </>
  );
}
