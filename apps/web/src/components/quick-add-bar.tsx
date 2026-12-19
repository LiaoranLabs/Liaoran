import { createLocalTask } from "@liaoran/shared";
import { parseTaskInput } from "@liaoran/shared/task-input/parse-task-input";
import { useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { ParsedTokenChips } from "@/components/parsed-token-chips";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { localFirstClient } from "@/lib/local-first";
import { useProjects } from "@/hooks/use-projects";
import { useCurrentSpace } from "@/hooks/use-spaces";
import { useI18n } from "@/lib/i18n";
import { useProtectedSession } from "@/lib/session-context";
import { taskCreateInputForSpace } from "@/lib/task-create-input";
import { randomUUID } from "@/lib/uuid";
import { useUiStore } from "@/stores/ui";

export function QuickAddBar() {
  const { t } = useI18n();
  const requestTaskListFocus = useUiStore((s) => s.requestTaskListFocus);
  const { isOrganization } = useCurrentSpace();
  const { user } = useProtectedSession();
  const [value, setValue] = useState("");

  const { data: allProjects = [] } = useProjects(true);

  const knownProjectNames = useMemo(
    () => allProjects.flatMap((p) => (p.name ? [p.name] : [])),
    [allProjects],
  );
  const projectIdByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of allProjects) {
      if (p?.name) map.set(p.name.toLowerCase(), p.id);
    }
    return map;
  }, [allProjects]);

  const knownProjectsLower = useMemo(
    () => new Set(projectIdByName.keys()),
    [projectIdByName],
  );

  const parsed = useMemo(
    () => parseTaskInput(value, { knownProjects: knownProjectNames }),
    [value, knownProjectNames],
  );

  const resolvedProjectId = parsed.projectName
    ? (projectIdByName.get(parsed.projectName.toLowerCase()) ?? null)
    : null;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const title = parsed.title.trim();
    if (!title) return;

    flushSync(() => {
      setValue("");
    });

    const id = randomUUID();
    requestTaskListFocus(id);

    void (async () => {
      try {
        await createLocalTask(
          localFirstClient,
          taskCreateInputForSpace(
            {
              id,
              title,
              status: "inbox",
              ...(parsed.dueDate && { dueDate: parsed.dueDate }),
              ...(parsed.priority && { priority: parsed.priority }),
              ...(resolvedProjectId && { projectId: resolvedProjectId }),
              ...(parsed.contextNames.length > 0 && {
                contexts: parsed.contextNames,
              }),
              ...(parsed.labelNames.length > 0 && {
                labelNames: parsed.labelNames,
              }),
              ...(parsed.recurrence && {
                recurrence: {
                  rule: parsed.recurrence,
                  strategy: "fluid" as const,
                },
              }),
            },
            isOrganization ? user.id : undefined,
          ),
        );
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Couldn't save task");
        return;
      }
    })();
  }

  const canSave = parsed.title.trim().length > 0;

  return (
    <form
      onSubmit={submit}
      className="flex w-full flex-col gap-1.5 rounded-2xl border border-primary/30 bg-card p-3 shadow-xs focus-within:border-primary/60 sm:px-4"
    >
      <div className="flex w-full items-center gap-2">
        <Input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={t("inbox.placeholder")}
          className="h-11 flex-1 border-0 bg-transparent px-1 text-base shadow-none focus-visible:ring-0 md:text-base"
          autoFocus
        />
        <Button
          type="submit"
          size="lg"
          className="h-10 rounded-xl bg-primary-action px-5 text-sm text-primary-action-foreground"
          disabled={!canSave}
        >
          {t("capture.submit")}
        </Button>
      </div>
      <ParsedTokenChips
        tokens={parsed.tokens}
        knownProjectsLower={knownProjectsLower}
        className="px-1"
      />
    </form>
  );
}
