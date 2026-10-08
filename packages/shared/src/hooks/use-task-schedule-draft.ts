import {
  useCallback,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { taskScheduleFromPicker } from "../task-schedule.ts";

interface ScheduleDraft {
  dueDate: Date | null;
  time: string | null;
  timezone: string | null;
  alarmEnabled?: boolean;
}

export function useTaskScheduleDraft(initialDate: Date | null = null): {
  schedule: ScheduleDraft;
  setSchedule: Dispatch<SetStateAction<ScheduleDraft>>;
  dueDate: Date | null;
  setDueDate: (date: Date | null) => void;
} {
  const [schedule, setSchedule] = useState<ScheduleDraft>(() =>
    taskScheduleFromPicker(initialDate),
  );

  const setDueDate = useCallback(function setDueDate(date: Date | null): void {
    setSchedule(taskScheduleFromPicker(date));
  }, []);

  return { schedule, setSchedule, dueDate: schedule.dueDate, setDueDate };
}
