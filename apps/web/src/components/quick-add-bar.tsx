// Todoist-style quick-add: client-side parse of `+project #label
// @context p1-p4 every X / "tomorrow 3pm" / 明天每周一` plus a live
// chip preview. Mirrors apps/mobile/app/capture.tsx so both clients
// share the same parser and auto-create semantics.
import { buildOptimisticTask } from "@liaoran/shared/util/build-optimistic-task";
import { parseTaskInput } from "@liaoran/shared/task-input/parse-task-input";
import { useLiveQuery } from "@tanstack/react-db";
import { Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { AutoLiaoranBadge } from "@/components/auto-liaoran-badge";
import { ParsedTokenChips } from "@/components/parsed-token-chips";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { projectsCollection } from "@/collections/projects";
import { tasksCollection } from "@/collections/tasks";
import { useAutoLiaoran } from "@/hooks/use-auto-liaoran";
import { useI18n } from "@/lib/i18n";
import { randomUUID } from "@/lib/uuid";
import { useUiStore } from "@/stores/ui";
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
  const autoLiaoranQueue = useAutoLiaoran();
  const requestTaskListFocus = useUiStore((s) => s.requestTaskListFocus);
  const [autoLiaoran, setAutoLiaoran] = useState(false);
  const [value, setValue] = useState("");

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

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const title = parsed.title.trim();
    if (!title) return;
    const shouldAutoLiaoran = autoLiaoran;

    // flushSync forces React to commit the empty input BEFORE this
    // handler returns. Without it, a held Enter / double-click can
    // re-fire submit in the same render cycle while `parsed.title`
    // still resolves to the old value, generating a fresh UUID and
    // duplicating the task. After flushSync the next event lands on
    // an empty form and the !title guard short-circuits.
    flushSync(() => {
      setValue("");
      setAutoLiaoran(false);
    });

    const id = randomUUID();
    // Optimistic insert lands in the collection synchronously, so the
    // row shows up in lists before the radio round-trip completes.
    // Linear-style — no spinner, no waiting on the server.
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
    requestTaskListFocus(id);

    // Persist labels + server round-trip in the background. The label
    // ensure POSTs return canonical names (server prefixes contexts
    // with `@`) and must precede the attach calls; the attach calls
    // need the task to exist server-side, so they await tx.isPersisted.
    // Mirrors apps/mobile/app/capture.tsx.
    const labelNames = parsed.labelNames;
    const contextNames = parsed.contextNames;
    void (async () => {
      try {
        const labelCount = labelNames.length;
        const ensured = await Promise.all([
          ...labelNames.map((n) => ensureLabel(n, "label")),
          ...contextNames.map((n) => ensureLabel(n, "context")),
        ]);
        const labelObjs = ensured.slice(0, labelCount);
        const contextObjs = ensured.slice(labelCount);

        await tx.isPersisted.promise;

        const attached = [...labelObjs, ...contextObjs];
        if (attached.length > 0) {
          await Promise.all(
            attached.map((l) => attachLabelToTask(id, l.name)),
          );
          const current = tasksCollection.get(id);
          const ctxNames = contextObjs.map((l) => l.name);
          if (current) {
            tasksCollection.utils.writeUpsert({
              ...current,
              labels: labelObjs,
              contexts: ctxNames.length > 0 ? ctxNames : null,
            });
          }
          void tasksCollection.utils.refetch();
        }
      } catch (err) {
        // Optimistic row is rolled back by the tx on failure; surface
        // a non-blocking toast so the user knows the capture didn't
        // stick.
        toast.error(
          err instanceof Error ? err.message : "Couldn't save task",
        );
        return;
      }
      if (shouldAutoLiaoran) {
        try {
          await autoLiaoranQueue.mutateAsync(id);
        } catch {
          // Non-blocking: the hook already shows localized failure copy.
        }
      }
    })();
  }

  const canSave = parsed.title.trim().length > 0;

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
          autoFocus
        />
        <AutoLiaoranBadge
          pressed={autoLiaoran}
          onPressedChange={setAutoLiaoran}
          disabled={!canSave}
          className="h-9 shrink-0"
        />
        <Button
          type="submit"
          size="lg"
          className="h-11 gap-2 px-5"
          disabled={!canSave}
        >
          <Sparkles className="h-4 w-4" />
          {t("capture.submit")}
        </Button>
      </div>
      <ParsedTokenChips
        tokens={parsed.tokens}
        knownProjectsLower={new Set(projectIdByName.keys())}
        className="px-1"
      />
    </form>
  );
}
