import type { AgentTemplate } from "@/hooks/use-agent-templates";
import { useAgentTemplates } from "@/hooks/use-agent-templates";
import { useAvailableTools } from "@/hooks/use-agents";
import { ProviderModelSelector } from "./provider-model-selector";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Bot, ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";

export interface TemplateOverride {
  provider?: string;
  model?: string;
  name?: string;
  persona?: string;
  systemPrompt?: string;
  tools?: string[];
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
  const { data: availableTools = [] } = useAvailableTools();

  const provider = override?.provider ?? template.provider;
  const model = override?.model ?? template.model;
  const name = override?.name ?? template.name;
  const persona = override?.persona ?? template.persona;
  const systemPrompt = override?.systemPrompt ?? template.systemPrompt;
  const selectedTools = override?.tools ?? template.tools;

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
          <p className={`font-medium ${compact ? "text-[13px]" : "text-sm"}`}>{name}</p>
          {!compact && (
            <p className="text-xs text-muted-foreground truncate">
              {persona} · {provider}/{model}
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
          <div className="flex flex-col gap-2">
            <Label>Name</Label>
            <Input
              value={name}
              onChange={(e) => onOverrideChange({ ...override, name: e.target.value })}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label>Persona</Label>
            <Input
              value={persona}
              onChange={(e) => onOverrideChange({ ...override, persona: e.target.value })}
            />
          </div>
          <ProviderModelSelector
            provider={provider}
            onProviderChange={(p) => onOverrideChange({ ...override, provider: p, model: "" })}
            model={model}
            onModelChange={(m) => onOverrideChange({ ...override, model: m })}
          />
          <div className="flex flex-col gap-2">
            <Label>System Prompt</Label>
            <Textarea
              value={systemPrompt}
              onChange={(e) => onOverrideChange({ ...override, systemPrompt: e.target.value })}
              rows={6}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label>Tools</Label>
            <div className="max-h-48 overflow-y-auto rounded-md border border-input p-2">
              <div className="grid grid-cols-2 gap-1">
                {availableTools.map((tool) => (
                  <label key={tool.name} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm hover:bg-accent">
                    <input
                      type="checkbox"
                      checked={selectedTools.includes(tool.name)}
                      onChange={() => {
                        const next = selectedTools.includes(tool.name)
                          ? selectedTools.filter((t) => t !== tool.name)
                          : [...selectedTools, tool.name];
                        onOverrideChange({ ...override, tools: next });
                      }}
                      className="h-3.5 w-3.5 rounded border-input"
                    />
                    <span className="truncate" title={tool.description}>{tool.name}</span>
                  </label>
                ))}
              </div>
            </div>
            <p className="text-xs text-muted-foreground">{selectedTools.length} tools selected</p>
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
