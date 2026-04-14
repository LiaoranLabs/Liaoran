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
  useOAuthStatus,
  useOAuthLogin,
  useOAuthLogout,
} from "@/hooks/use-agents";
import { openExternal } from "@/lib/desktop";

/** Providers that require OAuth login */
const OAUTH_PROVIDERS: Record<string, { loginLabel: string; disconnectLabel: string }> = {
  "openai-codex": { loginLabel: "Login with OpenAI", disconnectLabel: "Disconnect OpenAI" },
  "github-copilot": { loginLabel: "Login with GitHub", disconnectLabel: "Disconnect GitHub" },
};

interface ProviderModelSelectorProps {
  provider: string;
  onProviderChange: (p: string) => void;
  model: string;
  onModelChange: (m: string) => void;
  ollamaBaseUrl?: string;
  onOllamaBaseUrlChange?: (url: string) => void;
}

export function ProviderModelSelector({
  provider,
  onProviderChange,
  model,
  onModelChange,
  ollamaBaseUrl,
  onOllamaBaseUrlChange,
}: ProviderModelSelectorProps) {
  const { data: providers } = useProviders();
  const { data: models, isError } = useProviderModels(provider);
  const oauthConfig = OAUTH_PROVIDERS[provider];
  const isOAuth = !!oauthConfig;
  const { data: oauthStatus, refetch: refetchOAuthStatus } = useOAuthStatus(isOAuth ? provider : "");
  const oauthLogin = useOAuthLogin(provider);
  const oauthLogout = useOAuthLogout(provider);
  const [polling, setPolling] = useState(false);
  const [userCode, setUserCode] = useState("");

  // Show all providers — OAuth providers show even when not configured
  const availableProviders = (providers ?? []).filter(
    (p) => p.configured || p.name in OAUTH_PROVIDERS
  );

  // Poll for OAuth status after initiating login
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

  const oauthConfigured = oauthStatus?.configured ?? false;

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
                {p.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {provider === "ollama" && onOllamaBaseUrlChange && (
        <div className="flex flex-col gap-2">
          <Label>Ollama Host</Label>
          <Input
            placeholder="http://localhost:11434"
            value={ollamaBaseUrl ?? ""}
            onChange={(e) => onOllamaBaseUrlChange(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Default: http://localhost:11434
          </p>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <Label>Model</Label>
        {isOAuth && !oauthConfigured ? (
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
        ) : isOAuth && oauthConfigured ? (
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
        ) : !provider || isError || !models ? (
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
