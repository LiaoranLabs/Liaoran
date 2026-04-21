import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAgentSkills } from "@/hooks/use-agent-skills";
import { cn } from "@/lib/utils";
import {
  detectSlashPrefix,
  filterSkills,
  replaceWithSkillName,
  type SkillMenuEntry,
} from "./skill-slash-menu.helpers";

interface SkillSlashMenuOptions {
  agentId?: string | null;
  projectId?: string;
  value: string;
  onChange: (value: string) => void;
  inputRef: React.RefObject<HTMLTextAreaElement | HTMLInputElement | null>;
  placement?: "below" | "above";
}

interface SkillSlashMenuAPI {
  menu: React.ReactNode;
  onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => void;
}

/**
 * Renders a filterable skill list directly below a comment input whenever the
 * user types `/` as the first character. Mirrors the server-side parser in
 * ai/skills/slash-command.ts — this only opens for input that is exactly
 * `/prefix` with no whitespace yet.
 */
export function useSkillSlashMenu({
  agentId,
  projectId,
  value,
  onChange,
  inputRef,
  placement = "below",
}: SkillSlashMenuOptions): SkillSlashMenuAPI {
  const { data } = useAgentSkills(agentId ?? "", projectId);
  const skills: SkillMenuEntry[] = useMemo(() => data?.skills ?? [], [data]);

  const { open, filter } = useMemo(() => detectSlashPrefix(value), [value]);
  const filtered = useMemo(() => filterSkills(skills, filter), [skills, filter]);

  const [activeIndex, setActiveIndex] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  // Reset the highlight when the filter or list shape changes.
  useEffect(() => {
    setActiveIndex(0);
  }, [filter, filtered.length]);

  // Keep the active item in view.
  useEffect(() => {
    if (!open) return;
    const node = listRef.current?.children[activeIndex] as HTMLElement | undefined;
    node?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  const applySelection = useCallback(
    (name: string) => {
      const { value: next, cursor } = replaceWithSkillName(name);
      onChange(next);
      requestAnimationFrame(() => {
        const el = inputRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange?.(cursor, cursor);
      });
    },
    [onChange, inputRef],
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLElement>) => {
      if (!open || filtered.length === 0) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((i) => (i + 1) % filtered.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((i) => (i - 1 + filtered.length) % filtered.length);
      } else if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        const pick = filtered[activeIndex] ?? filtered[0];
        if (pick) applySelection(pick.name);
      } else if (e.key === "Escape") {
        e.preventDefault();
        onChange("");
      }
    },
    [open, filtered, activeIndex, applySelection, onChange],
  );

  const shouldRender = open && skills.length > 0;

  const positionClass = placement === "above"
    ? "bottom-full mb-1"
    : "top-full mt-1";

  const menu = shouldRender ? (
    <div
      className={cn(
        "absolute left-0 right-0 z-20 max-h-64 overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-md",
        positionClass,
      )}
      role="listbox"
      aria-label="Skill slash commands"
    >
      {filtered.length === 0 ? (
        <div className="px-3 py-2 text-xs text-muted-foreground">
          No matching skills
        </div>
      ) : (
        <ul ref={listRef} className="max-h-64 overflow-y-auto py-1">
          {filtered.map((skill, idx) => {
            const active = idx === activeIndex;
            return (
              <li key={skill.name} role="option" aria-selected={active}>
                <button
                  type="button"
                  onMouseDown={(e) => {
                    // Prevent the textarea from losing focus before selection
                    e.preventDefault();
                    applySelection(skill.name);
                  }}
                  onMouseEnter={() => setActiveIndex(idx)}
                  className={cn(
                    "flex w-full flex-col items-start gap-0.5 px-3 py-1.5 text-left text-xs transition-colors",
                    active && "bg-muted",
                  )}
                >
                  <span className="font-mono text-sm text-foreground">
                    /{skill.name}
                  </span>
                  {skill.description ? (
                    <span className="line-clamp-2 text-[11px] text-muted-foreground">
                      {skill.description}
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  ) : null;

  return { menu, onKeyDown };
}
