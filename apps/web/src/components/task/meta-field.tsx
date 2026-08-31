import { Calendar, RotateCw, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { InlineCalendar } from "@/components/ui/inline-calendar";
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
import { formatRecurrenceLabel, type TaskRecurrence } from "@liaoran/shared";
import { formatDateFieldValue } from "@liaoran/shared/util/date-display";
import { useI18n } from "@/lib/i18n";
import type { TranslationKey } from "@/locales/schema";
import { NONE } from "./meta-field.helpers";

function toDateValue(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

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

export function DateField({
  labelKey,
  value,
  onChange,
  recurrence,
  onRecurrenceChange,
  openSignal,
}: {
  labelKey: TranslationKey;
  value: Date | null;
  onChange: (date: Date | null) => void;
  recurrence?: TaskRecurrence | null;
  onRecurrenceChange?: (next: TaskRecurrence | null) => void;

  openSignal?: number;
}) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (openSignal) setOpen(true);
  }, [openSignal]);
  const dateValue = toDateValue(value);

  const [draftDate, setDraftDate] = useState<Date | null>(dateValue);
  const [draftRecurrence, setDraftRecurrence] = useState<TaskRecurrence | null>(
    recurrence ?? null,
  );

  const draftDateRef = useRef<Date | null>(dateValue);
  const draftRecurrenceRef = useRef<TaskRecurrence | null>(recurrence ?? null);
  const pendingCommitRef = useRef(false);
  const openRef = useRef(false);
  const display = dateValue ? formatDateFieldValue(dateValue, locale) : null;
  const recurrenceLabel = recurrence
    ? formatRecurrenceLabel(recurrence, t)
    : null;

  function commitDraft() {
    const nextDate = draftDateRef.current;
    const dateChanged =
      (nextDate?.getTime() ?? null) !== (dateValue?.getTime() ?? null);
    if (dateChanged) onChange(nextDate);
    const nextRecurrence =
      nextDate === null ? null : draftRecurrenceRef.current;
    if (
      onRecurrenceChange &&
      JSON.stringify(nextRecurrence) !== JSON.stringify(recurrence ?? null)
    ) {
      onRecurrenceChange(nextRecurrence);
    }
  }

  function handleOpenChange(nextOpen: boolean) {
    openRef.current = nextOpen;
    if (nextOpen) {
      draftDateRef.current = dateValue;
      draftRecurrenceRef.current = recurrence ?? null;
      setDraftDate(dateValue);
      setDraftRecurrence(recurrence ?? null);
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

  function handleDraftDateChange(next: Date | null) {
    draftDateRef.current = next;
    if (next === null) draftRecurrenceRef.current = null;

    if (!openRef.current) {
      const changed =
        (next?.getTime() ?? null) !== (dateValue?.getTime() ?? null);
      if (changed) onChange(next);
      return;
    }
    setDraftDate(next);
    if (next === null) setDraftRecurrence(null);
  }

  function handleDraftRecurrenceChange(next: TaskRecurrence | null) {
    draftRecurrenceRef.current = next;
    setDraftRecurrence(next);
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
            <span className="min-w-0 truncate">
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
          <InlineCalendar
            value={draftDate}
            onChange={handleDraftDateChange}
            recurrence={draftRecurrence}
            onRecurrenceChange={
              onRecurrenceChange ? handleDraftRecurrenceChange : undefined
            }
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}
