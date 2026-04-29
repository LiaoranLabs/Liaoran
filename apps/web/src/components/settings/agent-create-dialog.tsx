import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCreateAgent } from "@/hooks/use-agents";
import { usePersonas } from "@/hooks/use-personas";
import { useI18n } from "@/lib/i18n";

export function AgentCreateDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const { data: personas = [] } = usePersonas();
  const create = useCreateAgent();

  const [personaKey, setPersonaKey] = useState<string>("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setPersonaKey("");
      setName("");
      setError(null);
    }
  }, [open]);

  const selected = personas.find((p) => p.key === personaKey);

  function pickPersona(key: string) {
    setPersonaKey(key);
    const persona = personas.find((p) => p.key === key);
    if (persona && !name.trim()) setName(persona.persona);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!personaKey || !selected || !name.trim()) return;
    create.mutate(
      {
        name: name.trim(),
        persona: personaKey,
        systemPrompt: selected.systemPrompt,
        tools: selected.tools,
      },
      {
        onSuccess: () => onOpenChange(false),
        onError: (err) => setError(err instanceof Error ? err.message : String(err)),
      },
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("settings.agent.add")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="agent-persona">{t("settings.agent.persona")}</Label>
            <Select value={personaKey} onValueChange={pickPersona}>
              <SelectTrigger id="agent-persona">
                <SelectValue placeholder={t("settings.agent.pickPersona")} />
              </SelectTrigger>
              <SelectContent>
                {personas.map((p) => (
                  <SelectItem key={p.key} value={p.key}>
                    {p.persona}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="agent-name">{t("settings.agent.name")}</Label>
            <Input
              id="agent-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={selected?.persona ?? "Agent"}
              required
              autoFocus={!!personaKey}
            />
          </div>
          {error && <p className="text-xs text-destructive">{error}</p>}
          <p className="text-[11px] text-muted-foreground">
            {t("settings.agent.createHint")}
          </p>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={!personaKey || !name.trim() || create.isPending}
            >
              {create.isPending ? t("common.saving") : t("settings.agent.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
