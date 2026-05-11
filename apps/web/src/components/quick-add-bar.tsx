import { Loader2, Sparkles } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCaptureTask } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";

// Prominent capture bar — the inbox's primary surface. GTD's whole
// premise is that Capture has to be friction-free, so the input is
// oversized and primary-tinted to read as the main action on the
// page, not a toolbar widget.
export function QuickAddBar() {
  const { t } = useI18n();
  const [value, setValue] = useState("");
  const capture = useCaptureTask();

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
      className="flex w-full items-center gap-2 rounded-xl border border-primary/30 bg-primary/5 p-2 shadow-sm focus-within:border-primary/60 focus-within:bg-primary/10"
    >
      <Input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={t("capture.placeholder")}
        className="h-11 flex-1 border-0 bg-transparent text-base shadow-none focus-visible:ring-0"
        disabled={capture.isPending}
        autoFocus
      />
      <Button
        type="submit"
        size="lg"
        className="h-11 gap-2 px-5"
        disabled={capture.isPending || !value.trim()}
      >
        {capture.isPending ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Sparkles className="h-4 w-4" />
        )}
        {t("capture.submit")}
      </Button>
    </form>
  );
}
