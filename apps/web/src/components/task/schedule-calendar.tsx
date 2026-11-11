import {
  changeTaskRecurrence,
  taskScheduleForDevice,
  taskScheduleFromPicker,
  taskSchedulePickerDate,
  type TaskRecurrence,
  type TaskAutomationSchedule,
  type TaskScheduleChange,
  getTaskEventTrigger,
  taskEventScheduleChange,
  TASK_EVENTS,
  TASK_EVENT_LABEL_KEYS,
} from "@liaoran/shared";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { InlineCalendar } from "@/components/ui/inline-calendar";

export type ScheduleChange = TaskScheduleChange;

const TRIGGER_OPTIONS = [
  { event: null, label: "task.trigger.scheduled" },
  ...TASK_EVENTS.map((event) => ({
    event,
    label: TASK_EVENT_LABEL_KEYS[event],
  })),
] as const;

interface ScheduleCalendarProps {
  value: TaskAutomationSchedule & { recurrence?: TaskRecurrence | null };
  onChange: (next: ScheduleChange) => void;
  supportsRecurrence?: boolean;
  supportsTaskEvents?: boolean;
}

export function ScheduleCalendar({
  value,
  onChange,
  supportsRecurrence = true,
  supportsTaskEvents = false,
}: ScheduleCalendarProps) {
  const { t } = useI18n();
  const trigger = getTaskEventTrigger(value.trigger);
  const schedule = taskScheduleForDevice(value);
  const { time, timezone } = schedule;
  const date = taskSchedulePickerDate(schedule);

  function changeDate(next: Date | null, nextTime: string | null = time): void {
    onChange({
      ...taskScheduleFromPicker(next, timezone, nextTime),
      recurrence: next ? (value.recurrence ?? null) : null,
      trigger: value.trigger,
    });
  }

  function changeRecurrence(recurrence: TaskRecurrence | null): void {
    onChange({
      ...changeTaskRecurrence(value, recurrence),
      trigger: value.trigger,
    });
  }

  return (
    <div className="space-y-3">
      {(supportsTaskEvents || trigger) && (
        <div
          role="radiogroup"
          aria-label={t("task.trigger.label")}
          className="space-y-1"
        >
          <div className="text-xs text-muted-foreground">
            {t("task.trigger.label")}
          </div>
          {TRIGGER_OPTIONS.map(({ event, label }) => {
            const selected = (trigger?.event ?? null) === event;
            return (
              <button
                key={event ?? "scheduled"}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onChange(taskEventScheduleChange(event))}
                className={cn(
                  "flex h-7 w-full items-center rounded-md px-2 text-left text-xs transition-colors",
                  selected
                    ? "bg-primary/10 text-primary"
                    : "text-foreground hover:bg-accent/40",
                )}
              >
                {t(label)}
              </button>
            );
          })}
        </div>
      )}
      {!trigger && (
        <InlineCalendar
          value={date}
          time={time}
          onChange={changeDate}
          recurrence={value.recurrence}
          onRecurrenceChange={supportsRecurrence ? changeRecurrence : undefined}
        />
      )}
    </div>
  );
}
