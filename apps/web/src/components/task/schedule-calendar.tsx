import {
  changeTaskRecurrence,
  taskScheduleForDevice,
  taskScheduleFromPicker,
  taskSchedulePickerDate,
  type TaskRecurrence,
  type TaskAutomationSchedule,
  type TaskScheduleChange,
  type TaskEvent,
  getTaskEventTrigger,
  taskEventScheduleChange,
  TASK_EVENTS,
  TASK_EVENT_LABEL_KEYS,
} from "@liaoran/shared";
import { useId } from "react";
import { useI18n } from "@/lib/i18n";
import { InlineCalendar } from "@/components/ui/inline-calendar";

export type ScheduleChange = TaskScheduleChange;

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
  const triggerId = useId();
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
        <div className="space-y-1.5">
          <label
            htmlFor={triggerId}
            className="block text-xs text-muted-foreground"
          >
            {t("task.trigger.label")}
          </label>
          <select
            id={triggerId}
            className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
            value={trigger?.event ?? ""}
            onChange={(event) =>
              onChange(
                taskEventScheduleChange(
                  (event.target.value || null) as TaskEvent | null,
                ),
              )
            }
          >
            <option value="">{t("task.trigger.scheduled")}</option>
            {TASK_EVENTS.map((event) => (
              <option key={event} value={event}>
                {t(TASK_EVENT_LABEL_KEYS[event])}
              </option>
            ))}
          </select>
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
