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
  useCodexStatus,
  useCodexLogin,
  useCodexLogout,
} from "@/hooks/use-agents";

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
  const { data: models, isError } = useProviderModels(provider);
  const { data: codexStatus, refetch: refetchCodexStatus } = useCodexStatus();
  const codexLogin = useCodexLogin();
  const codexLogout = useCodexLogout();
  const [polling, setPolling] = useState(false);

  // Show all providers — codex shows even when not configured (login flow handles it)
  const availableProviders = (providers ?? []).filter(
    (p) => p.configured || p.name === "openai-codex"
  );

  // Poll for codex status after initiating login
  useEffect(() => {
    if (!polling) return;
    const interval = setInterval(async () => {
      const result = await refetchCodexStatus();
      if (result.data?.configured) {
        setPolling(false);
      }
    }, 2000);
    return () => clearInterval(interval);
  }, [polling, refetchCodexStatus]);

  const handleCodexLogin = async () => {
    try {
      const { url } = await codexLogin.mutateAsync();
      window.open(url, "_blank");
      setPolling(true);
    } catch (err) {
      console.error("Codex login failed:", err);
    }
  };

  const handleCodexLogout = async () => {
    await codexLogout.mutateAsync();
    onModelChange("");
  };

  const isCodex = provider === "openai-codex";
  const codexConfigured = codexStatus?.configured ?? false;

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

      <div className="flex flex-col gap-2">
        <Label>Model</Label>
        {isCodex && !codexConfigured ? (
          <div className="flex flex-col gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={handleCodexLogin}
              disabled={codexLogin.isPending || polling}
            >
              {polling ? "Waiting for login..." : "Login with OpenAI"}
            </Button>
            {polling && (
              <p className="text-xs text-muted-foreground">
                Complete the login in the opened browser tab.
              </p>
            )}
          </div>
        ) : isCodex && codexConfigured ? (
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
              onClick={handleCodexLogout}
              disabled={codexLogout.isPending}
              className="self-start text-xs"
            >
              Disconnect OpenAI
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
