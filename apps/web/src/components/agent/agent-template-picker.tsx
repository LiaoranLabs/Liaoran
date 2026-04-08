import type { AgentTemplate } from "@/hooks/use-agent-templates";
import { useAgentTemplates } from "@/hooks/use-agent-templates";
import { ProviderModelSelector } from "./provider-model-selector";
import { Label } from "@/components/ui/label";
import { Bot, ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";

export interface TemplateOverride {
  provider: string;
  model: string;
}

interface AgentTemplatePickerProps {
  selectedIds: string[];
  onToggle: (id: string) => void;
  overrides: Record<string, TemplateOverride>;
  onOverrideChange: (id: string, override: TemplateOverride) => void;
  compact?: boolean;
}

function TemplateItem({
  template,
  checked,
  onToggle,
  override,
  onOverrideChange,
  compact,
}: {
  template: AgentTemplate;
  checked: boolean;
  onToggle: () => void;
  override?: TemplateOverride;
  onOverrideChange: (o: TemplateOverride) => void;
  compact?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const provider = override?.provider ?? template.provider;
  const model = override?.model ?? template.model;

  return (
    <div
      className={`rounded-[6px] border transition-colors ${
        checked
          ? "border-primary/30 bg-primary/5"
          : "border-[rgba(255,255,255,0.08)] bg-[rgba(255,255,255,0.02)]"
      }`}
    >
      <div
        className={`flex cursor-pointer items-center gap-2.5 ${compact ? "px-2.5 py-1.5" : "px-3 py-2"}`}
        onClick={onToggle}
      >
        <input
          type="checkbox"
          checked={checked}
          onChange={onToggle}
          onClick={(e) => e.stopPropagation()}
          className="accent-primary h-3.5 w-3.5 shrink-0"
        />
        <div className="flex-1 min-w-0">
          <p className={`font-medium ${compact ? "text-[13px]" : "text-sm"}`}>{template.name}</p>
          {!compact && (
            <p className="text-xs text-muted-foreground truncate">
              {template.persona} · {provider}/{model}
            </p>
          )}
        </div>
        {checked && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setExpanded(!expanded);
            }}
            className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground transition-colors"
          >
            {expanded ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
          </button>
        )}
      </div>
      {checked && expanded && (
        <div className="border-t border-[rgba(255,255,255,0.06)] px-3 py-2.5 space-y-2.5">
          <ProviderModelSelector
            provider={provider}
            onProviderChange={(p) => onOverrideChange({ provider: p, model: "" })}
            model={model}
            onModelChange={(m) => onOverrideChange({ provider, model: m })}
          />
          <div className="flex flex-col gap-1">
            <Label className="text-xs text-muted-foreground">System Prompt</Label>
            <pre className="max-h-32 overflow-y-auto rounded-[6px] border border-[rgba(255,255,255,0.06)] bg-[rgba(255,255,255,0.02)] p-2 text-xs text-muted-foreground whitespace-pre-wrap">
              {template.systemPrompt}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}

export function AgentTemplatePicker({
  selectedIds,
  onToggle,
  overrides,
  onOverrideChange,
  compact,
}: AgentTemplatePickerProps) {
  const { data: templates } = useAgentTemplates();

  if (!templates || templates.length === 0) return null;

  return (
    <div className="flex flex-col gap-2">
      <Label className="flex items-center gap-1.5">
        <Bot className="h-3.5 w-3.5" />
        Team Agents
      </Label>
      <div className="flex flex-col gap-1.5">
        {templates.map((t) => (
          <TemplateItem
            key={t.id}
            template={t}
            checked={selectedIds.includes(t.id)}
            onToggle={() => onToggle(t.id)}
            override={overrides[t.id]}
            onOverrideChange={(o) => onOverrideChange(t.id, o)}
            compact={compact}
          />
        ))}
      </div>
    </div>
  );
}
