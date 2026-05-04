import { Inbox } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useCaptureTask } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";

const CAPTURE_FOCUS_EVENT = "liaoran:capture-focus";
const CAPTURE_FOCUS_PENDING_KEY = "liaoran:capture-focus-pending";

export function QuickAddBar() {
  const { t } = useI18n();
  const ref = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const capture = useCaptureTask();

  useEffect(() => {
    function focusCaptureInput() {
      ref.current?.focus();
      ref.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    }

    function consumePendingFocus() {
      try {
        if (window.sessionStorage.getItem(CAPTURE_FOCUS_PENDING_KEY) !== "1") {
          return;
        }
        window.sessionStorage.removeItem(CAPTURE_FOCUS_PENDING_KEY);
      } catch {
        // If storage is unavailable, the event listener still handles focus.
      }
      window.requestAnimationFrame(focusCaptureInput);
    }

    consumePendingFocus();
    window.addEventListener(CAPTURE_FOCUS_EVENT, focusCaptureInput);
    return () =>
      window.removeEventListener(CAPTURE_FOCUS_EVENT, focusCaptureInput);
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
      <Button
        type="submit"
        size="sm"
        disabled={capture.isPending || !value.trim()}
        className="bg-emerald-600 text-white hover:bg-emerald-600/90"
      >
        {t("capture.submit")}
      </Button>
    </form>
  );
}
