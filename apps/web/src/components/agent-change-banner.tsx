import type { Task } from "@liaoran/shared";
import { Sparkles, Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useUpdateTask } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { useAgentChangesStore } from "@/stores/agent-changes";

const FIELDS_THAT_NEED_DATE_COERCION = new Set(["dueDate", "startDate", "reviewAt", "completedAt"]);

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return String(value);
  return JSON.stringify(value);
}

/** Map a wire-format prev value (what the WS event carried) back to the
 *  shape useUpdateTask expects. The DB stores dates as ISO strings; the
 *  PATCH body wants Date objects (or null). */
function coercePrev(field: string, value: unknown): unknown {
  if (FIELDS_THAT_NEED_DATE_COERCION.has(field)) {
    if (value === null || value === undefined) return null;
    if (typeof value === "string" && value.length > 0) return new Date(value);
    return null;
  }
  return value;
}

export function AgentChangeBanner({ taskId }: { taskId: string }) {
  const { t } = useI18n();
  const change = useAgentChangesStore((s) => s.byTaskId[taskId]);
  const clear = useAgentChangesStore((s) => s.clear);
  const update = useUpdateTask();

  if (!change) return null;
  const entries = Object.entries(change.changes);
  if (entries.length === 0) return null;

  function undoAll() {
    if (!change) return;
    const revert: Record<string, unknown> = {};
    for (const [field, { prev }] of entries) {
      revert[field] = coercePrev(field, prev);
    }
    update.mutate(
      { taskId, ...(revert as Partial<Task>) },
      { onSuccess: () => clear(taskId) },
    );
  }

  return (
    <div className="mx-6 mt-3 flex flex-col gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2.5 text-sm">
      <div className="flex items-start gap-2">
        <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium text-amber-200">
            {t("agentChange.banner.title")}
          </div>
          <p className="text-xs text-amber-200/70">
            {t("agentChange.banner.subtitle")}
          </p>
        </div>
        <Button
          variant="ghost"
          size="xs"
          onClick={undoAll}
          disabled={update.isPending}
          className="text-amber-200 hover:bg-amber-500/10 hover:text-amber-100"
        >
          <Undo2 className="h-3.5 w-3.5" />
          {t("agentChange.banner.undo")}
        </Button>
        <Button
          variant="ghost"
          size="xs"
          onClick={() => clear(taskId)}
          className="text-muted-foreground hover:bg-amber-500/10"
        >
          <X className="h-3.5 w-3.5" />
          {t("agentChange.banner.dismiss")}
        </Button>
      </div>
      <ul className="ml-6 flex flex-col gap-0.5 text-xs">
        {entries.map(([field, { prev, next }]) => (
          <li key={field} className="flex items-baseline gap-2">
            <span className="font-mono text-amber-300/80">{field}</span>
            <span className="truncate text-muted-foreground line-through">
              {formatValue(prev)}
            </span>
            <span className="text-amber-200/60">→</span>
            <span className="truncate text-amber-100">{formatValue(next)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
