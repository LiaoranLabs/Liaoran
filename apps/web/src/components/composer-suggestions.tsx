import { LiaoranIcon } from "@/components/logo-mark";
import {
  applyComposerTrigger,
  detectComposerTrigger,
  filterComposerCandidates,
  type ComposerTrigger,
} from "@liaoran/shared/util/composer-triggers";
import { SquareSlash } from "lucide-react";
import {
  useCallback,
  useMemo,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";

export interface ComposerCandidate {
  id: string;

  name: string;
  description?: string;
}

export interface ComposerSuggestionSources {
  mention: ComposerCandidate[];
  skill: ComposerCandidate[];
}

export function useComposerSuggestions({
  setText,
  textareaRef,
  sources,
}: {
  setText: (next: string) => void;

  textareaRef: RefObject<HTMLTextAreaElement | null>;
  sources: ComposerSuggestionSources;
}) {
  const [trigger, setTrigger] = useState<ComposerTrigger | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const candidates = useMemo(() => {
    if (!trigger) return [];
    return filterComposerCandidates(
      sources[trigger.kind],
      trigger.query,
      (candidate) => candidate.name,
    );
  }, [trigger, sources]);

  const refresh = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    const next = detectComposerTrigger(el.value, el.selectionStart ?? 0);
    setTrigger((prev) => {
      if (
        prev?.start === next?.start &&
        prev?.kind === next?.kind &&
        prev?.query === next?.query
      ) {
        return prev;
      }
      if (prev?.start !== next?.start || prev?.kind !== next?.kind) {
        setActiveIndex(0);
      }
      return next;
    });
  }, [textareaRef]);

  const close = useCallback(() => setTrigger(null), []);

  const select = useCallback(
    (candidate: ComposerCandidate) => {
      const el = textareaRef.current;
      if (!el || !trigger) return;
      const applied = applyComposerTrigger(
        el.value,
        el.selectionStart ?? el.value.length,
        trigger,
        candidate.name,
      );
      setText(applied.text);
      setTrigger(null);
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(applied.cursor, applied.cursor);
      });
    },
    [textareaRef, trigger, setText],
  );

  const onKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (!trigger || candidates.length === 0) return false;
      if (e.key === "ArrowDown") {
        setActiveIndex((index) => (index + 1) % candidates.length);
      } else if (e.key === "ArrowUp") {
        setActiveIndex(
          (index) => (index - 1 + candidates.length) % candidates.length,
        );
      } else if (e.key === "Enter" || e.key === "Tab") {
        const candidate = candidates[activeIndex] ?? candidates[0];
        if (!candidate) return false;
        select(candidate);
      } else if (e.key === "Escape") {
        close();
      } else {
        return false;
      }
      e.preventDefault();
      return true;
    },
    [trigger, candidates, activeIndex, select, close],
  );

  return {
    open: !!trigger && candidates.length > 0,
    kind: trigger?.kind ?? null,
    candidates,
    activeIndex,
    refresh,
    close,
    select,
    onKeyDown,
    setActiveIndex,
  };
}

export function ComposerSuggestionsPopup({
  suggestions,
}: {
  suggestions: ReturnType<typeof useComposerSuggestions>;
}) {
  if (!suggestions.open) return null;
  const Icon = suggestions.kind === "mention" ? LiaoranIcon : SquareSlash;
  return (
    <div className="absolute bottom-full left-0 z-30 mb-1 w-72 max-w-full overflow-hidden rounded-md border border-border bg-popover shadow-md">
      {suggestions.candidates.map((candidate, index) => (
        <button
          key={candidate.id}
          type="button"

          onMouseDown={(e) => {
            e.preventDefault();
            suggestions.select(candidate);
          }}
          onMouseEnter={() => suggestions.setActiveIndex(index)}
          className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm ${
            index === suggestions.activeIndex
              ? "bg-accent text-accent-foreground"
              : "text-foreground"
          }`}
        >
          <Icon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{candidate.name}</span>
          {candidate.description && (
            <span className="min-w-0 max-w-[45%] truncate text-xs text-muted-foreground">
              {candidate.description}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
