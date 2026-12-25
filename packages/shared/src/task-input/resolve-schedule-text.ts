import { Temporal } from "@js-temporal/polyfill";
import * as chrono from "chrono-node";
import { formatLocalDate, formatLocalTime } from "../util/date.ts";

const HAN_RE = /\p{Script=Han}/u;
const defaultParsers = { en: chrono.casual, zh: chrono.zh.casual };

export function parseChronoDates(
  input: string,
  reference: Date,
  { en, zh } = defaultParsers,
) {
  const options = { forwardDate: true };
  const [primary, fallback] = HAN_RE.test(input) ? [zh, en] : [en, zh];
  const results = primary.parse(input, reference, options);
  return results.length > 0
    ? results
    : fallback.parse(input, reference, options);
}

export interface ResolvedScheduleText {
  date: string;
  time: string | null;
}

export function resolveScheduleText(
  text: string,
  { now, timezone }: { now: Date; timezone: string },
): ResolvedScheduleText | null {
  const input = text.trim();
  if (!input) return null;
  const wall = Temporal.Instant.fromEpochMilliseconds(now.getTime())
    .toZonedDateTimeISO(timezone)
    .toPlainDateTime();
  const reference = new Date(
    wall.year,
    wall.month - 1,
    wall.day,
    wall.hour,
    wall.minute,
    wall.second,
  );
  const result = parseChronoDates(input, reference)[0];
  if (!result) return null;
  const date = result.start.date();
  return {
    date: formatLocalDate(date),
    time: result.start.isCertain("hour") ? formatLocalTime(date) : null,
  };
}
