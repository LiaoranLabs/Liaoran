// Todoist-style quick-add: client-side parse of `+project #label
// @context p1-p4 every X / "tomorrow 3pm" / 明天每周一` plus a live
// chip preview. Mirrors apps/mobile/app/capture.tsx so both clients
// share the same parser and auto-create semantics.
import { createLocalTask } from "@liaoran/shared";
import { parseTaskInput } from "@liaoran/shared/task-input/parse-task-input";
import { useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { AutoLiaoranSubmitButton } from "@/components/auto-liaoran-submit-button";
import { ParsedTokenChips } from "@/components/parsed-token-chips";
import { Input } from "@/components/ui/input";
import { localFirstClient } from "@/lib/local-first";
import { useAutoLiaoran } from "@/hooks/use-auto-liaoran";
import { useProjects } from "@/hooks/use-projects";
import { useI18n } from "@/lib/i18n";
import { randomUUID } from "@/lib/uuid";
import { useUiStore } from "@/stores/ui";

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
    requestTaskListFocus(id);

    void (async () => {
      try {
        await createLocalTask(localFirstClient, {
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
        });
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
          placeholder={t("inbox.placeholder")}
          className="h-11 flex-1 border-0 bg-transparent text-base shadow-none focus-visible:ring-0"
          autoFocus
        />
        <AutoLiaoranSubmitButton
          type="submit"
          size="lg"
          label={t("capture.submit")}
          pressed={autoLiaoran}
          onPressedChange={setAutoLiaoran}
          disabled={!canSave}
        />
      </div>
      <ParsedTokenChips
        tokens={parsed.tokens}
        knownProjectsLower={new Set(projectIdByName.keys())}
        className="px-1"
      />
    </form>
  );
}
