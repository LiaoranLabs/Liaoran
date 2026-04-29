import { Inbox } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useCaptureTask } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";

export function QuickAddBar() {
  const { t } = useI18n();
  const ref = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const capture = useCaptureTask();

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "n" && document.activeElement === document.body) {
        e.preventDefault();
        ref.current?.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) return;
    capture.mutate(trimmed);
    setValue("");
  }

  return (
    <form
      onSubmit={submit}
      className="flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2"
    >
      <Inbox className="h-4 w-4 text-muted-foreground" />
      <input
        ref={ref}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={t("capture.placeholder")}
        className="flex-1 bg-transparent outline-none text-sm"
        disabled={capture.isPending}
        autoFocus
      />
      <button
        type="submit"
        disabled={capture.isPending || !value.trim()}
        className="rounded bg-primary px-2 py-1 text-xs text-primary-foreground disabled:opacity-50"
      >
        {t("capture.submit")}
      </button>
    </form>
  );
}
