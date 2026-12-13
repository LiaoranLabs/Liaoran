import {
  type TaskAutomationSchedule,
  formatTaskAutomationSchedule,
  formatRecurrenceLabel,
  type TaskRecurrence,
} from "@liaoran/shared";
import { ScheduleCalendar, type ScheduleChange } from "./schedule-calendar";
import { Calendar, RotateCw, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { useI18n } from "@/lib/i18n";
import { useTaskFieldAnimation } from "@/hooks/use-task-field-animation";
import type { TranslationKey } from "@/locales/schema";
import { NONE } from "./meta-field.helpers";

export interface MetaSelectOption {
  value: string;
  label?: string;
  labelKey?: TranslationKey;

  icon?: LucideIcon;

  iconColor?: string;
}

export function MetaSelect({
  icon: FieldIcon,
  labelKey,
  value,
  onChange,
  options,
  nullable,
  noneIcon: NoneIcon = FieldIcon,
  disabled,
}: {
  icon: LucideIcon;
  noneIcon?: LucideIcon;
  labelKey: TranslationKey;
  value: string | null;
  onChange: (value: string | null) => void;
  options: MetaSelectOption[];
  nullable?: boolean;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const selected = value ?? NONE;
  const noneLabel = t("task.detail.none");
  const labelOf = (opt: MetaSelectOption): string =>
    opt.labelKey ? t(opt.labelKey) : (opt.label ?? String(opt.value));

  const renderTrigger = (v: unknown) => {
    const opt =
      v == null || v === NONE ? undefined : options.find((o) => o.value === v);
    if (!opt) {
      return (
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <FieldIcon className="size-3.5 shrink-0" />
          {noneLabel}
        </span>
      );
    }
    const Icon = opt.icon ?? FieldIcon;
    return (
      <span className="flex items-center gap-1.5">
        <Icon
          className="size-3.5"
          style={opt.iconColor ? { color: opt.iconColor } : undefined}
        />
        {labelOf(opt)}
      </span>
    );
  };
  return (
    <div>
      <div className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {t(labelKey)}
      </div>
      <Select
        value={selected}
        onValueChange={(v) => onChange(v === NONE ? null : v)}
        disabled={disabled}
      >
        <SelectTrigger
          aria-label={t(labelKey)}
          className="h-9 w-full rounded-md bg-background/60 px-3 text-sm"
        >
          <SelectValue placeholder={noneLabel}>{renderTrigger}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {nullable && (
            <SelectItem value={NONE}>
              <span className="flex items-center gap-1.5">
                <NoneIcon className="size-3.5 text-muted-foreground" />
                {noneLabel}
              </span>
            </SelectItem>
          )}
          {options.map((opt) => {
            const Icon = opt.icon ?? FieldIcon;
            return (
              <SelectItem key={opt.value} value={opt.value}>
                <span className="flex items-center gap-1.5">
                  {Icon && (
                    <Icon
                      className="size-3.5"
                      style={
                        opt.iconColor ? { color: opt.iconColor } : undefined
                      }
                    />
                  )}
                  {labelOf(opt)}
                </span>
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>
    </div>
  );
}

interface DateFieldProps {
  labelKey: TranslationKey;
  schedule: TaskAutomationSchedule;
  recurrence?: TaskRecurrence | null;
  supportsRecurrence: boolean;
  supportsTaskEvents?: boolean;
  onChange: (next: ScheduleChange) => void;
  defaultOpen?: boolean;
}

type ScheduleDraft = TaskAutomationSchedule & { recurrence?: TaskRecurrence | null };

export function DateField({
  labelKey,
  schedule,
  recurrence,
  supportsRecurrence,
  supportsTaskEvents,
  onChange,
  defaultOpen = false,
}: DateFieldProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(defaultOpen);
  const [draft, setDraft] = useState<ScheduleDraft>({
    ...schedule,
    recurrence,
  });
  const draftRef = useRef<ScheduleDraft>(draft);
  const dirtyRef = useRef(false);
  const pendingCommitRef = useRef(false);
  const openRef = useRef(defaultOpen);
  const display = formatTaskAutomationSchedule(schedule, t);
  const dateRef = useTaskFieldAnimation<HTMLSpanElement>(display);
  const recurrenceLabel = recurrence
    ? formatRecurrenceLabel(recurrence, t)
    : null;

  function commitDraft(): void {
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    const next = draftRef.current;
    onChange({
      dueDate: next.dueDate ? new Date(next.dueDate) : null,
      time: next.time ?? null,
      timezone: next.timezone ?? null,
      recurrence: next.dueDate ? (next.recurrence ?? null) : null,
      trigger: next.trigger,
    });
  }

  function handleOpenChange(nextOpen: boolean): void {
    openRef.current = nextOpen;
    if (nextOpen) {
      draftRef.current = { ...schedule, recurrence };
      setDraft(draftRef.current);
      dirtyRef.current = false;
    } else {
      pendingCommitRef.current = true;
    }
    setOpen(nextOpen);
  }

  useEffect(() => {
    if (open || !pendingCommitRef.current) return;
    pendingCommitRef.current = false;
    commitDraft();
  }, [open]);

  function changeDraft(next: ScheduleChange): void {
    draftRef.current = next;
    dirtyRef.current = true;
    setDraft(next);
    if (!openRef.current && !pendingCommitRef.current) commitDraft();
  }

  return (
    <div>
      <div className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {t(labelKey)}
      </div>
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger
          render={
            <button
              type="button"
              className="inline-flex h-9 w-full items-center justify-between gap-2 rounded-md border border-input bg-background/60 px-3 text-sm hover:bg-accent/30"
              aria-label={`${t(labelKey)}: ${display ?? t("task.detail.scheduleFor")}`}
            />
          }
        >
          <span
            className={`flex min-w-0 items-center gap-1.5 ${display ? "text-foreground" : "text-muted-foreground"}`}
          >
            <Calendar className="size-3.5 shrink-0" />
            <span ref={dateRef} className="min-w-0 truncate rounded-sm">
              {display ?? `${t("task.detail.scheduleFor")}…`}
            </span>
          </span>
          {recurrenceLabel && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded bg-success px-1.5 py-0.5 text-xs text-success-foreground">
              <RotateCw className="size-3" />
              {recurrenceLabel}
            </span>
          )}
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 p-3">
          <ScheduleCalendar
            value={draft}
            onChange={changeDraft}
            supportsRecurrence={supportsRecurrence}
            supportsTaskEvents={supportsTaskEvents}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}
