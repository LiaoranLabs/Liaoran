import {
  useCallback,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { taskEventScheduleChange } from "../task-events.ts";
import { taskScheduleFromPicker } from "../task-schedule.ts";
import type { TaskTrigger } from "../schemas/index.ts";

interface ScheduleDraft {
  trigger?: TaskTrigger | null;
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
  runNow: boolean;
  selectRunNow: () => void;
} {
  const [{ schedule, runNow }, setDraft] = useState<{
    schedule: ScheduleDraft;
    runNow: boolean;
  }>(() => ({ schedule: taskScheduleFromPicker(initialDate), runNow: false }));

  const setSchedule = useCallback((next: SetStateAction<ScheduleDraft>) => {
    setDraft((current) => ({
      schedule: typeof next === "function" ? next(current.schedule) : next,
      runNow: false,
    }));
  }, []);
  const setDueDate = useCallback(
    (date: Date | null) => setSchedule(taskScheduleFromPicker(date)),
    [setSchedule],
  );
  const selectRunNow = useCallback(() => {
    setDraft({ schedule: taskEventScheduleChange(null), runNow: true });
  }, []);

  return {
    schedule,
    setSchedule,
    dueDate: schedule.dueDate,
    setDueDate,
    runNow,
    selectRunNow,
  };
}
