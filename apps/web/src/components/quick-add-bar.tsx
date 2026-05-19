// Todoist-style quick-add: client-side parse of `+project #label
// @context p1-p4 every X / "tomorrow 3pm" / 明天每周一` plus a live
// chip preview. Mirrors apps/mobile/app/capture.tsx so both clients
// share the same parser and auto-create semantics.
import { buildOptimisticTask } from "@liaoran/shared/util/build-optimistic-task";
import { parseTaskInput } from "@liaoran/shared/task-input/parse-task-input";
import { useLiveQuery } from "@tanstack/react-db";
import { Loader2, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { ParsedTokenChips } from "@/components/parsed-token-chips";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { projectsCollection } from "@/collections/projects";
import { tasksCollection } from "@/collections/tasks";
import { useI18n } from "@/lib/i18n";
import { randomUUID } from "@/lib/uuid";
import {
  attachLabelToTask,
  ensureLabel,
} from "@/lib/task-labels";

// Prominent capture bar — the inbox's primary surface. GTD's whole
// premise is that Capture has to be friction-free, so the input is
// oversized and primary-tinted to read as the main action on the
// page, not a toolbar widget.
export function QuickAddBar() {
  const { t } = useI18n();
  const [value, setValue] = useState("");
  const [pending, setPending] = useState(false);

  const { data: allProjects = [] } = useLiveQuery((q) =>
    q.from({ project: projectsCollection }),
  );

  const knownProjectNames = useMemo(
    () => allProjects.map((p) => p.name).filter(Boolean),
    [allProjects],
  );
  const projectIdByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of allProjects) {
      if (p?.name) map.set(p.name.toLowerCase(), p.id);
    }
    return map;
  }, [allProjects]);

  const parsed = useMemo(
    () => parseTaskInput(value, { knownProjects: knownProjectNames }),
    [value, knownProjectNames],
  );

  const resolvedProjectId = parsed.projectName
    ? (projectIdByName.get(parsed.projectName.toLowerCase()) ?? null)
    : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const title = parsed.title.trim();
    if (!title || pending) return;
    setPending(true);
    try {
      const id = randomUUID();
      // Auto-create #label / @context rows in parallel — idempotent
      // server-side. Mirrors apps/mobile/app/capture.tsx.
      const labelCount = parsed.labelNames.length;
      const ensured = await Promise.all([
        ...parsed.labelNames.map((n) => ensureLabel(n, "label")),
        ...parsed.contextNames.map((n) => ensureLabel(n, "context")),
      ]);
      const labelObjs = ensured.slice(0, labelCount);
      const contextObjs = ensured.slice(labelCount);
      const tx = tasksCollection.insert(
        buildOptimisticTask(id, {
          title,
          status: "inbox",
          ...(parsed.dueDate && { dueDate: parsed.dueDate }),
          ...(parsed.priority && { priority: parsed.priority }),
          ...(resolvedProjectId && { projectId: resolvedProjectId }),
          ...(parsed.recurrence && {
            recurrence: {
              rule: parsed.recurrence,
              strategy: "fluid" as const,
            },
          }),
        }),
      );
      await tx.isPersisted.promise;

      // Labels (any kind) attach via POST /labels/:name/tasks/:taskId —
      // PATCH /tasks/:id strips `labels` from the body schema, so this
      // is the only path that persists. For kind=context the server
      // re-derives task.contexts from the join.
      const attached = [...labelObjs, ...contextObjs];
      await Promise.all(attached.map((l) => attachLabelToTask(id, l.name)));
      if (attached.length > 0) {
        const current = tasksCollection.get(id);
        const contextNames = contextObjs.map((l) => l.name);
        if (current) {
          tasksCollection.utils.writeUpsert({
            ...current,
            labels: labelObjs,
            contexts: contextNames.length > 0 ? contextNames : null,
          });
        }
        void tasksCollection.utils.refetch();
      }
      setValue("");
    } finally {
      setPending(false);
    }
  }

  const canSave = parsed.title.trim().length > 0 && !pending;

  return (
    <form
      onSubmit={submit}
      className="flex w-full flex-col gap-1.5 rounded-xl border border-primary/30 bg-primary/5 p-2 shadow-sm focus-within:border-primary/60 focus-within:bg-primary/10"
    >
      <div className="flex w-full items-center gap-2">
        <Input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={t("capture.placeholder")}
          className="h-11 flex-1 border-0 bg-transparent text-base shadow-none focus-visible:ring-0"
          disabled={pending}
          autoFocus
        />
        <Button
          type="submit"
          size="lg"
          className="h-11 gap-2 px-5"
          disabled={!canSave}
        >
          {pending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Sparkles className="h-4 w-4" />
          )}
          {t("capture.submit")}
        </Button>
      </div>
      <ParsedTokenChips
        tokens={parsed.tokens}
        knownProjectsLower={new Set(projectIdByName.keys())}
        className="px-1 pb-1"
      />
    </form>
  );
}
