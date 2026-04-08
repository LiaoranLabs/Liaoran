import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useProviders, useProviderModels } from "@/hooks/use-agents";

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
  const availableProviders = (providers ?? []).filter((p) => p.configured);
  const { data: models, isError } = useProviderModels(provider);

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
        {!provider || isError || !models ? (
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
