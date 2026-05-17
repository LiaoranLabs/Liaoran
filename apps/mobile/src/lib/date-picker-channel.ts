import type { RecurrenceRule } from "../components/date-picker-row";

export interface DatePickerSession {
  initialDate: Date | null;
  initialRecurrence: RecurrenceRule | null;
  /** When true, the picker route renders the Repeat row. */
  showRecurrence: boolean;
  onCommitDate: (next: Date | null) => void;
  onCommitRecurrence?: (next: RecurrenceRule | null) => void;
}

// Single mutable slot — the date picker is a route, so it can't take
// callback props directly. Caller stashes the session here, then
// navigates; the route reads it on mount and invokes the callbacks on
// user actions. Only one picker can be open at a time, so a singleton
// is enough.
let current: DatePickerSession | null = null;

export function setDatePickerSession(session: DatePickerSession | null): void {
  current = session;
}

export function getDatePickerSession(): DatePickerSession | null {
  return current;
}
