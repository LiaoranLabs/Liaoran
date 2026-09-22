import {
  changeTaskRecurrence,
  taskScheduleForDevice,
  taskScheduleFromPicker,
  taskSchedulePickerDate,
  type TaskRecurrence,
  type TaskSchedule,
  type TaskScheduleChange,
} from "@liaoran/shared";
import { InlineCalendar } from "@/components/ui/inline-calendar";

export type ScheduleChange = TaskScheduleChange;

interface ScheduleCalendarProps {
  value: TaskSchedule & { recurrence?: TaskRecurrence | null };
  onChange: (next: ScheduleChange) => void;
  supportsRecurrence?: boolean;
}

export function ScheduleCalendar({
  value,
  onChange,
  supportsRecurrence = true,
}: ScheduleCalendarProps) {
  const schedule = taskScheduleForDevice(value);
  const { time, timezone } = schedule;
  const date = taskSchedulePickerDate(schedule);

  function changeDate(next: Date | null, nextTime: string | null = time): void {
    onChange({
      ...taskScheduleFromPicker(next, timezone, nextTime),
      recurrence: next ? (value.recurrence ?? null) : null,
    });
  }

  function changeRecurrence(recurrence: TaskRecurrence | null): void {
    onChange(changeTaskRecurrence(value, recurrence));
  }

  return (
    <InlineCalendar
      value={date}
      time={time}
      onChange={changeDate}
      recurrence={value.recurrence}
      onRecurrenceChange={supportsRecurrence ? changeRecurrence : undefined}
    />
  );
}
